import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultAgentPolicy } from '../../core/policy'
import type { ImageScanResponse } from '../../workers/protocol'
import { ImageScanClient } from './scanImage'

const workers: TestWorker[] = []
const result: ImageScanResponse = {
  latency: 20, regions: [], adapters: [{ name: 'paddle', ok: true }, { name: 'face', ok: true }],
}

class TestWorker {
  onmessage: ((event: { data: ImageScanResponse }) => void) | null = null
  postMessage = vi.fn()
  terminate = vi.fn()

  constructor() { workers.push(this) }
}

const bitmap = () => ({ close: vi.fn() }) as unknown as ImageBitmap

beforeEach(() => {
  workers.length = 0
  vi.stubGlobal('Worker', TestWorker)
  vi.stubGlobal('window', { setTimeout, clearTimeout })
})
afterEach(() => vi.unstubAllGlobals())

it('reuses a successful image worker and terminates it with the workspace', async () => {
  const client = new ImageScanClient()
  const first = new AbortController()
  const image = bitmap()
  const scan = client.scan(image, defaultAgentPolicy, first.signal)
  workers[0].onmessage?.({ data: result })
  expect(await scan).toMatchObject({ complete: true })
  expect(workers[0].postMessage).toHaveBeenCalledWith({ bitmap: image, policy: defaultAgentPolicy }, [image])

  first.abort()
  const second = client.scan(bitmap(), defaultAgentPolicy, new AbortController().signal)
  expect(workers).toHaveLength(1)
  workers[0].onmessage?.({ data: result })
  expect(await second).toMatchObject({ complete: true })
  expect(workers[0].terminate).not.toHaveBeenCalled()
  client.dispose()
  expect(workers[0].terminate).toHaveBeenCalledOnce()
})

it('terminates an interrupted worker and ignores its late results', async () => {
  const client = new ImageScanClient()
  const first = new AbortController()
  const scan = client.scan(bitmap(), defaultAgentPolicy, first.signal)
  const lateReply = workers[0].onmessage
  first.abort()
  expect(await scan).toMatchObject({ complete: false })
  expect(workers[0].terminate).toHaveBeenCalledOnce()

  const second = client.scan(bitmap(), defaultAgentPolicy, new AbortController().signal)
  expect(workers).toHaveLength(2)
  lateReply?.({ data: result })
  expect(workers[1].terminate).not.toHaveBeenCalled()
  workers[1].onmessage?.({ data: result })
  expect(await second).toMatchObject({ complete: true })
  client.dispose()
})
