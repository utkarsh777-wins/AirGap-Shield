import type { RedactionCategory } from './audit'

export interface Rect { x: number; y: number; w: number; h: number }
export interface ImageRegion extends Rect {
  id: string
  label: RedactionCategory
}
