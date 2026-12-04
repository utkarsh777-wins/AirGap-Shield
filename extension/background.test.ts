import { afterEach, expect, it, vi } from 'vitest'
import type { ContentRequest, PageCapture, PopupRequest, PopupResponse } from './protocol'

const origin = 'https://checkout.example.test'
const popupUrl = 'chrome-extension://test/popup.html'
const email = 'fixture@example.test'
const password = 'synthetic fixture only'

async function startWorker() {
  let tab = { id: 1, url: origin }
  let onMessage: Parameters<typeof chrome.runtime.onMessage.addListener>[0]
  let onUpdated: Parameters<typeof chrome.tabs.onUpdated.addListener>[0]
  const page: PageCapture = {
    origin, captureId: '1', text: `Email: ${email}\nMirror ${password}\n${btoa(password)}`,
    fields: [
      { id: 'field-1', kind: 'email', fillable: true, value: email },
      { id: 'field-2', kind: 'password', fillable: true, value: password },
      { id: 'field-3', kind: 'text', fillable: false, value: '' },
    ],
  }
  const sendMessage = vi.fn(async (_tabId: number, request: ContentRequest, _options: { documentId: string }) =>
    request.type === 'capture' ? { ...page, origin: new URL(tab.url).origin } : true)

  vi.stubGlobal('chrome', {
    runtime: { id: 'test', getURL: () => popupUrl, onMessage: { addListener: (listener: typeof onMessage) => { onMessage = listener } } },
    scripting: { executeScript: async () => [{ frameId: 0, documentId: 'document-123' }] },
    tabs: {
      query: async () => [tab],
      get: async () => tab,
      sendMessage,
      onRemoved: { addListener: vi.fn() },
      onUpdated: { addListener: (listener: typeof onUpdated) => { onUpdated = listener } },
    },
  })
  vi.resetModules()
  await import('./background')
  return {
    sendMessage,
    navigate(url: string) { tab = { ...tab, url }; onUpdated(tab.id, { url }) },
    message(request: PopupRequest, url = popupUrl) {
      return new Promise<PopupResponse | undefined>(resolve => {
        if (onMessage(request, { id: 'test', url }, response => resolve(response as PopupResponse)) !== true) resolve(undefined)
      })
    },
  }
}

afterEach(() => vi.unstubAllGlobals())

it('returns a sanitized snapshot and sends an approved value only to the captured document and field', async () => {
  const worker = await startWorker()
  expect(await worker.message({ type: 'snapshot' }, origin)).toBeUndefined()
  const capture = await worker.message({ type: 'snapshot' })
  const handle = capture?.snapshot?.fields[0].value!
  const passwordHandle = capture?.snapshot?.fields[1].value!
  expect(handle).toMatch(/^XCRYPT_EMAIL_[0-9a-f]{8}$/)
  expect(passwordHandle).toMatch(/^XCRYPT_ENV_SECRET_[0-9a-f]{8}$/)
  expect(capture?.snapshot?.text).toBe(`Email: ${handle}\nMirror ${passwordHandle}\n${passwordHandle}`)
  expect(capture?.fields?.map(({ id }) => id)).toEqual(['field-1', 'field-2'])
  const pending = await worker.message({ type: 'evaluate', handle, fieldId: 'field-1' })
  expect(pending).toMatchObject({ status: 'pending_approval', pending: { targetOrigin: origin } })
  expect(worker.sendMessage).toHaveBeenCalledTimes(1)
  const filled = await worker.message({ type: 'decide', id: pending?.pending?.id!, decision: 'approve_once' })
  expect(filled).toMatchObject({ status: 'filled', counts: { approved: 1, released: 1 } })
  expect(worker.sendMessage).toHaveBeenLastCalledWith(1, {
    type: 'fill', captureId: '1', origin, fieldId: 'field-1', value: email,
  }, { documentId: 'document-123' })
  for (const value of [email, password, btoa(password)]) expect(JSON.stringify([capture, pending, filled])).not.toContain(value)
})

it('uses a decoy on denial and clears pending and prior handles on navigation', async () => {
  const worker = await startWorker()
  const capture = await worker.message({ type: 'snapshot' })
  const handle = capture?.snapshot?.fields[0].value!
  const evaluate = { type: 'evaluate', handle, fieldId: 'field-1' } as const
  let pending = await worker.message(evaluate)
  const denied = await worker.message({ type: 'decide', id: pending?.pending?.id!, decision: 'deny' })
  expect(denied).toMatchObject({ status: 'denied', counts: { denied: 1 } })
  expect(worker.sendMessage.mock.lastCall?.[1]).toMatchObject({ type: 'fill', value: handle })
  pending = await worker.message(evaluate)
  worker.navigate('https://other.example.test')
  expect(await worker.message({ type: 'decide', id: pending?.pending?.id!, decision: 'approve_once' })).toMatchObject({ status: 'stale_approval' })
  await worker.message({ type: 'snapshot' })
  expect(await worker.message(evaluate)).toMatchObject({ status: 'blocked_exfiltration', counts: { blocked_exfiltration: 1 } })
  expect(worker.sendMessage.mock.lastCall?.[1]).toMatchObject({ type: 'capture' })
})
