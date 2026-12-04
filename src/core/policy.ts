import schema from '../../spec/policy.schema.json'

export const kinds = [
  'api-key', 'jwt', 'env', 'entropy', 'discord-token', 'credit-card',
  'aadhaar', 'pan', 'upi', 'email', 'ipv4', 'ipv6', 'otp', 'phone',
  'call-banner', 'name', 'id-number', 'dob', 'expiry-date', 'address', 'discord', 'private-key',
] as const
export type RiskKind = typeof kinds[number]
export const maskStyles = ['blur', 'pixelate', 'solid'] as const
export type MaskStyle = typeof maskStyles[number]
export const redactionModes = ['strip', 'ghost'] as const
export type RedactionMode = typeof redactionModes[number]
export const ruleLists = ['blocklist', 'blocklistRegex', 'allowlist', 'allowlistRegex'] as const
export type RuleList = typeof ruleLists[number]

export interface AgentPolicy extends Partial<Record<RuleList, readonly string[]>> {
  version: 1
  enabled: readonly RiskKind[]
  blurFaces: boolean
  maskStyle: MaskStyle
  redactionMode?: RedactionMode
  entropyThreshold?: number
  confidenceThreshold?: number
}

export const defaultAgentPolicy: AgentPolicy = {
  version: 1,
  enabled: kinds,
  blurFaces: true,
  maskStyle: 'blur',
  redactionMode: 'ghost',
  allowlist: ['localhost', '127.0.0.1'],
}

export function parseAgentPolicy(json: string): AgentPolicy {
  const value = JSON.parse(json)
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || schema.required.some(key => !Object.hasOwn(value, key))
    || Object.keys(value).some(key => !Object.hasOwn(schema.properties, key))
    || value.version !== schema.properties.version.const) {
    throw new Error('Choose a version 1 XCrypt Agent policy.')
  }
  if (!Array.isArray(value.enabled)
    || !value.enabled.every((kind: RiskKind) => kinds.includes(kind))
    || new Set(value.enabled).size !== value.enabled.length) {
    throw new Error('The policy must list unique, supported detector names.')
  }
  if (typeof value.blurFaces !== 'boolean' || !maskStyles.includes(value.maskStyle)) {
    throw new Error('Set blurFaces to true or false and choose blur, pixelate or solid.')
  }
  if ('redactionMode' in value && !redactionModes.includes(value.redactionMode)) {
    throw new Error('Choose ghost or strip as the text redaction mode.')
  }
  for (const list of ruleLists) {
    if (!(list in value)) continue
    const { maxItems } = schema.$defs.ruleList
    const { maxLength } = schema.$defs.ruleList.items
    if (!Array.isArray(value[list]) || value[list].length > maxItems) {
      throw new Error('Each rule list supports up to ' + maxItems + ' entries.')
    }
    for (const rule of value[list]) {
      if (typeof rule !== 'string' || !rule.trim() || Array.from(rule).length > maxLength) {
        throw new Error('Rules must contain 1–' + maxLength + ' characters.')
      }
      if (list.endsWith('Regex')) {
        try { new RegExp(rule, 'gi') }
        catch { throw new Error('The policy contains an invalid regular expression.') }
      }
    }
  }
  for (const key of ['entropyThreshold', 'confidenceThreshold'] as const) {
    const { minimum, maximum } = schema.properties[key]
    if (key in value && (!Number.isFinite(value[key]) || value[key] < minimum || value[key] > maximum)) {
      throw new Error(key + ' must be between ' + minimum + ' and ' + maximum + '.')
    }
  }
  return value
}
