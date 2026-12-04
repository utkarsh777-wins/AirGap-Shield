import { expect, it } from 'vitest'
import { auditLog } from './audit'
import { Detokenizer, type ActionResult } from './detokenizer'
import { GhostVault } from './ghostVault'
import { defaultAgentPolicy } from './policy'
import { sanitizeTextPayload } from './sanitizer'

const sourceOrigin = 'https://checkout.example.test'
const secret = 'agent@example.test'
const action = (payload: string, targetOrigin = sourceOrigin) => ({ payload, targetOrigin, actionKind: 'fill' as const })

function session() {
  let time = 1_000
  const clock = () => time
  const vault = new GhostVault(clock)
  const detokenizer = new Detokenizer(vault, clock)
  return { vault, detokenizer, advance: (ms: number) => { time += ms } }
}

function requestId(result: ActionResult) {
  if (result.status !== 'pending_approval') throw new Error('Expected a pending approval')
  return result.request.id
}

it('reuses a handle in its capture scope and rejects another session’s handles', () => {
  const first = session()
  const second = session()
  const handle = first.vault.mint(secret, 'email', { sourceOrigin })!
  const different = second.vault.mint(secret, 'email', { sourceOrigin })!
  expect(first.vault.mint(secret, 'email', { sourceOrigin: sourceOrigin + '/path' })).toBe(handle)
  expect(different).not.toBe(handle)
  expect(second.detokenizer.evaluateAction(action(handle))).toMatchObject({
    status: 'blocked_exfiltration', payload: handle, releasedCount: 0,
  })
  const spoofed = handle.slice(0, -1) + (handle.endsWith('0') ? '1' : '0')
  expect(first.vault.mint(spoofed, 'email', { sourceOrigin })).toBeUndefined()
  const capture = sanitizeTextPayload(spoofed, defaultAgentPolicy, new Date(), { sourceOrigin, vault: first.vault })
  expect(capture.sanitizedText).toBe(spoofed)
  expect(first.vault.list()).toHaveLength(1)
  expect(first.detokenizer.evaluateAction(action(spoofed))).toMatchObject({ status: 'blocked_exfiltration', payload: spoofed })
})

it.each(['https://other.example.test', 'http://checkout.example.test', 'https://sub.checkout.example.test',
  'https://checkout.example.test.attacker.test', 'https://checkout.example.test:444',
  'https://checkout.example.test@evil.test', 'https://*', 'data:text/plain,hello'])(
  'keeps the decoy and a value-free audit for target %s', target => {
    const { vault, detokenizer } = session()
    const handle = vault.mint(secret, 'email', { sourceOrigin })!
    const result = detokenizer.evaluateAction(action(handle, target))
    expect(result).toMatchObject({ status: 'blocked_exfiltration', payload: handle, releasedCount: 0,
      auditEntries: [{ action: 'blocked_exfiltration', category: 'email', surface: 'action' }] })
    const serialized = JSON.stringify(auditLog(result.auditEntries))
    expect(serialized).not.toContain(secret)
    expect(serialized).not.toContain(handle)
    expect(serialized).not.toContain(target)
  },
)

it('requires explicit eligibility and never expands it while reusing a handle', () => {
  const { vault, detokenizer } = session()
  const handle = vault.mint(secret, 'email', { sourceOrigin, allowedOrigins: [] })!
  const eligible = vault.mint(secret, 'email', { sourceOrigin })!
  expect(handle).not.toBe(eligible)
  expect(vault.mint(secret, 'email', { sourceOrigin, ttlMs: 1 })).not.toBe(eligible)
  expect(detokenizer.evaluateAction(action(handle))).toMatchObject({ status: 'blocked_exfiltration', payload: handle })
  expect(detokenizer.evaluateAction(action(eligible)).status).toBe('pending_approval')
  const originless = vault.mint(secret, 'email')!
  expect(detokenizer.evaluateAction(action(originless)).status).toBe('blocked_exfiltration')
})

it('rejects a batch with one forged handle without consuming the valid lease', () => {
  const { vault, detokenizer } = session()
  const handle = vault.mint(secret, 'email', { sourceOrigin, maxUses: 1 })!
  const forged = handle.slice(0, -1) + (handle.endsWith('0') ? '1' : '0')
  expect(detokenizer.evaluateAction(action(handle + ' ' + forged))).toMatchObject({
    status: 'blocked_exfiltration', payload: handle + ' ' + forged,
  })
  expect(vault.metadata(handle)?.usesRemaining).toBe(1)
})

it('consumes single-use leases once per action, including repeated references and concurrent approvals', () => {
  const { vault, detokenizer } = session()
  const handle = vault.mint(secret, 'email', { sourceOrigin, maxUses: 1 })!
  const first = requestId(detokenizer.evaluateAction(action(handle + ' ' + handle)))
  const second = requestId(detokenizer.evaluateAction(action(handle)))
  expect(detokenizer.resolveApproval(first, 'pin_origin')).toMatchObject({
    status: 'ready', payload: secret + ' ' + secret, releasedCount: 1,
  })
  expect(detokenizer.resolveApproval(first, 'approve_once').status).toBe('stale_approval')
  expect(detokenizer.resolveApproval(second, 'approve_once')).toMatchObject({ status: 'blocked_exfiltration', payload: handle })
  expect(vault.metadata(handle)?.usesRemaining).toBe(0)
  expect(vault.mint(secret, 'email', { sourceOrigin, maxUses: 1 })).toBe(handle)
  expect(detokenizer.scrubResponse(secret)).toBe(handle)
})

it('removes expired entries and cannot resolve expired requests', () => {
  const { vault, detokenizer, advance } = session()
  const handle = vault.mint(secret, 'email', { sourceOrigin, ttlMs: 500 })!
  const id = requestId(detokenizer.evaluateAction(action(handle)))
  advance(500)
  expect(detokenizer.resolveApproval(id, 'approve_once').status).toBe('stale_approval')
  expect(detokenizer.evaluateAction(action(handle))).toMatchObject({ status: 'blocked_exfiltration', payload: handle })
  expect(vault.list()).toEqual([])
  expect(vault.mint(secret, 'email', { sourceOrigin })).not.toBe(handle)
})

it('revokes one entry or the whole vault immediately, including pending releases', () => {
  const { vault, detokenizer } = session()
  const first = vault.mint(secret, 'email', { sourceOrigin })!
  const second = vault.mint('another@example.test', 'email', { sourceOrigin })!
  const id = requestId(detokenizer.evaluateAction(action(first)))
  expect(vault.revoke(first)).toBe(true)
  expect(vault.revoke(first)).toBe(false)
  expect(detokenizer.resolveApproval(id, 'pin_origin')).toMatchObject({ status: 'blocked_exfiltration', payload: first })
  vault.revokeAll()
  expect(detokenizer.evaluateAction(action(second))).toMatchObject({ status: 'blocked_exfiltration', payload: second })
  expect(vault.list()).toEqual([])
})

it('scrubs exact, UTF-8 base64, base64url and URL form encodings without rewriting handles', () => {
  const { vault, detokenizer } = session()
  const value = 'café 🧪 /+?'
  const handle = vault.mint(value, 'custom', { sourceOrigin })!
  const urlEncoded = encodeURIComponent(value)
  const inputs = [value, Buffer.from(value).toString('base64'), Buffer.from(value).toString('base64url'),
    urlEncoded, urlEncoded.toLowerCase(), new URLSearchParams({ value }).toString().slice(6), handle]
  expect(detokenizer.scrubResponse(inputs.join('\n'))).toBe(inputs.map(() => handle).join('\n'))
})

it('keeps strip output and vault-free callers on irreversible tokens', () => {
  const { vault } = session()
  const strip = sanitizeTextPayload(secret, { ...defaultAgentPolicy, redactionMode: 'strip' }, new Date(), { vault, sourceOrigin })
  expect(strip.sanitizedText).toBe('[REDACTED_EMAIL]')
  expect(vault.list()).toEqual([])
  expect(sanitizeTextPayload(secret, defaultAgentPolicy).sanitizedText).toBe(strip.sanitizedText)
})
