import * as ort from 'onnxruntime-web/webgpu'
import { expect, it, vi } from 'vitest'
import { OnnxPaddleAdapter } from './OnnxPaddleAdapter'

const dictionary = ['# PP-OCRv6_small_rec', 'A', 'B', ...Array(18707).fill('?')].join('\n')
const fetchModelFixture = async (url: string) => new Response(url.endsWith('keys.txt') ? dictionary : 'model')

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
  vi.stubGlobal('fetch', fetchModelFixture)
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

it('recognizes PP-OCRv6 in 48 px batches and preserves dark pixels and long crop widths', async () => {
  const map = new Float32Array(192 * 32)
  for (const [left, right, top] of [[10, 25, 2], [50, 65, 2], [22, 179, 18]]) {
    for (let y = top; y < top + 6; y++) map.fill(0.95, y * 192 + left, y * 192 + right)
  }
  const runDetector = vi.fn(async (feeds: Record<string, ort.Tensor>) => {
    expect((feeds.image.data as Float32Array)[0]).toBeCloseTo((56 / 255 - 0.485) / 0.229)
    return { result: new ort.Tensor('float32', map, [1, 1, 32, 192]) }
  })
  const shapes: number[][] = []
  const runRecognizer = vi.fn(async (feeds: Record<string, ort.Tensor>) => {
    const [batch, channels, height] = feeds.image.dims
    shapes.push([...feeds.image.dims])
    expect([channels, height]).toEqual([3, 48])
    expect((feeds.image.data as Float32Array)[0]).toBeCloseTo(56 / 127.5 - 1)
    const data = new Float32Array(batch * 4 * 18710)
    for (let i = 0; i < batch; i++) data[i * 4 * 18710 + i + 1] = 1
    return { result: new ort.Tensor('float32', data, [batch, 4, 18710]) }
  })
  const session = (run: unknown) => ({ inputNames: ['image'], outputNames: ['result'], run,
    release: vi.fn().mockResolvedValue(undefined),
  }) as unknown as ort.InferenceSession
  const create = vi.spyOn(ort.InferenceSession, 'create').mockResolvedValueOnce(session(runDetector))
    .mockResolvedValueOnce(session(runRecognizer))
  vi.stubGlobal('self', { crossOriginIsolated: false, location: { origin: 'http://localhost' } })
  vi.stubGlobal('fetch', fetchModelFixture)
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(public width: number, public height: number) {}
    getContext() {
      return {
        drawImage() {}, resetTransform() {}, clearRect() {}, setTransform() {}, rotate() {}, translate() {},
        getImageData(_x: number, _y: number, w: number, h: number) {
          const data = new Uint8ClampedArray(w * h * 4)
          for (let i = 0; i < data.length; i += 4) data.set([12, 34, 56, 255], i)
          return { data }
        },
      }
    }
  })

  const adapter = new OnnxPaddleAdapter()
  try {
    await adapter.init({ forceWasm: true })
    expect(ort.env.wasm.numThreads).toBe(1)
    const result = await adapter.scan({ width: 192, height: 32 } as ImageBitmap)
    expect(shapes).toEqual([[2, 3, 48, 160], [1, 3, 48, 640]])
    expect(result.map(({ text }) => text)).toEqual(['A', 'B', 'A'])
  } finally {
    adapter.dispose()
    create.mockRestore()
    vi.unstubAllGlobals()
  }
})
