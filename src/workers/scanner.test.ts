import { expect, it, vi } from 'vitest'
import { Scanner } from './scanner'
import { presets, type Preset } from '../core/policy'
import { MockPerceptionAdapter } from '../adapters/MockPerceptionAdapter'
import { MediaPipeFaceAdapter } from '../adapters/MediaPipeFaceAdapter'
import { OnnxPaddleAdapter } from '../adapters/OnnxPaddleAdapter'
import type { Observation } from '../adapters/PerceptionAdapter'
import { hasCompleteAnalysis } from '../core/broadcastCoverage'
import { VisionError } from './visionFault'

it('masks nearby form values at their own geometry and keeps OCR text in the worker', async () => {
  const text = (id: string, text: string, x: number, y: number, w = 0.1): Observation =>
    ({ type: 'text', id, text, x, y, w, h: 0.04, confidence: 0.9 })
  const input = [
    text('name-label', 'Student Name:', 0.1, 0.1),
    text('name-value', 'Anika Shah', 0.22, 0.1),
    text('id-label', 'Registration Number', 0.1, 0.3),
    text('id-value', 'R-42', 0.1, 0.36),
    text('address-label', 'Address:', 0.1, 0.5),
    text('empty-field', 'Phone:', 0.1, 0.56),
    text('guardian-label', 'Guardian Name:', 0.1, 0.66),
    text('guardian-value', 'Rowan Brook', 0.27, 0.66),
    text('address-inline', 'Address: 84 Paper Lane', 0.1, 0.75, 0.38),
    text('address-line', 'North Ward 123456', 0.1, 0.80, 0.28),
    text('unreadable', '', 0.8, 0.8),
    text('unrelated', 'North Campus', 0.65, 0.5),
  ]
  const scan = vi.spyOn(MockPerceptionAdapter.prototype, 'scan').mockResolvedValue(input)
  try {
    const scanner = new Scanner()
    await scanner.handle({ type: 'INIT', adapter: 'mock', policy: presets.work })
    const result = await scanner.handle({ type: 'SCAN_FRAME', frame: { timestamp: 1 } })
    expect(result).toMatchObject({ type: 'SCAN_RESULT', regions: [
      { id: 'name-value', label: 'name' },
      { id: 'id-value', label: 'id-number' },
      { id: 'guardian-value', label: 'name' },
      { id: 'address-inline', label: 'address' },
      { id: 'address-line', label: 'address' },
    ] })
    if (result?.type === 'SCAN_RESULT') {
      expect(result.observations).toHaveLength(input.length)
      expect(result.observations).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'name-value', stage: 'classified' }),
        expect.objectContaining({ id: 'unreadable', stage: 'unreadable' }),
        expect.objectContaining({ id: 'unrelated', stage: 'recognized' }),
      ]))
      expect(result.diagnostics).toMatchObject({ detectedText: input.length, recognizedText: input.length - 1, sensitive: 5 })
      expect(result.unreadable).toMatchObject([{ id: 'unreadable', label: 'unreadable' }])
      const [mask] = result.regions
      expect(mask.x).toBeLessThan(0.22)
      expect(mask.x + mask.w).toBeGreaterThan(0.32)
      expect(mask.y).toBeLessThan(0.1)
      expect(mask.y + mask.h).toBeGreaterThan(0.14)
    }
    expect(JSON.stringify(result)).not.toContain('Anika Shah')
    await scanner.handle({ type: 'UPDATE_POLICY', policy: { ...presets.work, whitelist: ['Anika Shah'] } })
    expect(await scanner.handle({ type: 'SCAN_FRAME', frame: { timestamp: 2 } }))
      .toMatchObject({ regions: [{ id: 'id-value' }, { id: 'guardian-value' }, { id: 'address-inline' }, { id: 'address-line' }] })
  } finally {
    scan.mockRestore()
  }
})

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

it('covers both fragments of a screen credential with one character beyond the detector split', async () => {
  const text = (id: string, text: string, x: number, y: number, w: number): Observation =>
    ({ type: 'text', id, text, x, y, w, h: 0.03, confidence: 0.9 })
  const scan = vi.spyOn(MockPerceptionAdapter.prototype, 'scan').mockResolvedValue([
    text('prefix', '198.51.100.2', 0.10, 0.25, 0.18), text('last-digit', '7', 0.285, 0.25, 0.012),
    text('next-row', '42', 0.305, 0.30, 0.03),
  ])
  try {
    const worker = new Scanner()
    await worker.handle({ type: 'INIT', adapter: 'mock', policy: { enabled: ['ipv4'] } })
    const frame = { timestamp: 2, source: 'screen' as const }
    expect(await worker.handle({ type: 'SCAN_FRAME', frame })).toMatchObject({ regions: [
      { id: 'prefix', label: 'ipv4' }, { id: 'last-digit', label: 'ipv4' },
    ] })
    await worker.handle({ type: 'UPDATE_POLICY', policy: { enabled: ['ipv4'], whitelist: ['198.51.100.2'] } })
    expect(await worker.handle({ type: 'SCAN_FRAME', frame })).toMatchObject({ regions: [] })
  } finally { scan.mockRestore() }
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

it('keeps OCR independent of face startup failure and reports only safe failure codes', async () => {
  const ocrInit = vi.spyOn(OnnxPaddleAdapter.prototype, 'init').mockResolvedValue(undefined)
  const ocr = vi.spyOn(OnnxPaddleAdapter.prototype, 'scan').mockResolvedValue([
    { type: 'text', id: 'mail', text: 'person@example.test', x: 0.2, y: 0.2, w: 0.4, h: 0.1 },
  ])
  const face = vi.spyOn(MediaPipeFaceAdapter.prototype, 'init').mockRejectedValue(new Error('private model input'))
  try {
    const scanner = new Scanner()
    const policy = { enabled: ['email'] } as const
    const ready = await scanner.handle({ type: 'INIT', adapters: ['paddle', 'face'], policy, forceWasm: true })
    expect(ready).toMatchObject({ type: 'READY', adapters: [
      { name: 'paddle', ok: true }, { name: 'face', ok: false, fault: 'adapter-init' },
    ] })
    expect(ocrInit).toHaveBeenCalledWith({ forceWasm: true })
    const frame = { timestamp: 1, frameId: 1, revision: 1 }
    const first = await scanner.handle({ type: 'SCAN_FRAME', frame })
    expect(first).toMatchObject({ type: 'SCAN_RESULT', ...frame, regions: [{ label: 'email' }] })
    if (first?.type !== 'SCAN_RESULT') throw new Error('Missing first scan')
    expect(hasCompleteAnalysis(policy, first)).toBe(true)
    expect(hasCompleteAnalysis({ enabled: ['email', 'face'] }, first)).toBe(false)

    ocr.mockRejectedValueOnce(new VisionError('ocr-detect', new Error('private model input')))
    const failed = await scanner.handle({ type: 'SCAN_FRAME', frame: { ...frame, frameId: 2 } })
    expect(failed).toMatchObject({ type: 'SCAN_RESULT', regions: [], adapters: expect.arrayContaining([
      expect.objectContaining({ name: 'paddle', ok: false, fault: 'ocr-detect' }),
    ]) })
    if (failed?.type !== 'SCAN_RESULT') throw new Error('Missing failure result')
    expect(hasCompleteAnalysis(policy, failed)).toBe(false)
    expect(JSON.stringify([ready, first, failed])).not.toMatch(/person@example\.test|private model input/)
  } finally {
    ocrInit.mockRestore()
    ocr.mockRestore()
    face.mockRestore()
  }
})
