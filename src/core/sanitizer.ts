import { auditEntry, type RedactionAuditEntry, type RedactionCategory } from './audit'
import { isGhostHandle, type GhostLease, type GhostVault } from './ghostVault'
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
  auditEntries: RedactionAuditEntry[]
}

export interface GhostContext extends GhostLease {
  vault: GhostVault
}

/** Replaces matched values with stable tokens and returns value-free metadata. */
export function sanitizeTextPayload(rawText: string, policy: AgentPolicy, now = new Date(), ghost?: GhostContext): SanitizedTextPayload {
  const detections: TextDetection[] = []
  const auditEntries: RedactionAuditEntry[] = []
  let cursor = 0
  let sanitizedText = ''

  for (const { kind, start, end, value } of detect(rawText, policy)) {
    const entry = auditEntry(kind, 'text', now)
    let token = entry.token
    if (policy.redactionMode === 'ghost' && ghost) {
      // Page-supplied placeholders are always decoys. Never store one as a secret.
      if (isGhostHandle(value)) continue
      token = ghost.vault.mint(value, entry.category, ghost) ?? token
    }
    sanitizedText += rawText.slice(cursor, start) + token
    cursor = end
    detections.push({ category: entry.category, start, end, token })
    auditEntries.push(entry)
  }
  sanitizedText += rawText.slice(cursor)

  return { sanitizedText, detections, auditEntries }
}
