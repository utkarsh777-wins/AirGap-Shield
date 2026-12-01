import { FaceDetector } from '@mediapipe/tasks-vision'
import type { Observation, PerceptionAdapter, ScanFrame } from './PerceptionAdapter'

const WASM_ROOT = '/models/mediapipe'
const MODEL = '/models/mediapipe/blaze_face_short_range.tflite'

/** BlazeFace short-range via MediaPipe Tasks, running on-device. */
export class MediaPipeFaceAdapter implements PerceptionAdapter {
  readonly backend = 'wasm CPU'
  private detector?: FaceDetector

  async init(): Promise<void> {
    // The vendored SIMD runtime is an ES module. Load it directly from its
    // public URL and skip Tasks Vision's classic-script loader. Its fallback
    // dynamic import can be rewritten by Vite into a public-asset module import.
    const loaderUrl = new URL(WASM_ROOT + '/vision_wasm_internal.js', self.location.origin).href
    const loader = await import(/* @vite-ignore */ loaderUrl)
    if (typeof loader.default !== 'function') throw new Error('Local MediaPipe module factory is unavailable.')
    const runtime = self as typeof self & { ModuleFactory: unknown; Module: object }
    runtime.ModuleFactory = loader.default
    runtime.Module = {
      printErr: (message: string) => {
        if (message.startsWith('INFO:')) console.info(message)
        else console.error(message)
      },
    }
    this.detector = await FaceDetector.createFromOptions({
      wasmLoaderPath: '',
      wasmBinaryPath: WASM_ROOT + '/vision_wasm_internal.wasm',
    }, {
      baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' },
      runningMode: 'IMAGE',
      minDetectionConfidence: 0.5,
    })
  }

  async scan(frame: ScanFrame): Promise<Observation[]> {
    if (!this.detector) throw new Error('MediaPipe FaceDetector is not initialized.')
    const bitmap = frame.bitmap
    if (!bitmap) return []
    const result = this.detector.detect(bitmap)
    const width = Math.max(1, bitmap.width)
    const height = Math.max(1, bitmap.height)
    const observations: Observation[] = []
    for (const [index, detection] of result.detections.entries()) {
      const box = detection.boundingBox
      if (!box) continue
      const x = Math.max(0, box.originX / width)
      const y = Math.max(0, box.originY / height)
      const w = Math.min(1, (box.originX + box.width) / width) - x
      const h = Math.min(1, (box.originY + box.height) / height) - y
      if (w <= 0 || h <= 0) continue
      observations.push({
        id: 'face-' + index,
        text: '',
        type: 'face',
        confidence: detection.categories[0]?.score ?? 1,
        x, y, w, h,
      })
    }
    return observations
  }

  dispose() {
    this.detector?.close()
    this.detector = undefined
  }
}
