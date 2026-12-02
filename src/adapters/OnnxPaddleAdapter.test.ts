import * as ort from 'onnxruntime-web/webgpu'
import { expect, it, vi } from 'vitest'
import { OnnxPaddleAdapter } from './OnnxPaddleAdapter'

it('retries the same OCR bitmap once with WASM after the WebGPU detector rejects', async () => {
  const gpu = { inputNames: ['image'], run: vi.fn().mockRejectedValue(new Error('device lost')), release: vi.fn().mockResolvedValue(undefined) }
  const cpu = {
    inputNames: ['image'], outputNames: ['text'], release: vi.fn().mockResolvedValue(undefined),
    run: vi.fn(async () => ({ text: new ort.Tensor('float32', new Float32Array(32 * 32), [1, 1, 32, 32]) })),
  }
  const create = vi.spyOn(ort.InferenceSession, 'create')
    .mockResolvedValueOnce(gpu as unknown as ort.InferenceSession)
    .mockResolvedValue(cpu as unknown as ort.InferenceSession)
  const drawImage = vi.fn()
  vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({}) } })
  vi.stubGlobal('self', { crossOriginIsolated: false, location: { origin: 'http://localhost' } })
  vi.stubGlobal('fetch', async () => new Response('test fixture'))
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(public width: number, public height: number) {}
    getContext() { return { drawImage, getImageData: () => ({ data: new Uint8ClampedArray(32 * 32 * 4) }) } }
  })
  const adapter = new OnnxPaddleAdapter()
  try {
    await adapter.init()
    expect(ort.env.wasm.numThreads).toBe(1)
    const bitmap = { width: 32, height: 32 } as ImageBitmap
    await expect(adapter.scan(bitmap)).resolves.toEqual([])
    expect(gpu.release).toHaveBeenCalledOnce()
    expect(drawImage.mock.calls).toEqual([[bitmap, 0, 0, 32, 32], [bitmap, 0, 0, 32, 32]])
    expect(adapter.backend).toBe('wasm')
    expect(create.mock.calls.map(call => call.at(-1))).toMatchObject([
      { executionProviders: ['webgpu', 'wasm'] }, { executionProviders: ['wasm'] }, { executionProviders: ['wasm'] },
    ])
    cpu.run.mockRejectedValueOnce(new Error('CPU failure'))
    await expect(adapter.scan(bitmap)).rejects.toMatchObject({ fault: 'ocr-detect' })
    expect(create).toHaveBeenCalledTimes(3)
  } finally {
    adapter.dispose()
    create.mockRestore()
    vi.unstubAllGlobals()
  }
})
