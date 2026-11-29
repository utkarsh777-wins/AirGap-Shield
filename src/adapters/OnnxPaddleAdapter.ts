import type { Observation, PerceptionAdapter, ScanFrame } from './PerceptionAdapter'

export class OnnxPaddleAdapter implements PerceptionAdapter {
  async init(): Promise<void> {
    // TODO: Import onnxruntime-web here and create detection and recognition
    // InferenceSessions from reviewed local PaddleOCR weights. Bundle WASM locally.
    throw new Error('PaddleOCR weights have not been integrated.')
  }
  async scan(_frame: ScanFrame): Promise<Observation[]> {
    // TODO: Normalize bitmap pixels, run detection, crop/recognize each polygon,
    // and map it to stable IDs, text and normalized source-frame rectangles.
    throw new Error('PaddleOCR scanning is unavailable.')
  }
  dispose() { /* TODO: Release both inference sessions and scratch tensors. */ }
}
