import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision'
import type { Observation, PerceptionAdapter, ScanFrame } from './PerceptionAdapter'

const WASM_ROOT = '/models/mediapipe'
const MODEL = '/models/mediapipe/blaze_face_short_range.tflite'

/** BlazeFace short-range via MediaPipe Tasks, running on-device. */
export class MediaPipeFaceAdapter implements PerceptionAdapter {
  private detector?: FaceDetector

  async init(): Promise<void> {
    const vision = await FilesetResolver.forVisionTasks(WASM_ROOT)
    this.detector = await FaceDetector.createFromOptions(vision, {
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
      observations.push({
        id: 'face-' + index,
        text: '',
        type: 'face',
        confidence: detection.categories[0]?.score ?? 1,
        x: Math.max(0, box.originX / width),
        y: Math.max(0, box.originY / height),
        w: Math.min(1, box.width / width),
        h: Math.min(1, box.height / height),
      })
    }
    return observations
  }

  dispose() {
    this.detector?.close()
    this.detector = undefined
  }
}
