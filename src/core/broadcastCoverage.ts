import type { Region } from './boxTracker'
import type { Policy } from './policy'
import type { AdapterStatus, ScanResult } from '../workers/protocol'

export const MAX_BROADCAST_FRAME_AGE = 5000

export interface FrameCoverage {
  timestamp: number
  frameId: number
  revision: number
}

export function matchesSample(sample: FrameCoverage, result: ScanResult): boolean {
  return result.timestamp === sample.timestamp && result.frameId === sample.frameId && result.revision === sample.revision
}

export function hasRequiredVision(policy: Policy, adapters: readonly AdapterStatus[]): boolean {
  const passed = (name: string) => adapters.some(adapter => adapter.name === name && adapter.ok)
  return !policy.enabled.includes('nsfw-sensitive') && passed('paddle')
    && (!policy.enabled.includes('face') || passed('face'))
}

export function validRegion({ x, y, w, h }: Region): boolean {
  return x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1.000001 && y + h <= 1.000001
}

export function hasCompleteAnalysis(policy: Policy, result: ScanResult): boolean {
  return hasRequiredVision(policy, result.adapters) && result.regions.every(validRegion) && result.unreadable.every(validRegion)
}

// Coverage applies to the source raster at this one capture timestamp.
// Its expiry only bounds how long that raster can be shown or held.
export function coveredUntil(sample: FrameCoverage, result: ScanResult, revision: number, policy: Policy, now: number): number | undefined {
  const expires = sample.timestamp + MAX_BROADCAST_FRAME_AGE
  if (sample.revision !== revision || !matchesSample(sample, result) || now < sample.timestamp || now >= expires
    || !hasCompleteAnalysis(policy, result)) return
  return expires
}
