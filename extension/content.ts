import type { CapturedField, ContentRequest, PageCapture } from './protocol'

type Field = HTMLInputElement | HTMLTextAreaElement
const visibleInputTypes = new Set(['text', 'search', 'email', 'password', 'tel', 'url', 'number', 'date', 'time', 'datetime-local', 'month', 'week'])
const fillableInputTypes = new Set(['text', 'search', 'email', 'password', 'tel', 'url'])

function visible(element: HTMLElement) {
  if (!element.getClientRects().length) return false
  return !element.checkVisibility || element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
}

function canFill(field: Field) {
  if (!field.isConnected || !visible(field) || field.matches(':disabled') || field.readOnly
    || (field instanceof HTMLInputElement && !fillableInputTypes.has(field.type))) return false
  try {
    return !field.form || new URL(field.form.action, location.href).origin === location.origin
  } catch { return false }
}

function install() {
  let current: { id: string; url: string; fields: Map<string, Field> } | undefined
  let sequence = 0

  function capture(): PageCapture | null {
    current = undefined
    if (!document.body?.getClientRects().length || getComputedStyle(document.body).visibility !== 'visible') return null
    // innerText walks rendered DOM text and preserves line breaks for adjacent-label detection.
    const text = document.body.innerText
    if (text.length > 200_000) return null
    const fields = new Map<string, Field>()
    const captured: CapturedField[] = []
    for (const field of document.querySelectorAll<Field>('input, textarea')) {
      if (!visible(field) || (field instanceof HTMLInputElement && !visibleInputTypes.has(field.type))) continue
      if (captured.length >= 200 || field.value.length > 20_000) return null
      const id = 'field-' + (captured.length + 1)
      const kind = field instanceof HTMLInputElement ? field.type : 'textarea'
      const fillable = canFill(field)
      if (fillable) fields.set(id, field)
      captured.push({ id, kind, fillable, value: field.value })
    }
    current = { id: String(++sequence), url: location.href, fields }
    return { origin: location.origin, captureId: current.id, text, fields: captured }
  }

  chrome.runtime.onMessage.addListener((incoming, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab || !incoming || typeof incoming !== 'object') return
    const request = incoming as ContentRequest
    if (request.type === 'capture') {
      respond(capture())
    } else if (request.type === 'fill') {
      const field = current?.fields.get(request.fieldId)
      if (!field || current?.id !== request.captureId || current.url !== location.href
        || request.origin !== location.origin || !canFill(field) || typeof request.value !== 'string') {
        respond(false)
        return
      }
      const prototype = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
      const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
      if (!setter) { respond(false); return }
      setter.call(field, request.value)
      field.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
      respond(true)
    }
  })
}

// Active-tab injection can run again on the same document. Install one listener.
const scope = globalThis as typeof globalThis & { xcryptContentInstalled?: boolean }
if (!scope.xcryptContentInstalled) {
  scope.xcryptContentInstalled = true
  install()
}
