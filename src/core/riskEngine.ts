import { type Policy, type RiskKind } from './policy'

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

function validCard(value: string) {
  const digits = value.replace(/\D/g, '')
  if (/^(\d)\1+$/.test(digits)) return false
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i])
    if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2
    sum += n
  }
  return sum % 10 === 0
}

const rules: Rule[] = [
  { kind: 'credit-card', pattern: /(?<!\d[ -]?)(?:\d[ -]?){12,18}\d(?![ -]?\d)/g, accept: validCard },
  { kind: 'call-banner', pattern: /\b(?:incoming (?:phone |video |voice )?call|calling you|caller id)\b/gi },
  { kind: 'discord-token', pattern: /\b(?:mfa\.[\w-]{30,}|[\w-]{23,28}\.[\w-]{6}\.[\w-]{24,})\b/g },
  { kind: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g },
  { kind: 'api-key', pattern: /\b(?:(?:AKIA|ASIA)[A-Z0-9]{16}\b|(?:sk-|ghp_|AIza)[A-Za-z0-9_-]{8,})/g },
  { kind: 'env', pattern: /\b[A-Z_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|PRIVATE_KEY)[A-Z_0-9]*\s*=\s*["']?(?<value>[^\s"'#]+)/gi },
  { kind: 'aadhaar', pattern: /(?<!\d)\b\d{4} ?\d{4} ?\d{4}\b(?!\d)/g },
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

export function detect(text: string, policy: Policy): Finding[] {
  const findings: Finding[] = []
  const spans = (keywords: readonly string[] = [], patterns: readonly string[] = []) => {
    const result: { start: number; end: number; value: string }[] = []
    for (const pattern of [...keywords.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), ...patterns]) {
      for (const match of text.matchAll(new RegExp(pattern, 'gi'))) {
        if (match[0]) result.push({ start: match.index!, end: match.index! + match[0].length, value: match[0] })
      }
    }
    return result
  }
  const allowed = spans(policy.whitelist, policy.whitelistRegex)
  const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && a.end > b.start
  for (const rule of rules) {
    if (!policy.enabled.includes(rule.kind)) continue
    for (const match of text.matchAll(rule.pattern)) {
      const value = match.groups?.value ?? match[0]
      const start = match.index! + match[0].lastIndexOf(value)
      const end = start + value.length
      if (rule.kind === 'entropy' && entropy(value) < (policy.entropyThreshold ?? 3.7)) continue
      if (rule.accept && !rule.accept(value)) continue
      if (findings.some(f => start < f.end && end > f.start)) continue
      findings.push({ kind: rule.kind, value, start, end })
    }
  }
  for (const match of spans(policy.blacklist, policy.blacklistRegex)) {
    if (!findings.some(f => overlaps(f, match))) findings.push({ ...match, kind: 'custom' })
  }
  return findings.filter(f => !allowed.some(a => overlaps(f, a))).sort((a, b) => a.start - b.start)
}
