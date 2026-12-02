import type { AgentPolicy } from '../core/policy'
import type { ImageRegion } from '../core/imageRegion'
import type { VisionFault } from './visionFault'

export type AdapterName = 'paddle' | 'face'
export type AdapterStatus =
  | { name: AdapterName; ok: true }
  | { name: AdapterName; ok: false; fault: VisionFault }

export interface ImageScanRequest {
  bitmap: ImageBitmap
  policy: AgentPolicy
}

export interface ImageScanResponse {
  regions: ImageRegion[]
  adapters: AdapterStatus[]
  latency: number
}

export function hasCompleteAnalysis(policy: AgentPolicy, result: ImageScanResponse): boolean {
  const passed = (name: AdapterName) => result.adapters.some(adapter => adapter.name === name && adapter.ok)
  return passed('paddle') && (!policy.blurFaces || passed('face'))
    && result.regions.every(({ x, y, w, h }) =>
      x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1.000001 && y + h <= 1.000001)
}
