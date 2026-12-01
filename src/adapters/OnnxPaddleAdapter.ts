import * as ort from 'onnxruntime-web/webgpu'
import type { Observation, OcrTimings, PerceptionAdapter, ScanFrame } from './PerceptionAdapter'
import { faultFrom, VisionError } from '../workers/visionFault'

const DET_URL = '/models/paddle/det.onnx'
const REC_URL = '/models/paddle/rec.onnx'
const KEYS_URL = '/models/paddle/keys.txt'
const DET_SIZE = 960
const SCREEN_DET_SIZE = 1280
const REC_HEIGHT = 32
const MAX_REC_WIDTH = 960
const BOX_THRESHOLD = 0.28
const BOX_SCORE = 0.45
const MAX_BOXES = 48

interface Box {
  x: number; y: number; w: number; h: number; score: number
  crop: { centerX: number; centerY: number; width: number; height: number; angle: number }
}

function darkScreen(pixels: Uint8ClampedArray, width: number, height: number) {
  let dark = 0, count = 0
  for (let y = Math.floor(height * 0.21); y < height * 0.79; y += 3) {
    for (let x = Math.floor(width * 0.18); x < width * 0.82; x += 3) {
      const i = (y * width + x) * 4
      if (pixels[i] * 54 + pixels[i + 1] * 183 + pixels[i + 2] * 19 < 110 * 256) dark++
      count++
    }
  }
  return dark > count * 0.75
}

function invertRgb(pixels: Uint8ClampedArray) {
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 255 - pixels[i]
    pixels[i + 1] = 255 - pixels[i + 1]
    pixels[i + 2] = 255 - pixels[i + 2]
  }
}

async function canUseWebGpu() {
  if (typeof navigator === 'undefined') return false
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  try { return !!(await gpu?.requestAdapter()) }
  catch { return false }
}

/**
 * Mobile PaddleOCR DB detector + CRNN recognizer running entirely in the
 * perception worker. DBNet prefers WebGPU while the small, variable-width
 * recurrent recognition runs use the local WASM runtime.
 */
export class OnnxPaddleAdapter implements PerceptionAdapter {
  private detector?: ort.InferenceSession
  private recognizer?: ort.InferenceSession
  private keys: string[] = []
  private detectorCanvas?: OffscreenCanvas
  private recognitionCanvas?: OffscreenCanvas
  private recognitionInput?: Float32Array
  private detectionInput?: Float32Array
  private detectorModel?: ArrayBuffer
  backend?: string

  async init({ forceWasm = false } = {}): Promise<void> {
    // The WebGPU bundle already contains the Emscripten module factory.
    // Supplying only the binary keeps ORT from dynamically importing a
    // public .mjs file through Vite's development import transformation.
    ort.env.wasm.wasmPaths = {
      wasm: new URL('/ort/ort-wasm-simd-threaded.asyncify.wasm', self.location.origin).href,
    }
    // Keep the worker free of SharedArrayBuffer/COOP requirements. Local WASM
    // still runs at interactive speed for one throttled OCR scan.
    ort.env.wasm.numThreads = 1
    ort.env.logLevel = 'error'

    const [detBuffer, recBuffer, keysText, gpu] = await Promise.all([
      fetchModel(DET_URL), fetchModel(REC_URL), fetchText(KEYS_URL), forceWasm ? false : canUseWebGpu(),
    ]).catch(error => { throw new VisionError('ocr-fetch', error) })
    this.keys = keysText.replace(/\r\n/g, '\n').split('\n')
    if (this.keys[this.keys.length - 1] === '') this.keys.pop()

    const detector = await createSession(detBuffer, gpu)
    this.detector = detector.session
    if (detector.backend !== 'wasm') this.detectorModel = detBuffer
    // In the browser profiles, WebGPU accelerated DBNet while the recurrent
    // recognizer paid more in per-crop dispatch overhead than it saved.
    const recognizer = await createSession(recBuffer, false)
    this.recognizer = recognizer.session
    this.backend = detector.backend === recognizer.backend ? detector.backend
      : 'DBNet ' + detector.backend + ' / CRNN ' + recognizer.backend
  }

  async scan(frame: ScanFrame, timings?: OcrTimings): Promise<Observation[]> {
    if (!this.detector || !this.recognizer) throw new Error('PaddleOCR models are not initialized.')
    const bitmap = frame.bitmap
    if (!bitmap) return []

    const started = performance.now()
    const scale = scaleFor(bitmap.width, bitmap.height, frame.source === 'screen' ? SCREEN_DET_SIZE : DET_SIZE)
    let detection
    try {
      detection = await this.detect(bitmap, scale, frame.source)
    } catch (error) {
      if (!this.detectorModel || faultFrom(error, 'ocr-preprocess') !== 'ocr-detect') {
        throw new VisionError(faultFrom(error, 'ocr-preprocess'), error)
      }
      // One recovery attempt per worker. Keep scanning the same immutable
      // bitmap and only return a result if the local WASM session succeeds.
      const model = this.detectorModel
      this.detectorModel = undefined
      const failed = this.detector
      this.detector = undefined
      await failed.release().catch(() => {})
      this.backend = 'wasm'
      this.detector = (await createSession(model, false)).session
      detection = await this.detect(bitmap, scale, frame.source)
        .catch(failure => { throw new VisionError(faultFrom(failure, 'ocr-preprocess'), failure) })
    }
    const { boxes, inverted } = detection
    const detectionDone = performance.now()
    if (timings) timings.detectorMs = detectionDone - started
    if (!boxes.length) return []

    const observations: Observation[] = []
    for (const [index, box] of boxes.entries()) {
      // Keep the detector geometry even when the recognition budget runs out.
      const text = index < MAX_BOXES ? await this.recognize(bitmap, box, inverted)
        .catch(error => { throw new VisionError(faultFrom(error, 'ocr-preprocess'), error) }) : ''
      observations.push({
        id: 'ocr-' + index,
        text,
        type: 'text',
        confidence: box.score,
        x: box.x / bitmap.width,
        y: box.y / bitmap.height,
        w: box.w / bitmap.width,
        h: box.h / bitmap.height,
        line: {
          centerX: box.crop.centerX / bitmap.width, centerY: box.crop.centerY / bitmap.height,
          w: box.crop.width / bitmap.width, h: box.crop.height / bitmap.height, angle: box.crop.angle,
        },
      })
    }
    if (timings) timings.recognitionMs = performance.now() - detectionDone
    return observations
  }

  private async detect(bitmap: ImageBitmap, scale: Scale, source: ScanFrame['source']) {
    const session = this.detector!
    const canvas = this.detectorCanvas ??= new OffscreenCanvas(scale.dw, scale.dh)
    if (canvas.width !== scale.dw) canvas.width = scale.dw
    if (canvas.height !== scale.dh) canvas.height = scale.dh
    const c = canvas.getContext('2d', { willReadFrequently: true })!
    c.drawImage(bitmap, 0, 0, scale.dw, scale.dh)
    const pixels = c.getImageData(0, 0, scale.dw, scale.dh).data
    const inverted = source === 'screen' && darkScreen(pixels, scale.dw, scale.dh)
    if (inverted) invertRgb(pixels)
    const size = scale.dw * scale.dh
    if (this.detectionInput?.length !== 3 * size) this.detectionInput = new Float32Array(3 * size)
    const input = this.detectionInput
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
        .catch(error => { throw new VisionError('ocr-detect', error) })
      try {
        const map = result[session.outputNames[0]].data as Float32Array
        return { boxes: connectedTextBoxes(map, scale, bitmap.width, bitmap.height, source), inverted }
      }
      finally { for (const value of Object.values(result)) value.dispose() }
    } finally { tensor.dispose() }
  }

  private async recognize(bitmap: ImageBitmap, box: Box, inverted: boolean): Promise<string> {
    const session = this.recognizer!
    const { crop } = box
    const width = Math.max(8, Math.min(MAX_REC_WIDTH, Math.round(crop.width * REC_HEIGHT / crop.height)))
    const canvas = this.recognitionCanvas ??= new OffscreenCanvas(MAX_REC_WIDTH, REC_HEIGHT)
    const c = canvas.getContext('2d', { willReadFrequently: true })!
    c.resetTransform()
    c.fillStyle = inverted ? '#000' : '#fff'
    c.fillRect(0, 0, width, REC_HEIGHT)
    c.setTransform(width / crop.width, 0, 0, REC_HEIGHT / crop.height, width / 2, REC_HEIGHT / 2)
    c.rotate(-crop.angle)
    c.translate(-crop.centerX, -crop.centerY)
    c.drawImage(bitmap, box.x, box.y, box.w, box.h, box.x, box.y, box.w, box.h)
    const pixels = c.getImageData(0, 0, width, REC_HEIGHT).data
    if (inverted) invertRgb(pixels)
    const size = width * REC_HEIGHT
    const buffer = this.recognitionInput ??= new Float32Array(3 * MAX_REC_WIDTH * REC_HEIGHT)
    const input = buffer.subarray(0, 3 * size)
    let darkest = 255, brightest = 0
    for (let p = 0; p < pixels.length; p += 4) {
      const luminance = (pixels[p] + pixels[p + 1] + pixels[p + 2]) / 3
      darkest = Math.min(darkest, luminance)
      brightest = Math.max(brightest, luminance)
    }
    const range = brightest - darkest
    const stretch = range >= 8 && range <= 72
    const offset = stretch ? darkest : 0
    const divisor = stretch ? range / 2 : 127.5
    for (let i = 0; i < size; i++) {
      const p = i * 4
      input[i] = Math.max(-1, Math.min(1, (pixels[p] - offset) / divisor - 1))
      input[size + i] = Math.max(-1, Math.min(1, (pixels[p + 1] - offset) / divisor - 1))
      input[size * 2 + i] = Math.max(-1, Math.min(1, (pixels[p + 2] - offset) / divisor - 1))
    }
    const tensor = new ort.Tensor('float32', input, [1, 3, REC_HEIGHT, width])
    try {
      const result = await session.run({ [session.inputNames[0]]: tensor })
        .catch(error => { throw new VisionError('ocr-recognize', error) })
      try {
        const output = result[session.outputNames[0]]
        return decodeCtc(output.data as Float32Array, output.dims as number[], this.keys)
      } finally { for (const value of Object.values(result)) value.dispose() }
    } finally { tensor.dispose() }
  }

  dispose() {
    void this.detector?.release().catch(() => {})
    void this.recognizer?.release().catch(() => {})
    this.detector = undefined
    this.recognizer = undefined
    this.keys = []
    this.detectorCanvas = this.recognitionCanvas = undefined
    this.detectionInput = this.recognitionInput = undefined
    this.detectorModel = undefined
  }
}

interface Scale { dw: number; dh: number; ratioWidth: number; ratioHeight: number }

function scaleFor(width: number, height: number, target: number): Scale {
  const ratio = Math.min(1, target / Math.max(width, height))
  const dw = Math.max(32, Math.floor((width * ratio) / 32) * 32)
  const dh = Math.max(32, Math.floor((height * ratio) / 32) * 32)
  return { dw, dh, ratioWidth: dw / width, ratioHeight: dh / height }
}

async function createSession(buffer: ArrayBuffer, gpu: boolean) {
  const options: ort.InferenceSession.SessionOptions = {
    executionProviders: gpu ? ['webgpu', 'wasm'] : ['wasm'],
    graphOptimizationLevel: 'all',
    logSeverityLevel: 3,
  }
  try {
    return { session: await ort.InferenceSession.create(buffer, options), backend: gpu ? 'webgpu + wasm' : 'wasm' }
  } catch (error) {
    if (!gpu) throw new VisionError('ocr-runtime', error)
    return createSession(buffer, false)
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
function connectedTextBoxes(map: Float32Array, scale: Scale, srcW: number, srcH: number, source: ScanFrame['source']): Box[] {
  const w = scale.dw, h = scale.dh
  const mask = new Uint8Array(w * h)
  for (let i = 0; i < mask.length; i++) if (map[i] >= BOX_THRESHOLD) mask[i] = 1
  const seen = new Uint8Array(w * h)
  const boxes: Box[] = []
  const points: number[] = []
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue
    points.length = 0
    points.push(start)
    seen[start] = 1
    let minX = w, minY = h, maxX = 0, maxY = 0, score = 0
    let sumX = 0, sumY = 0, squaredX = 0, squaredY = 0, cross = 0
    for (let cursor = 0; cursor < points.length; cursor++) {
      const index = points[cursor]
      const x = index % w
      const y = (index - x) / w
      score += map[index]
      sumX += x; sumY += y
      squaredX += x * x; squaredY += y * y; cross += x * y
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
        points.push(next)
      }
    }
    const count = points.length
    const bw = maxX - minX + 1, bh = maxY - minY + 1
    if (count < 12 || bw < 3 || bh < 3) continue
    const average = score / count
    if (average < BOX_SCORE) continue
    const meanX = sumX / count, meanY = sumY / count
    const varianceX = (squaredX / count - meanX * meanX) / scale.ratioWidth ** 2
    const varianceY = (squaredY / count - meanY * meanY) / scale.ratioHeight ** 2
    const covariance = (cross / count - meanX * meanY) / (scale.ratioWidth * scale.ratioHeight)
    const slope = Math.atan2(2 * covariance, varianceX - varianceY) / 2
    const longestTilt = source === 'webcam' ? 0.68 : 0.5
    const elongated = source === 'webcam' && Math.hypot(varianceX - varianceY, 2 * covariance) > (varianceX + varianceY) * 0.6
    const angle = (bw > bh * 1.5 || elongated && bw >= bh) && Math.abs(slope) >= 0.035 && Math.abs(slope) < longestTilt ? slope : 0
    const cos = Math.cos(angle), sin = Math.sin(angle)
    let left = minX / scale.ratioWidth, right = maxX / scale.ratioWidth
    let top = minY / scale.ratioHeight, bottom = maxY / scale.ratioHeight
    if (angle) {
      left = top = Infinity
      right = bottom = -Infinity
      for (const index of points) {
        const x = (index % w) / scale.ratioWidth, y = Math.floor(index / w) / scale.ratioHeight
        const horizontal = x * cos + y * sin, vertical = y * cos - x * sin
        left = Math.min(left, horizontal); right = Math.max(right, horizontal)
        top = Math.min(top, vertical); bottom = Math.max(bottom, vertical)
      }
    }
    const lineHeight = bottom - top
    // A tight crop preserves effective resolution for small glyphs. Larger
    // components need more margin to recover strokes outside the DBNet core.
    if (lineHeight < 9 && !angle) {
      const pad = 2
      const startX = Math.max(0, minX - pad), startY = Math.max(0, minY - pad)
      const endX = Math.min(w, maxX + pad + 1), endY = Math.min(h, maxY + pad + 1)
      const x = Math.max(0, Math.floor(startX / scale.ratioWidth) - 2)
      const y = Math.max(0, Math.floor(startY / scale.ratioHeight) - 2)
      const boxWidth = Math.min(srcW - x, Math.ceil((endX - startX) / scale.ratioWidth) + 4)
      const boxHeight = Math.min(srcH - y, Math.ceil((endY - startY) / scale.ratioHeight) + 4)
      boxes.push({ x, y, w: boxWidth, h: boxHeight, score: average,
        crop: { centerX: x + boxWidth / 2, centerY: y + boxHeight / 2, width: boxWidth, height: boxHeight, angle: 0 },
      })
      continue
    }
    const padding = Math.max(5, lineHeight * 0.55 + 2)
    const midX = (left + right) / 2, midY = (top + bottom) / 2
    const crop = {
      centerX: midX * cos - midY * sin, centerY: midX * sin + midY * cos,
      width: right - left + 2 * padding + 1, height: bottom - top + 2 * padding + 1, angle,
    }
    const halfW = (crop.width * cos + crop.height * Math.abs(sin)) / 2
    const halfH = (crop.height * cos + crop.width * Math.abs(sin)) / 2
    const x = Math.max(0, Math.floor(crop.centerX - halfW))
    const y = Math.max(0, Math.floor(crop.centerY - halfH))
    boxes.push({
      x,
      y,
      w: Math.min(srcW, Math.ceil(crop.centerX + halfW)) - x,
      h: Math.min(srcH, Math.ceil(crop.centerY + halfH)) - y,
      score: average, crop,
    })
  }
  return boxes.sort((a, b) => (a.y - b.y) || (a.x - b.x))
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
