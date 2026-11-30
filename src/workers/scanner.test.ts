import { expect, it, vi } from 'vitest'
import { Scanner } from './scanner'
import { presets, type Preset } from '../core/policy'
import { MockPerceptionAdapter } from '../adapters/MockPerceptionAdapter'

it.each(Object.keys(presets) as Preset[])('detects mock %s fields through the worker protocol', async preset => {
  const worker = new Scanner()
  expect(await worker.handle({ type: 'INIT', adapter: 'mock', policy: presets[preset] })).toMatchObject({ type: 'READY', aiActive: false })
  const result = await worker.handle({ type: 'SCAN_FRAME', frame: { timestamp: 42, demo: { preset, popup: false } } })
  expect(result?.type).toBe('SCAN_RESULT')
  if (result?.type === 'SCAN_RESULT') {
    expect(result.regions).toHaveLength(3)
    expect(result.regions[0]).not.toHaveProperty('text')
    expect(result.timestamp).toBe(42)
  }
})
it('detects sudden OTP and applies the next policy change', async () => {
  const scanner = new Scanner()
  const frame = { timestamp: 200, demo: { preset: 'gaming' as const, popup: true } }
  await scanner.handle({ type: 'INIT', adapter: 'mock', policy: presets.gaming })
  expect(await scanner.handle({ type: 'SCAN_FRAME', frame })).toMatchObject({ regions: expect.arrayContaining([expect.objectContaining({ label: 'otp' })]) })
  await scanner.handle({ type: 'UPDATE_POLICY', policy: { enabled: ['otp'], whitelist: ['048216'] } })
  expect(await scanner.handle({ type: 'SCAN_FRAME', frame })).toMatchObject({ regions: [] })
})
it('applies custom blacklist and whitelist rules in the worker', async () => {
  const scanner = new Scanner()
  const frame = { timestamp: 300, demo: { preset: 'gaming' as const, popup: false } }
  await scanner.handle({ type: 'INIT', adapter: 'mock', policy: { enabled: [], blacklist: ['RelayPilot'] } })
  const custom = await scanner.handle({ type: 'SCAN_FRAME', frame })
  expect(custom).toMatchObject({ regions: [expect.objectContaining({ label: 'custom' })] })
  if (custom?.type === 'SCAN_RESULT') expect(custom.regions).toHaveLength(1)
  await scanner.handle({ type: 'UPDATE_POLICY', policy: { enabled: ['ipv4'], whitelist: ['192.0.2.42'] } })
  expect(await scanner.handle({ type: 'SCAN_FRAME', frame: { ...frame, timestamp: 301 } })).toMatchObject({ regions: [] })
})
it('never fabricates OCR results on a live input', async () => {
  expect(await new MockPerceptionAdapter().scan({ timestamp: 0 })).toEqual([])
})
it.each(['paddle', 'face'] as const)('falls back cleanly when %s models are unavailable', async adapter => {
  const scanner = new Scanner()
  expect(await scanner.handle({ type: 'INIT', adapter, policy: presets.gaming })).toMatchObject({
    type: 'READY', aiActive: false, adapters: [expect.objectContaining({ name: adapter, ok: false })],
  })
  const bitmap = { close: vi.fn() }
  expect(await scanner.handle({ type: 'SCAN_FRAME', frame: { timestamp: 1, bitmap: bitmap as unknown as ImageBitmap } }))
    .toMatchObject({ type: 'SCAN_RESULT', regions: [] })
  expect(bitmap.close).toHaveBeenCalledOnce()
})
