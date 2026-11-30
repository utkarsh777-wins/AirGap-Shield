import type { Preset } from '../core/policy'
import type { Rect } from '../core/boxTracker'

export interface DemoState { preset: Preset; popup: boolean }
export interface ScanFrame { timestamp: number; demo?: DemoState; bitmap?: ImageBitmap; includeFaceObservations?: boolean }
export interface Observation extends Rect {
  id: string
  text: string
  type: 'text' | 'face' | 'nsfw-sensitive'
  confidence?: number
}
export interface PerceptionAdapter {
  init(): Promise<void>
  scan(frame: ScanFrame): Promise<Observation[]>
  dispose(): void
}
