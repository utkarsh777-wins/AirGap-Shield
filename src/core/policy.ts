export const kinds = ['aadhaar', 'pan', 'upi', 'otp', 'ipv4', 'ipv6', 'email', 'discord', 'jwt', 'api-key', 'env', 'entropy', 'phone', 'dob'] as const
export type RiskKind = typeof kinds[number]
export interface Policy {
  enabled: readonly RiskKind[]
  whitelist?: readonly string[]
}

export const presets = {
  gamer: { enabled: ['otp', 'ipv4', 'ipv6', 'discord', 'email', 'upi'] },
  developer: { enabled: ['api-key', 'jwt', 'env', 'entropy', 'email', 'ipv4', 'ipv6'] },
  'id-card': { enabled: ['aadhaar', 'pan', 'phone', 'dob', 'upi'] },
} as const satisfies Record<string, Policy>
export type Preset = keyof typeof presets

export const customPolicySchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object', additionalProperties: false, required: ['enabled'],
  properties: {
    enabled: { type: 'array', uniqueItems: true, items: { enum: kinds } },
    whitelist: { type: 'array', items: { type: 'string' } },
  },
} as const

export function parseCustomPolicy(json: string): Policy {
  const value: unknown = JSON.parse(json)
  if (!value || typeof value !== 'object' || !('enabled' in value)
    || Object.keys(value).some(key => !['enabled', 'whitelist'].includes(key))
    || !Array.isArray(value.enabled) || !value.enabled.every(k => kinds.includes(k))
    || new Set(value.enabled).size !== value.enabled.length
    || ('whitelist' in value && (!Array.isArray(value.whitelist) || !value.whitelist.every(s => typeof s === 'string')))) {
    throw new Error('Supply an enabled list of unique detector names and an optional whitelist of exact values.')
  }
  return value as Policy
}
