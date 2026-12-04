import type { RiskKind } from './policy'

/** Stable token names shared by text, image and exported audit entries. */
export const tokenNames = {
  aadhaar: 'AADHAAR', pan: 'PAN', upi: 'UPI', otp: 'OTP',
  ipv4: 'IPV4', ipv6: 'IPV6', email: 'EMAIL', discord: 'DISCORD',
  'discord-token': 'DISCORD_TOKEN', jwt: 'JWT', 'api-key': 'API_KEY',
  env: 'ENV_SECRET', entropy: 'HIGH_ENTROPY', phone: 'PHONE', dob: 'DOB', 'expiry-date': 'EXPIRY_DATE',
  name: 'NAME', 'id-number': 'ID_NUMBER', address: 'ADDRESS',
  'credit-card': 'CARD', 'call-banner': 'CALL_BANNER', face: 'FACE', custom: 'CUSTOM', unreadable: 'UNREADABLE',
  'private-key': 'PRIVATE_KEY',
} as const satisfies Record<RiskKind | 'face' | 'custom' | 'unreadable', string>

export type RedactionCategory = keyof typeof tokenNames
export type AuditSurface = 'text' | 'image'
export const actionAuditKinds = ['blocked_exfiltration', 'pending_approval', 'approved', 'denied', 'released'] as const
export type ActionAuditKind = typeof actionAuditKinds[number]
interface AuditFields {
  time: string
  category: RedactionCategory
  token: string
}

export type RedactionAuditEntry = AuditFields & { action: 'redacted'; surface: AuditSurface }
export type ActionAuditEntry = AuditFields & { action: ActionAuditKind; surface: 'action' }
export type AuditEntry = RedactionAuditEntry | ActionAuditEntry

export function redactionToken(category: RedactionCategory): string {
  return '[REDACTED_' + tokenNames[category] + ']'
}

// Project onto a fixed set of fields. OCR text, detector IDs and rules never enter the report.
export function auditEntry(label: string, surface: AuditSurface, time: Date): RedactionAuditEntry {
  const category = Object.hasOwn(tokenNames, label) ? label as RedactionCategory : 'custom'
  return { time: time.toISOString(), action: 'redacted', category, token: redactionToken(category), surface }
}

export function actionAuditEntry(category: RedactionCategory, action: ActionAuditKind, time: Date): ActionAuditEntry {
  const entry = auditEntry(category, 'text', time)
  return { ...entry, action, surface: 'action' }
}

export function auditLog(entries: readonly AuditEntry[]) {
  return {
    version: 1 as const,
    entries: entries.map(({ time, category, surface, action }) => {
      if (surface === 'action' && actionAuditKinds.includes(action)) {
        return actionAuditEntry(category, action, new Date(time))
      }
      return auditEntry(category, surface === 'image' ? 'image' : 'text', new Date(time))
    }),
  }
}
