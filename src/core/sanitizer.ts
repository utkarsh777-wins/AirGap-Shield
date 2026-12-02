import { auditEntry, type AuditEntry, type RedactionCategory } from './audit'
import type { AgentPolicy } from './policy'
import { detect } from './riskEngine'

export interface TextDetection {
  category: RedactionCategory
  start: number
  end: number
  token: string
}

export interface SanitizedTextPayload {
  sanitizedText: string
  detections: TextDetection[]
  auditEntries: AuditEntry[]
}

/** Replaces matched values with stable tokens and returns value-free metadata. */
export function sanitizeTextPayload(rawText: string, policy: AgentPolicy, now = new Date()): SanitizedTextPayload {
  const detections: TextDetection[] = []
  const auditEntries: AuditEntry[] = []
  let cursor = 0
  let sanitizedText = ''

  for (const { kind, start, end } of detect(rawText, policy)) {
    const entry = auditEntry(kind, 'text', now)
    sanitizedText += rawText.slice(cursor, start) + entry.token
    cursor = end
    detections.push({ category: entry.category, start, end, token: entry.token })
    auditEntries.push(entry)
  }
  sanitizedText += rawText.slice(cursor)

  return { sanitizedText, detections, auditEntries }
}
