import { approvalHelp, type ApprovalDecision, type ApprovalRequest } from '../src/core/detokenizer'
import type { PopupRequest, PopupResponse } from './protocol'

const copy = document.querySelector<HTMLButtonElement>('#copy')!
const wipe = document.querySelector<HTMLButtonElement>('#wipe')!
const status = document.querySelector<HTMLParagraphElement>('#status')!
const fill = document.querySelector<HTMLFormElement>('#fill')!
const field = document.querySelector<HTMLSelectElement>('#field')!
const handle = document.querySelector<HTMLInputElement>('#handle')!
const evaluate = document.querySelector<HTMLButtonElement>('#evaluate')!
const approval = document.querySelector<HTMLElement>('#approval')!
const target = document.querySelector<HTMLParagraphElement>('#approval-target')!
const handles = document.querySelector<HTMLUListElement>('#approval-handles')!
const help = document.querySelector<HTMLParagraphElement>('#approval-help')!
const counts = document.querySelector<HTMLDListElement>('#counts')!
const decisionButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-decision]')]

let pending: ApprovalRequest | undefined
let expiryTimer: number | undefined
let busy = false

function updateControls() {
  copy.disabled = busy || !!pending
  wipe.disabled = busy
  field.disabled = handle.disabled = evaluate.disabled = busy || !!pending || !field.options.length
  for (const button of decisionButtons) button.disabled = busy
}

function render(response: PopupResponse, message: string) {
  pending = response.pending
  const previous = field.value
  field.replaceChildren(...(response.fields ?? []).map(({ id, kind }) => new Option(id + ' · ' + kind, id)))
  if ([...field.options].some(option => option.value === previous)) field.value = previous
  approval.hidden = !pending
  target.textContent = pending ? pending.targetOrigin + ' · ' + response.fieldId : ''
  help.textContent = pending ? approvalHelp(pending) : ''
  handles.replaceChildren(...(pending?.handles.map(({ handle, category }) => {
    const li = document.createElement('li')
    li.textContent = handle + ' · ' + category
    return li
  }) ?? []))
  counts.replaceChildren()
  for (const [key, label] of [
    ['redacted', 'Redacted'], ['blocked_exfiltration', 'Blocked'], ['pending_approval', 'Approval requests'],
    ['approved', 'Approved'], ['denied', 'Denied'], ['released', 'Released'],
  ] as const) {
    const term = document.createElement('dt')
    const count = document.createElement('dd')
    term.textContent = label
    count.textContent = String(response.counts?.[key] ?? 0)
    counts.append(term, count)
  }
  status.textContent = message
  window.clearTimeout(expiryTimer)
  if (pending) expiryTimer = window.setTimeout(() => void run({ type: 'status' }), Math.max(1, pending.expiresAt - Date.now()))
}

async function run(request: PopupRequest) {
  if (busy) return
  busy = true
  updateControls()
  try {
    const response = await chrome.runtime.sendMessage<PopupResponse>(request)
    const messages: Record<PopupResponse['status'], string> = {
      ok: 'Capture the active page to copy a snapshot or choose a field.',
      pending_approval: 'Fill paused for approval.',
      blocked_exfiltration: 'Release blocked. The handle remains a decoy.',
      stale_approval: 'Approval expired. Evaluate the fill again.',
      filled: 'Handle resolved and field filled locally.',
      denied: 'Release denied. The field received the decoy handle.',
      unavailable: 'Page or field unavailable. Capture the top-level page again.',
    }
    let message = messages[response.status]
    if (response.snapshot) {
      try {
        await navigator.clipboard.writeText(JSON.stringify(response.snapshot, null, 2))
        message = 'Sanitized page copied. Review the snapshot before sharing.'
      } catch { message = 'Clipboard unavailable. Try again with the popup focused.' }
    } else if (request.type === 'wipe' && response.status === 'ok') {
      handle.value = ''
      message = 'Session vault wiped.'
    }
    render(response, message)
  } catch {
    render({ status: 'unavailable' }, 'Extension unavailable. Open a regular web page and try again.')
  } finally {
    busy = false
    updateControls()
  }
}

copy.addEventListener('click', () => void run({ type: 'snapshot' }))
wipe.addEventListener('click', () => void run({ type: 'wipe' }))
fill.addEventListener('submit', event => {
  event.preventDefault()
  void run({ type: 'evaluate', handle: handle.value.trim(), fieldId: field.value })
})
for (const button of decisionButtons) {
  button.addEventListener('click', () => {
    if (pending) void run({ type: 'decide', id: pending.id, decision: button.dataset.decision as ApprovalDecision })
  })
}
void run({ type: 'status' })
