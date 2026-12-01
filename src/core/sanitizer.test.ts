import { describe, expect, it } from 'vitest'
import { kinds, type Policy } from './policy'
import { redactionToken, sanitizeTextPayload } from './sanitizer'

const all: Policy = { enabled: kinds }
const fixed = new Date('2026-11-30T10:00:00.000Z')

describe('sanitizeTextPayload', () => {
  it('removes the full quoted value of a multiword credential assignment', () => {
    const result = sanitizeTextPayload('DB_PASSWORD="fictional passphrase only"', { enabled: ['env'] })
    expect(result.sanitizedText).toBe('DB_PASSWORD="[REDACTED_ENV_SECRET]"')
    expect(JSON.stringify(result.auditEntries)).not.toContain('fictional')
  })
  it('keeps inline field labels and removes complete values from the payload', () => {
    const raw = 'Name: Anika Shah  ID No: A42\nAddress: 12 Park Road\nPhone: (202) 555-0107'
    expect(sanitizeTextPayload(raw, all, fixed).sanitizedText).toBe(
      'Name: [REDACTED_NAME]  ID No: [REDACTED_ID_NUMBER]\nAddress: [REDACTED_ADDRESS]\nPhone: [REDACTED_PHONE]',
    )
  })
  it('replaces every category with a stable value-free token', () => {
    const text = 'ID 2345 6789 0124 card 4111 1111 1111 1111 key sk-demo12345678 mail player@example.test'
    const payload = sanitizeTextPayload(text, all, fixed)

    expect(payload.sanitizedText).toBe(
      'ID [REDACTED_AADHAAR] card [REDACTED_CARD] key [REDACTED_API_KEY] mail [REDACTED_EMAIL]',
    )
    expect(payload.detections.map(d => d.token)).toEqual([
      '[REDACTED_AADHAAR]', '[REDACTED_CARD]', '[REDACTED_API_KEY]', '[REDACTED_EMAIL]',
    ])
    expect(payload.auditEntries.every(entry => entry.action === 'redacted')).toBe(true)
    expect(payload.auditEntries.every(entry => entry.time === fixed.toISOString())).toBe(true)
  })

  it('never serializes the raw secret into detections or the audit log', () => {
    const secrets = ['2345 6789 0124', '4111 1111 1111 1111', 'sk-demo12345678', 'player@example.test']
    const payload = sanitizeTextPayload('ID 2345 6789 0124 card 4111 1111 1111 1111 key sk-demo12345678 mail player@example.test', all, fixed)
    const serialized = JSON.stringify({ detections: payload.detections, auditEntries: payload.auditEntries })
    for (const secret of secrets) expect(serialized).not.toContain(secret)
    expect(serialized).toContain('[REDACTED_AADHAAR]')
  })

  it('honours whitelist overrides and leaves clean text untouched', () => {
    const policy = { ...all, whitelist: ['player@example.test'] }
    expect(sanitizeTextPayload('mail player@example.test', policy, fixed)).toMatchObject({
      sanitizedText: 'mail player@example.test', detections: [], auditEntries: [],
    })
    expect(sanitizeTextPayload('nothing sensitive here', policy, fixed)).toMatchObject({
      sanitizedText: 'nothing sensitive here', detections: [], auditEntries: [],
    })
  })

  it('uses concise, predictable names for special categories', () => {
    expect(redactionToken('credit-card')).toBe('[REDACTED_CARD]')
    expect(redactionToken('env')).toBe('[REDACTED_ENV_SECRET]')
    expect(redactionToken('entropy')).toBe('[REDACTED_HIGH_ENTROPY]')
    expect(redactionToken('custom')).toBe('[REDACTED_CUSTOM]')
    expect(redactionToken('nsfw-sensitive')).toBe('[REDACTED_NSFW_SENSITIVE]')
  })
})
