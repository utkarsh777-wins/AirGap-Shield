import { actionAuditEntry, type ActionAuditEntry, type ActionAuditKind, type RedactionCategory } from './audit'
import { ghostCategory, ghostHandles, substituteGhostHandles, webOrigin, type GhostMetadata, type GhostVault } from './ghostVault'

export const actionKinds = ['fill', 'tool_call', 'send_payload'] as const
export type ActionKind = typeof actionKinds[number]
export const approvalDecisions = ['approve_once', 'pin_origin', 'deny'] as const
export type ApprovalDecision = typeof approvalDecisions[number]
const highRisk = new Set<RedactionCategory>([
  'api-key', 'credit-card', 'aadhaar', 'pan', 'private-key', 'jwt', 'env', 'discord-token', 'entropy',
])
const approvalTtlMs = 60_000

export function needsEveryUseApproval(category: RedactionCategory): boolean {
  return highRisk.has(category)
}

export interface AgentAction {
  payload: string
  targetOrigin: string
  actionKind: ActionKind
}

export interface ApprovalRequest {
  id: string
  handles: readonly { handle: string; category: RedactionCategory }[]
  targetOrigin: string
  actionKind: ActionKind
  expiresAt: number
}

export function approvalHelp({ handles }: ApprovalRequest): string {
  return handles.some(({ category }) => needsEveryUseApproval(category))
    ? 'High-risk credential — requires approval on every action.'
    : 'First-time unpinned origin — approve once or pin for this session.'
}

export type ActionResult =
  | { status: 'pending_approval'; request: ApprovalRequest; auditEntries: ActionAuditEntry[] }
  | { status: 'stale_approval'; auditEntries: [] }
  | { status: 'ready' | 'blocked_exfiltration' | 'denied'; payload: string; releasedCount: number; auditEntries: ActionAuditEntry[] }

interface PendingAction {
  request: ApprovalRequest
  payload: string
}

export class Detokenizer {
  #pending = new Map<string, PendingAction>()

  constructor(private readonly vault: GhostVault, private readonly clock = Date.now) {}

  #audit(handles: readonly string[], action: ActionAuditKind): ActionAuditEntry[] {
    const time = new Date(this.clock())
    return handles.map(handle => actionAuditEntry(ghostCategory(handle), action, time))
  }

  #blocked(payload: string, handles: readonly string[]): ActionResult {
    return { status: 'blocked_exfiltration', payload, releasedCount: 0, auditEntries: this.#audit(handles, 'blocked_exfiltration') }
  }

  #release(payload: string, handles: readonly string[], targetOrigin: string, decision?: ApprovalDecision): ActionResult {
    const values = this.vault.release(handles, targetOrigin, decision === 'pin_origin')
    if (!values) return this.#blocked(payload, handles)
    return {
      status: 'ready',
      payload: substituteGhostHandles(payload, values),
      releasedCount: values.size,
      auditEntries: [...(decision ? this.#audit(handles, 'approved') : []), ...this.#audit(handles, 'released')],
    }
  }

  sweep() {
    this.vault.sweep()
    const now = this.clock()
    for (const [id, { request }] of this.#pending) {
      if (request.expiresAt <= now) this.#pending.delete(id)
    }
  }

  cancelPending() {
    this.#pending.clear()
  }

  evaluateAction({ payload, targetOrigin, actionKind }: AgentAction): ActionResult {
    this.sweep()
    const handles = ghostHandles(payload)
    if (!handles.length) return { status: 'ready', payload, releasedCount: 0, auditEntries: [] }
    const origin = webOrigin(targetOrigin)
    if (!origin || handles.length > 32) return this.#blocked(payload, handles.slice(0, 32))
    const metadata = handles.map(handle => this.vault.metadata(handle))
    const eligible = metadata.filter((entry): entry is GhostMetadata =>
      !!entry && entry.usesRemaining !== 0 && entry.allowedOrigins.includes(origin))
    // One ineligible handle holds back every value in the action.
    if (eligible.length !== handles.length) return this.#blocked(payload, handles)
    if (!eligible.some(entry => needsEveryUseApproval(entry.category) || !entry.pinnedOrigins.includes(origin))) {
      return this.#release(payload, handles, origin)
    }
    if (this.#pending.size >= 32 || payload.length > 100_000) return this.#blocked(payload, handles)
    const now = this.clock()
    const request: ApprovalRequest = {
      id: crypto.randomUUID(),
      handles: eligible.map(({ handle, category }) => ({ handle, category })),
      targetOrigin: origin,
      actionKind,
      expiresAt: Math.min(now + approvalTtlMs, ...eligible.map(entry => entry.expiresAt)),
    }
    this.#pending.set(request.id, { request: structuredClone(request), payload })
    return { status: 'pending_approval', request, auditEntries: this.#audit(handles, 'pending_approval') }
  }

  resolveApproval(id: string, decision: ApprovalDecision): ActionResult {
    this.sweep()
    const pending = this.#pending.get(id)
    if (!pending || !approvalDecisions.includes(decision)) return { status: 'stale_approval', auditEntries: [] }
    this.#pending.delete(id)
    const { request, payload } = pending
    const handles = request.handles.map(({ handle }) => handle)
    if (decision === 'deny') return { status: 'denied', payload, releasedCount: 0, auditEntries: this.#audit(handles, 'denied') }
    return this.#release(payload, handles, request.targetOrigin, decision)
  }

  scrubResponse(text: string): string {
    return this.vault.scrubResponse(text)
  }
}
