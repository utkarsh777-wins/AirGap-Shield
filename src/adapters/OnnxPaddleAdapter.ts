import * as ort from 'onnxruntime-web/webgpu'
import type { Observation, PerceptionAdapter, ScanFrame } from './PerceptionAdapter'

const DET_URL = '/models/paddle/det.onnx'
const REC_URL = '/models/paddle/rec.onnx'
const KEYS_URL = '/models/paddle/keys.txt'
const DET_SIZE = 960
const REC_HEIGHT = 32
const BOX_THRESHOLD = 0.28
const BOX_SCORE = 0.45
const MAX_BOXES = 48

interface Box { x: number; y: number; w: number; h: number; score: number }

function canUseWebGpu() {
  return typeof navigator !== 'undefined' && 'gpu' in navigator
}

/**
 * Mobile PaddleOCR DB detector + CRNN recognizer running entirely in the
 * perception worker. WebGPU is preferred when the device exposes it; the same
 * session transparently falls back to the local WASM binary.
 */
export class OnnxPaddleAdapter implements PerceptionAdapter {
  private detector?: ort.InferenceSession
  private recognizer?: ort.InferenceSession
  private keys: string[] = []

  async init(): Promise<void> {
    ort.env.wasm.wasmPaths = '/ort/'
    // Keep the worker free of SharedArrayBuffer/COOP requirements. Local WASM
    // still runs at interactive speed for one throttled OCR scan.
    ort.env.wasm.numThreads = 1
    ort.env.logLevel = 'error'

    const [detBuffer, recBuffer, keysText] = await Promise.all([
      fetchModel(DET_URL), fetchModel(REC_URL), fetchText(KEYS_URL),
    ])
    this.keys = keysText.replace(/\r\n/g, '\n').split('\n')
    if (this.keys[this.keys.length - 1] === '') this.keys.pop()

    this.detector = await createSession(detBuffer)
    this.recognizer = await createSession(recBuffer)
  }

  async scan(frame: ScanFrame): Promise<Observation[]> {
    if (!this.detector || !this.recognizer) throw new Error('PaddleOCR models are not initialized.')
    const bitmap = frame.bitmap
    if (!bitmap) return []

    const scale = scaleFor(bitmap.width, bitmap.height, DET_SIZE)
    const map = await this.detect(bitmap, scale)
    const boxes = connectedTextBoxes(map, scale, bitmap.width, bitmap.height)
    if (!boxes.length) return []

    const observations: Observation[] = []
    for (const [index, box] of boxes.slice(0, MAX_BOXES).entries()) {
      const text = await this.recognize(bitmap, box)
      observations.push({
        id: 'ocr-' + index,
        text,
        type: 'text',
        confidence: box.score,
        x: box.x / bitmap.width,
        y: box.y / bitmap.height,
        w: box.w / bitmap.width,
        h: box.h / bitmap.height,
      })
    }
    return observations
  }

  private async detect(bitmap: ImageBitmap, scale: Scale): Promise<Float32Array> {
    const session = this.detector!
    const canvas = new OffscreenCanvas(scale.dw, scale.dh)
    const c = canvas.getContext('2d', { willReadFrequently: true })!
    c.drawImage(bitmap, 0, 0, scale.dw, scale.dh)
    const pixels = c.getImageData(0, 0, scale.dw, scale.dh).data
    const input = new Float32Array(3 * scale.dw * scale.dh)
    const size = scale.dw * scale.dh
    for (let i = 0; i < size; i++) {
      const p = i * 4
      // ImageNet normalization used by the DB detector.
      input[i] = (pixels[p] / 255 - 0.485) / 0.229
      input[size + i] = (pixels[p + 1] / 255 - 0.456) / 0.224
      input[size * 2 + i] = (pixels[p + 2] / 255 - 0.406) / 0.225
    }
    const tensor = new ort.Tensor('float32', input, [1, 3, scale.dh, scale.dw])
    try {
      const result = await session.run({ [session.inputNames[0]]: tensor })
      try { return new Float32Array(result[session.outputNames[0]].data as Float32Array) }
      finally { for (const value of Object.values(result)) value.dispose() }
    } finally { tensor.dispose() }
  }

  private async recognize(bitmap: ImageBitmap, box: Box): Promise<string> {
    const session = this.recognizer!
    const width = Math.max(8, Math.round(box.w * REC_HEIGHT / Math.max(1, box.h)))
    const canvas = new OffscreenCanvas(width, REC_HEIGHT)
    const c = canvas.getContext('2d', { willReadFrequently: true })!
    c.drawImage(bitmap, box.x, box.y, box.w, box.h, 0, 0, width, REC_HEIGHT)
    const pixels = c.getImageData(0, 0, width, REC_HEIGHT).data
    const size = width * REC_HEIGHT
    const input = new Float32Array(3 * size)
    for (let i = 0; i < size; i++) {
      const p = i * 4
      input[i] = pixels[p] / 127.5 - 1
      input[size + i] = pixels[p + 1] / 127.5 - 1
      input[size * 2 + i] = pixels[p + 2] / 127.5 - 1
    }
    const tensor = new ort.Tensor('float32', input, [1, 3, REC_HEIGHT, width])
    try {
      const result = await session.run({ [session.inputNames[0]]: tensor })
      try {
        const output = result[session.outputNames[0]]
        return decodeCtc(output.data as Float32Array, output.dims as number[], this.keys)
      } finally { for (const value of Object.values(result)) value.dispose() }
    } finally { tensor.dispose() }
  }

  dispose() {
    void this.detector?.release()
    void this.recognizer?.release()
    this.detector = undefined
    this.recognizer = undefined
    this.keys = []
  }
}

interface Scale { srcWidth: number; srcHeight: number; dw: number; dh: number; ratioWidth: number; ratioHeight: number }

function scaleFor(width: number, height: number, target: number): Scale {
  const ratio = Math.min(1, target / Math.max(width, height))
  const dw = Math.max(32, Math.floor((width * ratio) / 32) * 32)
  const dh = Math.max(32, Math.floor((height * ratio) / 32) * 32)
  return { srcWidth: width, srcHeight: height, dw, dh, ratioWidth: dw / width, ratioHeight: dh / height }
}

async function createSession(buffer: ArrayBuffer): Promise<ort.InferenceSession> {
  const options: ort.InferenceSession.SessionOptions = {
    executionProviders: canUseWebGpu() ? ['webgpu', 'wasm'] : ['wasm'],
    graphOptimizationLevel: 'all',
    logSeverityLevel: 3,
  }
  try {
    return await ort.InferenceSession.create(buffer, options)
  } catch (error) {
    if (!canUseWebGpu()) throw error
    return ort.InferenceSession.create(buffer, { ...options, executionProviders: ['wasm'] })
  }
}

async function fetchModel(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Model ' + url + ' failed to load (' + response.status + ').')
  return response.arrayBuffer()
}

async function fetchText(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Dictionary ' + url + ' failed to load (' + response.status + ').')
  return response.text()
}

/**
 * DB output is a probability map. A flood-fill component pass over the
 * thresholded map is a compact approximation of OpenCV contours and is enough
 * for screenshots without pulling a full computer-vision bundle.
 */
function connectedTextBoxes(map: Float32Array, scale: Scale, srcW: number, srcH: number): Box[] {
  const w = scale.dw, h = scale.dh
  const mask = new Uint8Array(w * h)
  for (let i = 0; i < mask.length; i++) if (map[i] >= BOX_THRESHOLD) mask[i] = 1
  const seen = new Uint8Array(w * h)
  const boxes: Box[] = []
  const queue: number[] = []
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue
    queue.length = 0
    queue.push(start)
    seen[start] = 1
    let minX = w, minY = h, maxX = 0, maxY = 0, count = 0, score = 0
    while (queue.length) {
      const index = queue.pop()!
      const x = index % w
      const y = (index - x) / w
      count++
      score += map[index]
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      const neighbours = [index - 1, index + 1, index - w, index + w]
      for (const next of neighbours) {
        if (next < 0 || next >= mask.length || seen[next] || !mask[next]) continue
        const nx = next % w
        if (Math.abs(nx - x) > 1) continue
        seen[next] = 1
        queue.push(next)
      }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1
    if (count < 12 || bw < 3 || bh < 3) continue
    const average = score / count
    if (average < BOX_SCORE) continue
    const pad = Math.max(2, Math.min(10, Math.round(Math.min(bw, bh) * 0.18)))
    const left = Math.max(0, minX - pad)
    const top = Math.max(0, minY - pad)
    const right = Math.min(w, maxX + pad + 1)
    const bottom = Math.min(h, maxY + pad + 1)
    const x = Math.max(0, Math.floor(left / scale.ratioWidth) - 2)
    const y = Math.max(0, Math.floor(top / scale.ratioHeight) - 2)
    boxes.push({
      x,
      y,
      w: Math.min(srcW - x, Math.ceil((right - left) / scale.ratioWidth) + 4),
      h: Math.min(srcH - y, Math.ceil((bottom - top) / scale.ratioHeight) + 4),
      score: average,
    })
  }
  return boxes.sort((a, b) => (a.y - b.y) || (a.x - b.x)).slice(0, MAX_BOXES * 2)
}

function decodeCtc(data: Float32Array, dims: readonly number[], keys: string[]): string {
  if (dims.length < 3) return ''
  // This PaddleOCR export emits [time, batch=1, classes]; the standard
  // [batch=1, time, classes] layout has the same contiguous time stride.
  const time = dims[0] * dims[1]
  const classes = dims[dims.length - 1]
  if (!Number.isFinite(time) || !Number.isFinite(classes) || classes < 2) return ''
  let text = ''
  let last = 0
  for (let t = 0; t < time; t++) {
    const offset = t * classes
    let best = 0
    let bestScore = -Infinity
    for (let c = 0; c < classes; c++) {
      const value = data[offset + c]
      if (value > bestScore) { bestScore = value; best = c }
    }
    if (best !== 0 && best !== last && best - 1 < keys.length) text += keys[best - 1]
    last = best
  }
  return text
}
