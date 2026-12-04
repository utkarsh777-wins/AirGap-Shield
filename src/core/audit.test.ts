import Ajv2020 from 'ajv/dist/2020'
import { expect, it } from 'vitest'
import auditSchema from '../../spec/audit.schema.json'
import policySchema from '../../spec/policy.schema.json'
import { actionAuditEntry, auditEntry, auditLog, redactionToken, tokenNames, type RedactionCategory } from './audit'
import { defaultAgentPolicy, kinds, maskStyles, parseAgentPolicy } from './policy'

const ajv = new Ajv2020({ validateFormats: false })
const validateAudit = ajv.compile(auditSchema)
const validatePolicy = ajv.compile(policySchema)
const time = new Date('2030-01-01T00:00:00Z')

it('keeps policy settings and the import schema in sync', () => {
  expect(policySchema.properties.enabled.items.enum).toEqual(kinds)
  expect(policySchema.properties.maskStyle.enum).toEqual(maskStyles)
  expect(validatePolicy(defaultAgentPolicy)).toBe(true)
  expect(parseAgentPolicy(JSON.stringify(defaultAgentPolicy))).toEqual(defaultAgentPolicy)
})

it('serializes only constrained audit fields and stable category tokens', () => {
  const entries = (Object.keys(tokenNames) as RedactionCategory[]).map(category => auditEntry(category, 'image', time))
  const unknown = { ...auditEntry('sk-private12345', 'text', time), ocrText: 'never export me' }
  const log = auditLog([...entries, unknown])

  expect(log.entries.at(-1)).toEqual(auditEntry('custom', 'text', time))
  expect(JSON.stringify(log)).not.toMatch(/sk-private12345|never export me/)
  expect(auditSchema.$defs.entry.properties.category.enum).toEqual(Object.keys(tokenNames))
  expect(auditSchema.$defs.entry.properties.token.enum).toEqual(entries.map(entry => redactionToken(entry.category)))
  expect(validateAudit(log), JSON.stringify(validateAudit.errors)).toBe(true)
})

it.each([
  { text: 'raw OCR' }, { matchedSecret: 'private value' }, { category: 'raw OCR' },
  { token: '[REDACTED_PRIVATE_VALUE]' }, { token: '[REDACTED_FACE]' }, { time: 'raw OCR' }, { surface: 'filename' },
])('rejects audit entries with unsafe or inconsistent fields %o', fields => {
  const entry = auditEntry('email', 'text', time)
  expect(validateAudit({ version: 1, entries: [{ ...entry, ...fields }] })).toBe(false)
})

it('validates value-free action events and rejects action payloads and handle IDs', () => {
  const entry = actionAuditEntry('credit-card', 'blocked_exfiltration', time)
  const enriched = { ...entry, payload: 'fictional test value', targetOrigin: 'https://example.test', handle: 'XCRYPT_CREDIT_CARD_11111111' }
  expect(auditLog([enriched]).entries).toEqual([entry])
  expect(validateAudit(auditLog([entry]))).toBe(true)
  expect(validateAudit({ version: 1, entries: [enriched] })).toBe(false)
  expect(validateAudit({ version: 1, entries: [{ ...entry, token: enriched.handle }] })).toBe(false)
  expect(validateAudit({ version: 1, entries: [{ ...entry, surface: 'text' }] })).toBe(false)
})
