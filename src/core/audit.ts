import type { RiskKind } from './policy'

/** Stable token names shared by text, image and exported audit entries. */
export const tokenNames = {
  aadhaar: 'AADHAAR', pan: 'PAN', upi: 'UPI', otp: 'OTP',
  ipv4: 'IPV4', ipv6: 'IPV6', email: 'EMAIL', discord: 'DISCORD',
  'discord-token': 'DISCORD_TOKEN', jwt: 'JWT', 'api-key': 'API_KEY',
  env: 'ENV_SECRET', entropy: 'HIGH_ENTROPY', phone: 'PHONE', dob: 'DOB', 'expiry-date': 'EXPIRY_DATE',
  name: 'NAME', 'id-number': 'ID_NUMBER', address: 'ADDRESS',
  'credit-card': 'CARD', 'call-banner': 'CALL_BANNER', face: 'FACE', custom: 'CUSTOM', unreadable: 'UNREADABLE',
} as const satisfies Record<RiskKind | 'face' | 'custom' | 'unreadable', string>

export type RedactionCategory = keyof typeof tokenNames
export type AuditSurface = 'text' | 'image'
export interface AuditEntry {
  time: string
  action: 'redacted'
  category: RedactionCategory
  token: string
  surface: AuditSurface
}

export function redactionToken(category: RedactionCategory): string {
  return '[REDACTED_' + tokenNames[category] + ']'
}

// Project onto a fixed set of fields. OCR text, detector IDs and rules never enter the report.
export function auditEntry(label: string, surface: AuditSurface, time: Date): AuditEntry {
  const category = Object.hasOwn(tokenNames, label) ? label as RedactionCategory : 'custom'
  return { time: time.toISOString(), action: 'redacted', category, token: redactionToken(category), surface }
}

export function auditLog(entries: readonly AuditEntry[]) {
  return { version: 1 as const, entries: entries.map(({ time, category, surface }) => auditEntry(category, surface, new Date(time))) }
}
