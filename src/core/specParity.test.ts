import { expect, it, vi } from 'vitest'
import vectors from '../../spec/risk-test-vectors.json'
import { scanImage } from '../workers/scanner'
import { hasCompleteAnalysis } from '../workers/protocol'
import { defaultAgentPolicy, parseAgentPolicy } from './policy'
import { detect } from './riskEngine'
import { sanitizeTextPayload } from './sanitizer'

it('pins the version and default settings of the shared corpus', () => {
  expect(vectors.version).toBe(1)
  expect(vectors.defaultPolicy).toEqual(defaultAgentPolicy)
  expect(new Set(vectors.cases.map(vector => vector.id)).size).toBe(vectors.cases.length)
})

it.each(vectors.cases)('matches the shared risk and sanitizer vector $id', async vector => {
  const policy = parseAgentPolicy(JSON.stringify({ ...vectors.defaultPolicy, ...vector.policyOverrides }))
  const findings = detect(vector.text, policy)
  expect(findings.map(({ kind, value }) => ({ category: kind, value }))).toEqual(vector.findings)
  for (const { start, end, value } of findings) expect(vector.text.slice(start, end)).toBe(value)

  const sanitized = sanitizeTextPayload(vector.text, policy)
  expect(sanitized.sanitizedText).toBe(vector.sanitizedText)
  expect(sanitized.detections.map(({ category }) => category)).toEqual(vector.findings.map(({ category }) => category))
  expect(sanitized.auditEntries.map(({ category }) => category)).toEqual(vector.findings.map(({ category }) => category))
  for (const { value } of vector.findings) expect(JSON.stringify(sanitized.auditEntries)).not.toContain(value)

  if (!vector.ocr) return
  const { width, height, boxes } = vector.ocr
  const bitmap = { width, height, close: vi.fn() } as unknown as ImageBitmap
  const observations = boxes.map(({ category: _, ...box }, index) => ({ ...box, id: 'box-' + index, type: 'text' as const }))
  const result = await scanImage({ bitmap, policy: { ...policy, blurFaces: false } }, {
    paddle: async () => ({ init: async () => {}, scan: async () => observations, dispose: () => {} }),
    face: async () => { throw new Error('Face detection disabled in the layout fixtures') },
  })
  expect(hasCompleteAnalysis({ ...policy, blurFaces: false }, result)).toBe(true)
  expect(result.regions.map(({ id, label }) => ({ id, label }))).toEqual(
    boxes.flatMap(({ category }, index) => category ? [{ id: 'box-' + index, label: category }] : []),
  )
  expect(bitmap.close).toHaveBeenCalledOnce()
})
