import { expect, it, vi } from 'vitest'
import vectors from '../../spec/risk-test-vectors.json'
import { scanImage } from '../workers/scanner'
import { hasCompleteAnalysis } from '../workers/protocol'
import { defaultAgentPolicy, parseAgentPolicy } from './policy'
import { detect } from './riskEngine'
import { sanitizeTextPayload } from './sanitizer'
import { auditLog } from './audit'
import { Detokenizer, type ApprovalDecision } from './detokenizer'
import { GhostVault } from './ghostVault'

it('pins the version and default settings of the shared corpus', () => {
  expect(vectors.version).toBe(1)
  expect(vectors.defaultPolicy).toEqual(defaultAgentPolicy)
  expect(new Set(vectors.cases.map(vector => vector.id)).size).toBe(vectors.cases.length)
  expect(new Set(vectors.ghost.cases.map(vector => vector.id)).size).toBe(vectors.ghost.cases.length)
})

it.each(vectors.ghost.cases)('matches the shared ghost handle vector $id', vector => {
  const vault = new GhostVault()
  const detokenizer = new Detokenizer(vault)
  const context = { vault, sourceOrigin: vector.sourceOrigin }
  const policy = parseAgentPolicy(JSON.stringify(vectors.defaultPolicy))
  const capture = sanitizeTextPayload(vector.text, policy, new Date(), context)
  expect(capture.detections).toHaveLength(1)
  const [{ token: handle, category }] = capture.detections
  expect(category).toBe(vector.category)
  expect(handle).toMatch(new RegExp(vector.handlePattern))
  expect(sanitizeTextPayload(vector.text, policy, new Date(), context).sanitizedText).toBe(capture.sanitizedText)

  const forgedHandle = handle.slice(0, -1) + (handle.endsWith('0') ? '1' : '0')
  const expand = (text: string) => text.replaceAll('{handle}', handle).replaceAll('{forgedHandle}', forgedHandle)
  for (const action of vector.actions) {
    const result = detokenizer.evaluateAction({ payload: expand(action.payload), targetOrigin: action.targetOrigin, actionKind: 'fill' })
    expect(result.status).toBe(action.status)
    if (result.status === 'pending_approval') {
      expect(result.request.handles).toEqual([{ handle, category }])
      expect(result).not.toHaveProperty('payload')
      const resolved = detokenizer.resolveApproval(result.request.id, action.decision as ApprovalDecision)
      expect(resolved).toMatchObject({ status: action.resolvedStatus, payload: expand(action.result) })
    } else {
      expect(result).toHaveProperty('payload', expand(action.result))
    }
    expect(JSON.stringify(auditLog(result.auditEntries))).not.toContain(handle)
  }
  if (vector.echo) expect(detokenizer.scrubResponse(vector.echo.text)).toBe(expand(vector.echo.scrubbed))
})

it.each(vectors.cases)('matches the shared risk and sanitizer vector $id', async vector => {
  const policy = parseAgentPolicy(JSON.stringify({ ...vectors.defaultPolicy, ...vector.policyOverrides }))
  const findings = detect(vector.text, policy)
  expect(findings.map(({ kind, value }) => ({ category: kind, value }))).toEqual(vector.findings)
  for (const { start, end, value } of findings) expect(vector.text.slice(start, end)).toBe(value)

  const sanitized = sanitizeTextPayload(vector.text, { ...policy, redactionMode: 'strip' })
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
