import * as ort from 'onnxruntime-web/webgpu'
import type { Observation, PerceptionAdapter } from './PerceptionAdapter'
import { mapTileBox, mergeTileBoxes, ocrTiles, type OcrBox as Box, type Tile } from './ocrTiles'
import { faultFrom, VisionError } from '../workers/visionFault'

const DET_URL = '/models/paddle/det.onnx'
const REC_URL = '/models/paddle/rec.onnx'
const KEYS_URL = '/models/paddle/keys.txt'
const DET_SIZE = 1280
const TILE_DET_SIZE = 928
const REC_HEIGHT = 48
const BOX_THRESHOLD = 0.2
const BOX_SCORE = 0.45
const SMALL_DICTIONARY_HEADER = '# PP-OCRv6_small_rec'
const REC_BUCKETS = [160, 320, 640, 960, 1280, 1600, 1920, 2560, 3200]

async function canUseWebGpu() {
  if (typeof navigator === 'undefined') return false
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  try { return !!(await gpu?.requestAdapter()) }
  catch { return false }
}

/**
 * Local PaddleOCR DB detection and CTC recognition inside the perception worker.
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
    // Single-threaded WASM also works without cross-origin isolation.
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(8, navigator.hardwareConcurrency || 1) : 1
    ort.env.logLevel = 'error'

    const [detBuffer, recBuffer, keysText, gpu] = await Promise.all([
      fetchModel(DET_URL), fetchModel(REC_URL), fetchText(KEYS_URL), forceWasm ? false : canUseWebGpu(),
    ]).catch(error => { throw new VisionError('ocr-fetch', error) })
    this.keys = keysText.replace(/\r\n/g, '\n').split('\n')
    if (this.keys.at(-1) === '') this.keys.pop()
    if (this.keys.shift() !== SMALL_DICTIONARY_HEADER || this.keys.length !== 18709) {
      throw new VisionError('ocr-fetch', new Error('Invalid PP-OCRv6 dictionary.'))
    }

    const detector = await createSession(detBuffer, gpu)
    this.detector = detector.session
    if (detector.backend !== 'wasm') this.detectorModel = detBuffer
    // Use WASM for the variable-width CTC recognition batches.
    const recognizer = await createSession(recBuffer, false)
    this.recognizer = recognizer.session
    this.backend = detector.backend === recognizer.backend ? detector.backend
      : 'DB ' + detector.backend + ' / CTC ' + recognizer.backend
  }

  async scan(bitmap: ImageBitmap): Promise<Observation[]> {
    if (!this.detector || !this.recognizer) throw new Error('PaddleOCR models are not initialized.')

    try {
      const tiles = ocrTiles(bitmap.width, bitmap.height)
      const boxes = tiles ? await this.detectTiles(bitmap, tiles)
        : await this.detectWithFallback(bitmap)
      if (!boxes.length) return []

      const texts = await this.recognize(bitmap, boxes)
        .catch(error => { throw new VisionError(faultFrom(error, 'ocr-preprocess'), error) })
      return boxes.map((box, index) => ({
        id: 'ocr-' + index,
        text: texts[index] ?? '',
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
      }))
    } finally {
      // The worker keeps its model sessions between scans. Clear per-image scratch data.
      if (this.detectorCanvas) this.detectorCanvas.width = this.detectorCanvas.width
      if (this.recognitionCanvas) this.recognitionCanvas.width = this.recognitionCanvas.width
      this.detectionInput?.fill(0)
      this.recognitionInput?.fill(0)
    }
  }

  private async detectTiles(bitmap: ImageBitmap, tiles: Tile[]) {
    const detections = []
    for (const tile of tiles) {
      const boxes = await this.detectWithFallback(bitmap, tile)
      for (const box of boxes) detections.push(mapTileBox(box, tile))
    }
    return mergeTileBoxes(detections)
  }

  private async detectWithFallback(bitmap: ImageBitmap, tile?: Tile) {
    const target = tile ? TILE_DET_SIZE : DET_SIZE
    const scale = scaleFor(tile?.w ?? bitmap.width, tile?.h ?? bitmap.height, target)
    let detection
    try {
      detection = await this.detect(bitmap, scale, tile)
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
      await failed?.release().catch(() => {})
      this.backend = 'wasm'
      this.detector = (await createSession(model, false)).session
      detection = await this.detect(bitmap, scale, tile)
        .catch(failure => { throw new VisionError(faultFrom(failure, 'ocr-preprocess'), failure) })
    }
    return detection
  }

  private async detect(bitmap: ImageBitmap, scale: Scale, tile?: Tile) {
    const session = this.detector!
    const canvas = this.detectorCanvas ??= new OffscreenCanvas(scale.dw, scale.dh)
    if (canvas.width !== scale.dw) canvas.width = scale.dw
    if (canvas.height !== scale.dh) canvas.height = scale.dh
    const c = canvas.getContext('2d', { willReadFrequently: true })!
    if (tile) c.drawImage(bitmap, tile.x, tile.y, tile.w, tile.h, 0, 0, scale.dw, scale.dh)
    else c.drawImage(bitmap, 0, 0, scale.dw, scale.dh)
    const pixels = c.getImageData(0, 0, scale.dw, scale.dh).data
    const size = scale.dw * scale.dh
    if (this.detectionInput?.length !== 3 * size) this.detectionInput = new Float32Array(3 * size)
    const input = this.detectionInput
    for (let i = 0; i < size; i++) {
      const p = i * 4
      // ImageNet normalization used by the DB detector.
      input[i] = (pixels[p + 2] / 255 - 0.485) / 0.229
      input[size + i] = (pixels[p + 1] / 255 - 0.456) / 0.224
      input[size * 2 + i] = (pixels[p] / 255 - 0.406) / 0.225
    }
    const tensor = new ort.Tensor('float32', input, [1, 3, scale.dh, scale.dw])
    try {
      const result = await session.run({ [session.inputNames[0]]: tensor })
        .catch(error => { throw new VisionError('ocr-detect', error) })
      try {
        const map = result[session.outputNames[0]].data as Float32Array
        return connectedTextBoxes(map, scale, tile?.w ?? bitmap.width, tile?.h ?? bitmap.height)
      }
      finally { for (const value of Object.values(result)) value.dispose() }
    } finally { tensor.dispose() }
  }

  private async recognize(bitmap: ImageBitmap, boxes: Box[]): Promise<string[]> {
    const buckets = new Map<number, { box: Box; index: number; width: number }[]>()
    for (const [index, box] of boxes.entries()) {
      const width = Math.max(8, Math.ceil(box.crop.width * REC_HEIGHT / box.crop.height))
      const bucket = REC_BUCKETS.find(limit => width <= limit) ?? Math.ceil(width / 64) * 64
      const crops = buckets.get(bucket) ?? []
      crops.push({ box, index, width })
      buckets.set(bucket, crops)
    }

    const texts: string[] = []
    for (const [bucket, crops] of buckets) {
      // The CTC output has 18,710 logits per step. Bound the batch by its total width.
      const batchSize = Math.max(1, Math.min(8, Math.floor(1280 / bucket)))
      for (let start = 0; start < crops.length; start += batchSize) {
        const batch = crops.slice(start, start + batchSize)
        const plane = bucket * REC_HEIGHT
        const size = 3 * plane * batch.length
        if (!this.recognitionInput || this.recognitionInput.length < size) this.recognitionInput = new Float32Array(size)
        const input = this.recognitionInput.subarray(0, size)
        input.fill(0) // PaddleOCR pads the normalized crop with zeros.
        for (const [index, { box, width }] of batch.entries()) {
          const canvas = this.recognitionCanvas ??= new OffscreenCanvas(bucket, REC_HEIGHT)
          if (canvas.width < width) canvas.width = bucket
          const c = canvas.getContext('2d', { willReadFrequently: true })!
          c.resetTransform()
          c.clearRect(0, 0, width, REC_HEIGHT)
          const { crop } = box
          c.setTransform(width / crop.width, 0, 0, REC_HEIGHT / crop.height, width / 2, REC_HEIGHT / 2)
          c.rotate(-crop.angle)
          c.translate(-crop.centerX, -crop.centerY)
          c.drawImage(bitmap, box.x, box.y, box.w, box.h, box.x, box.y, box.w, box.h)
          const pixels = c.getImageData(0, 0, width, REC_HEIGHT).data
          const offset = index * 3 * plane
          for (let y = 0; y < REC_HEIGHT; y++) {
            for (let x = 0; x < width; x++) {
              const pixel = (y * width + x) * 4
              const i = offset + y * bucket + x
              if (pixels[pixel + 3] === 0) continue
              input[i] = pixels[pixel + 2] / 127.5 - 1
              input[i + plane] = pixels[pixel + 1] / 127.5 - 1
              input[i + 2 * plane] = pixels[pixel] / 127.5 - 1
            }
          }
        }

        const session = this.recognizer!
        const tensor = new ort.Tensor('float32', input, [batch.length, 3, REC_HEIGHT, bucket])
        try {
          const result = await session.run({ [session.inputNames[0]]: tensor })
            .catch(error => { throw new VisionError('ocr-recognize', error) })
          try {
            const output = result[session.outputNames[0]]
            const [count, time, classes] = output.dims
            if (count !== batch.length || classes !== this.keys.length + 1) {
              throw new VisionError('ocr-recognize', new Error('Unexpected PP-OCRv6 CTC output shape.'))
            }
            const data = output.data as Float32Array
            for (const [index, crop] of batch.entries()) {
              const begin = index * time * classes
              const steps = Math.ceil(time * crop.width / bucket)
              texts[crop.index] = decodeCtc(data.subarray(begin, begin + steps * classes), steps, classes, this.keys)
            }
          } finally { for (const value of Object.values(result)) value.dispose() }
        } finally { tensor.dispose() }
      }
    }
    return texts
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
function connectedTextBoxes(map: Float32Array, scale: Scale, srcW: number, srcH: number): Box[] {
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
    const longestTilt = 0.68
    const elongated = Math.hypot(varianceX - varianceY, 2 * covariance) > (varianceX + varianceY) * 0.6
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

function decodeCtc(data: Float32Array, time: number, classes: number, keys: string[]): string {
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
