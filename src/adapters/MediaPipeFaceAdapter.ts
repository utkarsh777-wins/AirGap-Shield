import type { Observation, PerceptionAdapter, ScanFrame } from './PerceptionAdapter'

export class MediaPipeFaceAdapter implements PerceptionAdapter {
  async init(): Promise<void> {
    // TODO: Load @mediapipe/tasks-vision and initialize FaceDetector with
    // a local FilesetResolver, bundled model and VIDEO running mode.
    throw new Error('MediaPipe face detection has not been integrated.')
  }
  async scan(_frame: ScanFrame): Promise<Observation[]> {
    // TODO: Run detectForVideo(bitmap, timestamp) and normalize each face box.
    throw new Error('MediaPipe scanning is unavailable.')
  }
  dispose() { /* TODO: Close FaceDetector on worker shutdown. */ }
}
