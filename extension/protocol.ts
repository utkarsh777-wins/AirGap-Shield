import type { ActionAuditKind, RedactionCategory } from '../src/core/audit'
import type { ApprovalDecision, ApprovalRequest } from '../src/core/detokenizer'

export interface CapturedField {
  id: string
  kind: string
  fillable: boolean
  value: string
}

export type ContentRequest =
  | { type: 'capture' }
  | { type: 'fill'; captureId: string; origin: string; fieldId: string; value: string }

export interface PageCapture {
  origin: string
  captureId: string
  text: string
  fields: CapturedField[]
}

export interface SanitizedPage {
  schema: 'xcrypt.agent.snapshot.v1'
  origin: string
  text: string
  fields: (CapturedField & { category?: RedactionCategory })[]
}

export type PopupRequest =
  | { type: 'status' | 'snapshot' | 'wipe' }
  | { type: 'evaluate'; handle: string; fieldId: string }
  | { type: 'decide'; id: string; decision: ApprovalDecision }

export interface PopupResponse {
  status: 'ok' | 'pending_approval' | 'blocked_exfiltration' | 'stale_approval' | 'filled' | 'denied' | 'unavailable'
  snapshot?: SanitizedPage
  fields?: Pick<CapturedField, 'id' | 'kind'>[]
  pending?: ApprovalRequest
  fieldId?: string
  counts?: Partial<Record<ActionAuditKind | 'redacted', number>>
}
