import { expect, it, vi } from 'vitest'
import type { Observation, PerceptionAdapter } from '../adapters/PerceptionAdapter'
import { defaultAgentPolicy, type AgentPolicy } from '../core/policy'
import type { AdapterName } from './protocol'
import { hasCompleteAnalysis } from './protocol'
import { createImageScanner, scanImage } from './scanner'
import { VisionError } from './visionFault'

const noFaces = { ...defaultAgentPolicy, blurFaces: false }
const text = (id: string, text: string, x: number, y: number, w = 0.1): Observation =>
  ({ type: 'text', id, text, x, y, w, h: 0.04, confidence: 0.9 })

function fixture(observations: Observation[], policy: AgentPolicy = noFaces) {
  const bitmap = { width: 1000, height: 750, close: vi.fn() }
  const paddle = {
    init: vi.fn(async (): Promise<void> => {}), scan: vi.fn(async () => observations), dispose: vi.fn(),
  }
  const loaders: Record<AdapterName, () => Promise<PerceptionAdapter>> = {
    paddle: vi.fn(async () => paddle),
    face: vi.fn(async () => { throw new Error('private model input') }),
  }
  return {
    bitmap, paddle, loaders,
    scan: () => scanImage({ bitmap: bitmap as unknown as ImageBitmap, policy }, loaders),
  }
}

it('initializes each model once and closes each bitmap before returning its scan', async () => {
  const { bitmap, paddle, loaders } = fixture([text('mail', 'person@example.test', 0.2, 0.2)])
  const face = { init: vi.fn(async () => {}), scan: vi.fn(async () => []), dispose: vi.fn() }
  const scanner = createImageScanner({ ...loaders, face: async () => face })
  const second = { ...bitmap, close: vi.fn() }
  const firstResult = await scanner.scan({ bitmap: bitmap as unknown as ImageBitmap, policy: defaultAgentPolicy })
  const secondResult = await scanner.scan({ bitmap: second as unknown as ImageBitmap, policy: defaultAgentPolicy })

  expect(firstResult.regions).toEqual(secondResult.regions)
  for (const adapter of [paddle, face]) {
    expect(adapter.init).toHaveBeenCalledOnce()
    expect(adapter.scan).toHaveBeenCalledTimes(2)
    expect(adapter.dispose).not.toHaveBeenCalled()
  }
  expect(bitmap.close).toHaveBeenCalledOnce()
  expect(second.close).toHaveBeenCalledOnce()
  scanner.dispose()
  expect(paddle.dispose).toHaveBeenCalledOnce()
  expect(face.dispose).toHaveBeenCalledOnce()
})

it('masks adjacent form values and address continuations and keeps raw OCR text in the worker', async () => {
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
  const { scan, bitmap, paddle, loaders } = fixture(input)
  const result = await scan()
  expect(result.regions).toMatchObject([
    { id: 'name-value', label: 'name' },
    { id: 'id-value', label: 'id-number' },
    { id: 'guardian-value', label: 'name' },
    { id: 'address-inline', label: 'address' },
    { id: 'address-line', label: 'address' },
    { id: 'unreadable', label: 'unreadable' },
  ])
  const [mask] = result.regions
  expect(mask.x).toBeLessThan(0.22)
  expect(mask.x + mask.w).toBeGreaterThan(0.32)
  expect(mask.y).toBeLessThan(0.1)
  expect(mask.y + mask.h).toBeGreaterThan(0.14)
  expect(bitmap.close).toHaveBeenCalledOnce()
  expect(paddle.dispose).toHaveBeenCalledOnce()
  expect(loaders.face).not.toHaveBeenCalled()
  expect(JSON.stringify(result)).not.toContain('Anika Shah')
  expect(hasCompleteAnalysis(noFaces, result)).toBe(true)
})

it('covers both fragments of an IP address split across tight screenshot boxes', async () => {
  const input = [
    text('prefix', '198.51.100.2', 0.1, 0.25, 0.18),
    text('last-digit', '7', 0.285, 0.25, 0.012),
    text('next-row', '42', 0.305, 0.30, 0.03),
  ]
  const policy: AgentPolicy = { ...noFaces, enabled: ['ipv4'] }
  expect((await fixture(input, policy).scan()).regions).toMatchObject([
    { id: 'prefix', label: 'ipv4' }, { id: 'last-digit', label: 'ipv4' },
  ])
  expect((await fixture(input, { ...policy, allowlist: ['198.51.100.2'] }).scan()).regions).toEqual([])
  expect((await fixture(input, { ...policy, allowlist: ['198.51.100.27'] }).scan()).regions).toEqual([])
})

it('applies an anchored allowlist rule to a standalone form value', async () => {
  const input = [text('label', 'Student Name:', 0.1, 0.1), text('value', 'Robin Vale', 0.22, 0.1)]
  const policy: AgentPolicy = { ...noFaces, allowlistRegex: ['^Robin Vale$'] }
  expect((await fixture(input, policy).scan()).regions).toEqual([])
})

it('enforces policy category switches and custom text rules on OCR', async () => {
  const input = [
    text('otp', 'OTP: 048216', 0.1, 0.1),
    text('name', 'RelayPilot', 0.1, 0.3),
  ]
  const policy: AgentPolicy = { ...noFaces, enabled: ['otp'], blocklist: ['relaypilot'] }
  expect((await fixture(input, policy).scan()).regions).toMatchObject([
    { label: 'otp' }, { label: 'custom' },
  ])
  expect((await fixture(input, { ...policy, enabled: [], allowlist: ['RelayPilot'] }).scan()).regions).toEqual([])
})

it('holds export when face startup fails independently of OCR and reports a fixed fault', async () => {
  const input = [text('mail', 'person@example.test', 0.2, 0.2)]
  const { scan, bitmap } = fixture(input, defaultAgentPolicy)
  const result = await scan()
  expect(result).toMatchObject({
    regions: [{ label: 'email' }],
    adapters: [{ name: 'paddle', ok: true }, { name: 'face', ok: false, fault: 'adapter-import' }],
  })
  expect(hasCompleteAnalysis(noFaces, result)).toBe(true)
  expect(hasCompleteAnalysis(defaultAgentPolicy, result)).toBe(false)
  expect(bitmap.close).toHaveBeenCalledOnce()
  expect(JSON.stringify(result)).not.toMatch(/person@example\.test|private model input/)
})

it('holds export after OCR inference failure and closes the raster', async () => {
  const { scan, paddle, bitmap } = fixture([])
  paddle.scan.mockRejectedValueOnce(new VisionError('ocr-detect', new Error('private model input')))
  const result = await scan()
  expect(result).toMatchObject({ regions: [], adapters: [{ name: 'paddle', ok: false, fault: 'ocr-detect' }] })
  expect(hasCompleteAnalysis(noFaces, result)).toBe(false)
  expect(paddle.dispose).toHaveBeenCalledOnce()
  expect(bitmap.close).toHaveBeenCalledOnce()
  expect(JSON.stringify(result)).not.toContain('private model input')
})

it('holds export when mask geometry is invalid', () => {
  expect(hasCompleteAnalysis(noFaces, {
    adapters: [{ name: 'paddle', ok: true }], latency: 1,
    regions: [{ id: 'bad', label: 'email', x: 0.99, y: 0, w: 0.1, h: 0.1 }],
  })).toBe(false)
})
