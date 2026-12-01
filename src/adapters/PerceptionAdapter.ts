import type { Preset } from '../core/policy'
import type { Rect } from '../core/boxTracker'

export interface DemoState { preset: Preset; popup: boolean }
export interface ScanFrame {
  timestamp: number
  source?: 'webcam' | 'screen'
  frameId?: number
  revision?: number
  demo?: DemoState
  bitmap?: ImageBitmap
  includeFaceObservations?: boolean
}
export interface Observation extends Rect {
  id: string
  text: string
  type: 'text' | 'face' | 'nsfw-sensitive'
  confidence?: number
  line?: { centerX: number; centerY: number; w: number; h: number; angle: number }
}
export interface OcrTimings {
  detectorMs: number
  recognitionMs: number
}
export interface PerceptionAdapter {
  readonly backend?: string
  init(options?: { forceWasm?: boolean }): Promise<void>
  scan(frame: ScanFrame, timings?: OcrTimings): Promise<Observation[]>
  dispose(): void
}
