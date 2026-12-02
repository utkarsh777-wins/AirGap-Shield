import type { Rect } from '../core/imageRegion'

export interface Observation extends Rect {
  id: string
  text: string
  type: 'text' | 'face'
  confidence?: number
  line?: { centerX: number; centerY: number; w: number; h: number; angle: number }
}

export interface PerceptionAdapter {
  readonly backend?: string
  init(): Promise<void>
  scan(bitmap: ImageBitmap): Promise<Observation[]>
  dispose(): void
}
