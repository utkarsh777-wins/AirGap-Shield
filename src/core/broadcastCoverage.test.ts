import { expect, it } from 'vitest'
import { coveredUntil, MAX_BROADCAST_FRAME_AGE } from './broadcastCoverage'
import { studioPolicy } from './policy'
import { FrameRing } from './ringBuffer'
import type { ScanResult } from '../workers/protocol'

const policy = studioPolicy('work')
const sample = { timestamp: 100, frameId: 4, revision: 8 }
const result: ScanResult = {
  ...sample, type: 'SCAN_RESULT', latency: 1250,
  adapters: [{ name: 'paddle', ok: true }, { name: 'face', ok: false }],
  regions: [], observations: [], unreadable: [],
  diagnostics: { detectorMs: 450, recognitionMs: 800, riskMs: 0, faceMs: 0, detectedText: 0, recognizedText: 0, sensitive: 0 },
}

it('binds coverage to a single raster even after the delay elapsed', () => {
  expect(coveredUntil(sample, result, 8, policy, 1350)).toBe(sample.timestamp + MAX_BROADCAST_FRAME_AGE)
  expect(coveredUntil({ ...sample, frameId: 5 }, result, 8, policy, 1350)).toBeUndefined()
  expect(coveredUntil({ ...sample, timestamp: 200 }, result, 8, policy, 1350)).toBeUndefined()
  expect(coveredUntil(sample, result, 9, policy, 1350)).toBeUndefined()
  expect(coveredUntil(sample, result, 8, policy, 5100)).toBeUndefined()
})

it('requires every enabled vision capability and valid mask geometry', () => {
  expect(coveredUntil(sample, result, 8, { ...policy, enabled: ['face'] }, 1350)).toBeUndefined()
  expect(coveredUntil(sample, result, 8, { ...policy, enabled: ['nsfw-sensitive'] }, 1350)).toBeUndefined()
  expect(coveredUntil(sample, { ...result, adapters: [] }, 8, policy, 1350)).toBeUndefined()
  expect(coveredUntil(sample, { ...result, unreadable: [
    { id: 'bad', label: 'unreadable', x: NaN, y: 0, w: 0.2, h: 0.2 },
  ] }, 8, policy, 1350)).toBeUndefined()
})

it('can elide analyzed frames under backpressure without releasing unoffered rasters', () => {
  const ring = new FrameRing<{ frameId: number; close(): void }>(2, 1000)
  const closed: number[] = []
  const released: number[] = []
  for (const frameId of [1, 3, 6]) ring.push(frameId * 100, { frameId, close: () => closed.push(frameId) })
  while (ring.consume(2000, ({ frameId }) => released.push(frameId))) { /* Drain eligible slots. */ }
  expect(released).toEqual([3, 6])
  expect(closed).toEqual([1, 3, 6])
})
