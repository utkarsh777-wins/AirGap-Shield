import type { AgentPolicy, RiskKind } from './policy'

export interface Finding { kind: RiskKind | 'custom'; value: string; start: number; end: number }
interface Rule {
  kind: RiskKind
  pattern: RegExp
  accept?: (value: string) => boolean
}

// Each scan receives one OCR text region. Named captures exclude context from matches.
export function entropy(value: string): number {
  const counts = new Map<string, number>()
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1)
  let bits = 0
  for (const count of counts.values()) {
    const p = count / value.length
    bits -= p * Math.log2(p)
  }
  return bits
}

// Luhn (mod 10) checksum used by every major payment card network. Random
// 13–19 digit runs, timestamps and phone numbers are rejected here before they
// can reach the redactor.
export function luhn(value: string): boolean {
  const digits = value.replace(/\D/g, '')
  if (digits.length < 12 || /^(\d)\1+$/.test(digits)) return false
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i])
    if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2
    sum += n
  }
  return sum % 10 === 0
}

// Verhoeff dihedral D5 checksum used by UIDAI Aadhaar numbers. The final digit
// is a check digit, so arbitrary 12-digit runs no longer false-positive.
const verhoeffD = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
] as const
const verhoeffP = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
] as const

export function verhoeff(value: string): boolean {
  const digits = value.replace(/\D/g, '')
  if (digits.length !== 12 || /^(\d)\1+$/.test(digits)) return false
  let checksum = 0
  for (let i = 0; i < digits.length; i++) {
    checksum = verhoeffD[checksum][verhoeffP[i % 8][Number(digits[digits.length - 1 - i])]]
  }
  return checksum === 0
}

const rules: Rule[] = [
  { kind: 'private-key', pattern: /-----BEGIN (?<key>(?:[A-Z0-9]+ )*PRIVATE KEY)-----[\s\S]+?-----END \k<key>-----/g },
  { kind: 'private-key', pattern: /\b[A-Z_]*PRIVATE_KEY[A-Z_0-9]*[ \t]*=[ \t]*(?:"(?<doubleQuoted>(?:\\.|[^"\\\r\n])*)"|'(?<singleQuoted>[^'\r\n]*)'|(?<value>[^\s"'#]+))/gi },
  { kind: 'credit-card', pattern: /(?<!\d[ -]?)(?:\d[ -]?){12,18}\d(?![ -]?\d)/g, accept: luhn },
  { kind: 'call-banner', pattern: /\b(?:incoming (?:phone |video |voice )?call|calling you|caller id)\b/gi },
  { kind: 'discord-token', pattern: /\b(?:mfa\.[\w-]{30,}|[\w-]{23,28}\.[\w-]{6}\.[\w-]{24,})\b/g },
  { kind: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g },
  { kind: 'api-key', pattern: /\b(?:(?:AKIA|ASIA)[A-Z0-9]{16}\b|(?:sk-|ghp_|AIza)[A-Za-z0-9_-]{8,})/g },
  { kind: 'env', pattern: /\b[A-Z_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|PRIVATE_KEY)[A-Z_0-9]*[ \t]*=[ \t]*(?:"(?<doubleQuoted>(?:\\.|[^"\\\r\n])*)"|'(?<singleQuoted>[^'\r\n]*)'|(?<value>[^\s"'#]+))/gi },
  // AADHAAR_VERHOEFF: only UIDAI-checksum-valid 12-digit candidates are masked.
  { kind: 'aadhaar', pattern: /(?<!\d)\b\d{4} ?\d{4} ?\d{4}\b(?!\d)/g, accept: verhoeff },
  { kind: 'pan', pattern: /\b[A-Z]{5}\d{4}[A-Z]\b/g },
  { kind: 'otp', pattern: /\b(?:otp|code|verify|passcode|verification(?:\s+code)?)\b(?:\s+(?:is|with|using|code)){0,2}[\s:#=-]{0,8}(?<value>\d{4,6})\b(?![:./-]\d)/gi },
  { kind: 'otp', pattern: /\b(?<!\d[:./-])(?<value>\d{4,6})\s+(?:is\s+)?(?:your\s+)?(?:otp|verification code|passcode)\b/gi },
  { kind: 'email', pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi },
  { kind: 'upi', pattern: /(?<![\w.-])[\w][\w.-]{1,}@[a-z][a-z0-9]{1,}(?![\w.-])/gi },
  { kind: 'discord', pattern: /(?:\b[\w.]{2,32}#\d{4}\b|<@!?\d{17,20}>|\bdiscord(?:app)?\.com\/users\/\d{17,20}\b|\bdiscord(?:\s+handle)?\s*:\s*@[\w.]{2,32})/gi },
  { kind: 'ipv4', pattern: /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.]|\.\d)/g,
    accept: value => value.split('.').every(n => Number(n) <= 255 && String(Number(n)) === n) },
  { kind: 'ipv6', pattern: /(?<![\w:])(?:[a-f0-9]{0,4}:){2,}[a-f0-9:.]*(?![\w:])/gi,
    accept: value => { try { return !!new URL('http://[' + value + ']').hostname } catch { return false } } },
  { kind: 'phone', pattern: /(?<!\d)(?:\+91[ -]?)?[6-9]\d{4}[ -]?\d{5}\b/g },
  { kind: 'dob', pattern: /\b(?:dob|birth(?:day)?|date of birth)\s*[:=-]?\s*(?<value>(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}))\b/gi },
  { kind: 'entropy', pattern: /[A-Za-z0-9_+/=-]{16,}/g },
]

const fieldLabels = {
  name: String.raw`(?:(?:student|participant|full|father(?:['’]s)?|mother(?:['’]s)?|guardian(?:['’]s)?|parent(?:['’]s)?)\s+name|name|[sd]\s*[/.]\s*o\.?)`,
  'id-number': String.raw`(?:student\s+id(?:\s*(?:number|no\.?|#))?|(?:registration|reg\.?|roll|id)\s*(?:number|no\.?|#))`,
  dob: String.raw`(?:d\.?o\.?b\.?|date\s+of\s+birth)`,
  'expiry-date': String.raw`(?:valid\s+(?:up\s*to|until|through)|expir(?:y|ation)(?:\s+date)?)`,
  address: String.raw`(?:(?:residential|home|postal|permanent)\s+address|address|c\s*[/.]\s*o\.?)`,
  phone: String.raw`(?:phone|mobile)(?:\s+(?:number|no\.?))?`,
  email: String.raw`e[ -]?mail(?:\s+address)?`,
} satisfies Partial<Record<RiskKind, string>>
const fieldLabel = Object.values(fieldLabels).join('|')
const labelOnly = new RegExp(`^(?:${fieldLabel})[\\s:：=#.–-]*$`, 'i')
const fieldStart = new RegExp(`^(?:${fieldLabel})[ \\t]*[:：=]`, 'i')
const inlineFields = Object.entries(fieldLabels).map(([kind, label]) => ({
  kind: kind as keyof typeof fieldLabels,
  label: new RegExp(`^(?:${label})[\\s:：=#.–-]*$`, 'i'),
  pattern: new RegExp(String.raw`(?:^[ \t]*|(?<=[ \t])(?=(?:${label})[ \t]*[:：=]))(?:${label})(?:(?<nextLine>[ \t]*[:：=–-]?[ \t]*\r?\n[ \t]*)|[ \t]*[:：=–-][ \t]*|[ \t]+)(?<value>\S[^\r\n]*?)(?=[ \t]+(?:${fieldLabel})[ \t]*[:：=]|[ \t]*$)`, 'gim'),
}))

export function isFieldLabel(text: string): boolean {
  return labelOnly.test(text.trim())
}

export function startsWithFormField(text: string): boolean {
  return isFieldLabel(text) || fieldStart.test(text.trim())
}

export function formFieldKind(text: string): RiskKind | undefined {
  return inlineFields.find(field => field.label.test(text.trim()))?.kind
}

export function looksLikeAddressLine(text: string): boolean {
  return /\b(?:street|road|lane|avenue|drive|ward|sector|block|floor|apartment|flat|district|city|village|colony|postal|pin|zip|p\.?\s*o\.?)\b|\b\d{5,6}\b|\p{L}[\p{L} .'-]+,\s*[\p{L}\p{N}]/iu.test(text)
}

type Span = Pick<Finding, 'start' | 'end' | 'value'>
const overlaps = (a: Span, b: Span) => a.start < b.end && a.end > b.start

function ruleSpans(text: string, keywords: readonly string[] = [], patterns: readonly string[] = []): Span[] {
  const result: Span[] = []
  for (const pattern of [...keywords.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), ...patterns]) {
    for (const match of text.matchAll(new RegExp(pattern, 'gi'))) {
      if (match[0]) result.push({ start: match.index!, end: match.index! + match[0].length, value: match[0] })
    }
  }
  return result
}

export function allowlistSpans(text: string, policy: AgentPolicy): Span[] {
  return ruleSpans(text, policy.allowlist, policy.allowlistRegex)
}

export function detect(text: string, policy: AgentPolicy): Finding[] {
  const findings: Finding[] = []
  const allowed = allowlistSpans(text, policy)
  for (const rule of rules) {
    if (!policy.enabled.includes(rule.kind)) continue
    for (const match of text.matchAll(rule.pattern)) {
      let value = match.groups?.value ?? match.groups?.doubleQuoted ?? match.groups?.singleQuoted ?? match[0]
      if (rule.kind === 'entropy') {
        // A public variable name should not add entropy to a short assignment value.
        value = value.replace(/^[A-Z_][A-Z_0-9]*=(?=[^=])/, '')
        if (value.length < 16 || entropy(value) < (policy.entropyThreshold ?? 3.7)) continue
      }
      if (!value) continue
      const start = match.index! + match[0].lastIndexOf(value)
      const end = start + value.length
      if (rule.accept && !rule.accept(value)) continue
      const candidate = { kind: rule.kind, value, start, end }
      if (allowed.some(span => overlaps(span, candidate))) continue
      if (rule.kind === 'env') {
        // Keep a more specific match for an exact span. Mask the whole value
        // when a specific match only covers part of an assignment.
        for (let i = findings.length - 1; i >= 0; i--) {
          const { start: innerStart, end: innerEnd } = findings[i]
          if (start <= innerStart && innerEnd <= end && (start !== innerStart || end !== innerEnd)) findings.splice(i, 1)
        }
      }
      if (!findings.some(f => overlaps(f, candidate))) findings.push(candidate)
    }
  }
  // Form values can include spaces or punctuation and span an existing
  // regex match. Cover the full value while retaining exact checksum matches.
  for (const { kind, pattern } of inlineFields) {
    if (!policy.enabled.includes(kind)) continue
    for (const match of text.matchAll(pattern)) {
      let value = match.groups!.value
      if (match.groups!.nextLine && startsWithFormField(value)) continue
      if (isFieldLabel(value) || !/[\p{L}\p{N}]/u.test(value)) continue
      if ((kind === 'dob' || kind === 'expiry-date' || kind === 'phone') && !/\d/.test(value)) continue
      if (kind === 'email' && !value.includes('@')) continue
      if (kind === 'name' && !/\p{L}/u.test(value)) continue
      const start = match.index! + match[0].lastIndexOf(value)
      if (kind === 'address') {
        for (let i = 0; i < 3; i++) {
          const continuation = /^\r?\n[ \t]*(\S[^\r\n]*)/.exec(text.slice(start + value.length))
          if (!continuation || !looksLikeAddressLine(continuation[1]) || startsWithFormField(continuation[1])) break
          value += continuation[0]
        }
      }
      const field = { kind, value, start, end: start + value.length }
      if (allowed.some(span => overlaps(span, field))) continue
      if (findings.some(f => f.start === field.start && f.end === field.end)) continue
      for (let i = findings.length - 1; i >= 0; i--) {
        if (overlaps(findings[i], field)) findings.splice(i, 1)
      }
      findings.push(field)
    }
  }
  for (const match of ruleSpans(text, policy.blocklist, policy.blocklistRegex)) {
    if (!allowed.some(span => overlaps(span, match)) && !findings.some(f => overlaps(f, match))) findings.push({ ...match, kind: 'custom' })
  }
  return findings.sort((a, b) => a.start - b.start)
}
