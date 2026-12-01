import type { ActivePolicy, RiskKind } from './policy'
import { detect } from './riskEngine'

export type RedactionCategory = RiskKind | 'custom'

/** Stable, human-readable token names used by the outbound text sanitizer. */
const tokenNames: Record<RedactionCategory, string> = {
  aadhaar: 'AADHAAR', pan: 'PAN', upi: 'UPI', otp: 'OTP',
  ipv4: 'IPV4', ipv6: 'IPV6', email: 'EMAIL', discord: 'DISCORD',
  'discord-token': 'DISCORD_TOKEN', jwt: 'JWT', 'api-key': 'API_KEY',
  env: 'ENV_SECRET', entropy: 'HIGH_ENTROPY', phone: 'PHONE', dob: 'DOB', 'expiry-date': 'EXPIRY_DATE',
  name: 'NAME', 'id-number': 'ID_NUMBER', address: 'ADDRESS',
  'credit-card': 'CARD', 'call-banner': 'CALL_BANNER', face: 'FACE',
  'nsfw-sensitive': 'NSFW_SENSITIVE', custom: 'CUSTOM',
}

export function redactionToken(category: RedactionCategory): string {
  return '[REDACTED_' + tokenNames[category] + ']'
}

export function isRedactionCategory(value: string): value is RedactionCategory {
  return Object.hasOwn(tokenNames, value)
}

export interface TextDetection {
  category: RedactionCategory
  start: number
  end: number
  token: string
}

export interface SanitizerAuditEntry {
  time: string
  action: 'redacted'
  category: RedactionCategory
  token: string
  offset: number
}

export interface SanitizedTextPayload {
  sanitizedText: string
  detections: TextDetection[]
  auditEntries: SanitizerAuditEntry[]
}

/**
 * Replaces every detected secret in a page/DOM/LLM payload with a stable
 * `[REDACTED_<CATEGORY>]` token. The returned detections and audit entries are
 * intentionally value-free: the raw secret never leaves this function.
 */
export function sanitizeTextPayload(rawText: string, policy: ActivePolicy, now = new Date()): SanitizedTextPayload {
  const findings = detect(rawText, policy)
  const time = now.toISOString()
  const detections: TextDetection[] = []
  const auditEntries: SanitizerAuditEntry[] = []
  let cursor = 0
  let sanitizedText = ''

  for (const finding of findings) {
    const category = finding.kind
    const token = redactionToken(category)
    sanitizedText += rawText.slice(cursor, finding.start) + token
    cursor = finding.end
    detections.push({ category, start: finding.start, end: finding.end, token })
    auditEntries.push({ time, action: 'redacted', category, token, offset: finding.start })
  }
  sanitizedText += rawText.slice(cursor)

  return { sanitizedText, detections, auditEntries }
}
