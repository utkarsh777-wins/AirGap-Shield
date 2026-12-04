import { auditEntry, type RedactionCategory } from '../src/core/audit'
import { approvalDecisions, Detokenizer, needsEveryUseApproval, type ActionResult, type ApprovalRequest } from '../src/core/detokenizer'
import { GhostVault, isGhostHandle, webOrigin } from '../src/core/ghostVault'
import { defaultAgentPolicy } from '../src/core/policy'
import { detect } from '../src/core/riskEngine'
import { sanitizeTextPayload } from '../src/core/sanitizer'
import type { ContentRequest, PageCapture, PopupRequest, PopupResponse, SanitizedPage } from './protocol'

interface Capture {
  documentId: string
  captureId: string
  fields: NonNullable<PopupResponse['fields']>
}

interface TabSession {
  origin: string
  vault: GhostVault
  detokenizer: Detokenizer
  sequence: number
  counts: NonNullable<PopupResponse['counts']>
  capture?: Capture
  pending?: { request: ApprovalRequest; fieldId: string }
}

const sessions = new Map<number, TabSession>()
const unavailable = { status: 'unavailable' } as const

function wipe(tabId: number) {
  const session = sessions.get(tabId)
  session?.detokenizer.cancelPending()
  session?.vault.revokeAll()
  sessions.delete(tabId)
}

function tabSession(tabId: number, origin: string) {
  const existing = sessions.get(tabId)
  if (existing?.origin === origin) return existing
  wipe(tabId)
  const vault = new GhostVault()
  const session: TabSession = { origin, vault, detokenizer: new Detokenizer(vault), sequence: 0, counts: {} }
  sessions.set(tabId, session)
  return session
}

function popupState(session: TabSession): PopupResponse {
  session.detokenizer.sweep()
  if (session.pending && session.pending.request.expiresAt <= Date.now()) session.pending = undefined
  return {
    status: session.pending ? 'pending_approval' : 'ok',
    pending: session.pending?.request,
    fieldId: session.pending?.fieldId,
    fields: session.capture?.fields ?? [],
    counts: session.counts,
  }
}

function redactFieldValue(value: string, kind: string, session: TabSession, time: Date) {
  if (!value) return { value: '' }
  // Mask the complete value of every populated control, even when its format is unknown.
  const findings = detect(value, defaultAgentPolicy)
  const category: RedactionCategory = findings.find(({ kind }) => needsEveryUseApproval(kind))?.kind
    ?? (kind === 'password' ? 'env' : findings[0]?.kind ?? 'custom')
  const fallback = auditEntry(category, 'text', time).token
  const handle = session.vault.mint(value, category, { sourceOrigin: session.origin })
  return { value: handle ?? fallback, category }
}

async function capturePage(tabId: number, session: TabSession): Promise<PopupResponse> {
  session.pending = undefined
  session.capture = undefined
  session.detokenizer.cancelPending()
  const sequence = ++session.sequence
  const [injection] = await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] })
  const documentId = injection?.documentId
  if (!documentId || injection.frameId !== 0) return unavailable
  const page = await chrome.tabs.sendMessage<PageCapture | null>(tabId, { type: 'capture' } satisfies ContentRequest, { documentId })
  const currentOrigin = webOrigin((await chrome.tabs.get(tabId)).url)
  if (!page || page.origin !== session.origin || currentOrigin !== session.origin
    || sessions.get(tabId) !== session || sequence !== session.sequence) return unavailable

  const time = new Date()
  const fields = page.fields.map(({ value, ...field }) => ({ ...field, ...redactFieldValue(value, field.kind, session, time) }))
  const { sanitizedText, auditEntries } = sanitizeTextPayload(session.detokenizer.scrubResponse(page.text), defaultAgentPolicy, time,
    { vault: session.vault, sourceOrigin: session.origin })
  session.counts.redacted = (session.counts.redacted ?? 0) + auditEntries.length + fields.filter(field => field.category).length
  session.capture = {
    documentId, captureId: page.captureId,
    fields: fields.filter(field => field.fillable).map(({ id, kind }) => ({ id, kind })),
  }
  const snapshot: SanitizedPage = { schema: 'xcrypt.agent.snapshot.v1', origin: session.origin, text: sanitizedText, fields }
  return { ...popupState(session), snapshot }
}

async function applyResult(tabId: number, session: TabSession, fieldId: string, result: ActionResult): Promise<PopupResponse> {
  for (const { action } of result.auditEntries) session.counts[action] = (session.counts[action] ?? 0) + 1
  if (result.status === 'pending_approval') {
    session.pending = { request: result.request, fieldId }
    return popupState(session)
  }
  session.pending = undefined
  const state = popupState(session)
  if (result.status === 'blocked_exfiltration' || result.status === 'stale_approval') return { ...state, status: result.status }

  const capture = session.capture
  if (!capture || sessions.get(tabId) !== session) return unavailable
  const filled = await chrome.tabs.sendMessage<boolean>(tabId, {
    type: 'fill', captureId: capture.captureId, origin: session.origin, fieldId, value: result.payload,
  } satisfies ContentRequest, { documentId: capture.documentId })
  return { ...state, status: filled ? (result.status === 'denied' ? 'denied' : 'filled') : 'unavailable' }
}

async function handlePopup(request: PopupRequest): Promise<PopupResponse> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
  const origin = webOrigin(tab?.url)
  if (tab?.id === undefined || !origin) return unavailable
  const tabId = tab.id
  const session = tabSession(tabId, origin)
  switch (request.type) {
    case 'snapshot': return capturePage(tabId, session)
    case 'wipe': wipe(tabId); return { status: 'ok', counts: {}, fields: [] }
    case 'status': return popupState(session)
    case 'evaluate': {
      const { fieldId, handle } = request
      if (session.pending || !session.capture?.fields.some(field => field.id === fieldId)
        || typeof handle !== 'string' || !isGhostHandle(handle)) return unavailable
      return applyResult(tabId, session, fieldId, session.detokenizer.evaluateAction({
        payload: handle, targetOrigin: origin, actionKind: 'fill',
      }))
    }
    case 'decide': {
      const pending = session.pending
      if (!pending || pending.request.id !== request.id || !approvalDecisions.includes(request.decision)) {
        return { ...popupState(session), status: 'stale_approval' }
      }
      return applyResult(tabId, session, pending.fieldId, session.detokenizer.resolveApproval(request.id, request.decision))
    }
  }
  return unavailable
}

chrome.runtime.onMessage.addListener((incoming, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')
    || !incoming || typeof incoming !== 'object') return
  void handlePopup(incoming as PopupRequest).then(respond, () => respond(unavailable))
  return true
})

chrome.tabs.onRemoved.addListener(wipe)
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading' || change.url) wipe(tabId)
})
