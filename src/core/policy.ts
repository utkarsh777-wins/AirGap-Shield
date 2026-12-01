export const kinds = ['aadhaar', 'pan', 'upi', 'otp', 'ipv4', 'ipv6', 'email', 'discord', 'discord-token', 'jwt', 'api-key', 'env', 'entropy', 'phone', 'dob', 'expiry-date', 'name', 'id-number', 'address', 'credit-card', 'call-banner', 'face', 'nsfw-sensitive'] as const
export type RiskKind = typeof kinds[number]
export type RuleList = 'blacklist' | 'whitelist' | 'blacklistRegex' | 'whitelistRegex'
export interface Policy extends Partial<Record<RuleList, readonly string[]>> {
  enabled: readonly RiskKind[]
  entropyThreshold?: number
  confidenceThreshold?: number
}
// The policy the redactor is currently enforcing (preset or imported JSON).
export type ActivePolicy = Policy

export const presets = {
  gaming: { enabled: ['otp', 'ipv4', 'ipv6', 'email', 'discord', 'discord-token'], whitelistRegex: ['^\\d{1,3}:\\d{2}$', '^\\d{1,3}\\s*[-–]\\s*\\d{1,3}$'] },
  work: { enabled: ['email', 'otp', 'ipv4', 'ipv6', 'api-key', 'jwt', 'env', 'entropy', 'aadhaar', 'pan', 'upi', 'credit-card', 'phone', 'dob', 'expiry-date', 'name', 'id-number', 'address', 'call-banner', 'face', 'nsfw-sensitive'], whitelist: ['localhost', '127.0.0.1'] },
  studio: { enabled: kinds },
} as const satisfies Record<string, Policy>
export type Preset = keyof typeof presets

export function studioPolicy(preset: Preset): Policy {
  const policy: Policy = presets[preset]
  return { ...policy, enabled: policy.enabled.filter(kind => kind !== 'nsfw-sensitive' && (preset !== 'work' || kind !== 'face')) }
}

const listSchema = { type: 'array', maxItems: 64, items: { type: 'string', minLength: 1, maxLength: 256 } }
export const customPolicySchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object', additionalProperties: false, required: ['enabled'],
  properties: {
    enabled: { type: 'array', uniqueItems: true, items: { enum: kinds } },
    blacklist: listSchema, whitelist: listSchema, blacklistRegex: listSchema, whitelistRegex: listSchema,
    entropyThreshold: { type: 'number', minimum: 0, maximum: 8 },
    confidenceThreshold: { type: 'number', minimum: 0, maximum: 1 },
  },
} as const

export function parseCustomPolicy(json: string): Policy {
  const value = JSON.parse(json)
  if (!value || typeof value !== 'object' || !Array.isArray(value.enabled)
    || !value.enabled.every((kind: RiskKind) => kinds.includes(kind))
    || new Set(value.enabled).size !== value.enabled.length
    || Object.keys(value).some(key => !Object.hasOwn(customPolicySchema.properties, key))) {
    throw new Error('Use a policy object with unique, supported detector names in “enabled”.')
  }
  for (const list of ['blacklist', 'whitelist', 'blacklistRegex', 'whitelistRegex'] as const) {
    if (!(list in value)) continue
    if (!Array.isArray(value[list]) || value[list].length > 64) throw new Error('Each rule list supports up to 64 entries.')
    for (const item of value[list]) {
      if (typeof item !== 'string' || !item.trim() || item.length > 256) throw new Error('Rules must contain 1–256 characters.')
      if (list.endsWith('Regex')) new RegExp(item, 'gi')
    }
  }
  for (const [key, maximum] of [['entropyThreshold', 8], ['confidenceThreshold', 1]] as const) {
    if (key in value && (!Number.isFinite(value[key]) || value[key] < 0 || value[key] > maximum)) {
      throw new Error(key + ' must be between 0 and ' + maximum + '.')
    }
  }
  return value
}
