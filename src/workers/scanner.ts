import type { Observation, PerceptionAdapter } from '../adapters/PerceptionAdapter'
import { detect, formFieldKind, looksLikeAddressLine, startsWithFormField } from '../core/riskEngine'
import { presets, type Policy } from '../core/policy'
import type { Region } from '../core/boxTracker'
import type { AdapterName, AdapterStatus, Request, Response, ScanDiagnostics, VisionRegion } from './protocol'
import { faultFrom } from './visionFault'

type AdapterClass = new () => PerceptionAdapter
// Heavy vision libraries are loaded only when an adapter is requested. This
// keeps the mock path instant and lets a missing model fail in isolation.
const loaders: Record<AdapterName, () => Promise<AdapterClass>> = {
  mock: async () => {
    if (!import.meta.env.VITEST) throw new Error('Test adapter unavailable.')
    return (await import('../adapters/MockPerceptionAdapter')).MockPerceptionAdapter
  },
  paddle: async () => (await import('../adapters/OnnxPaddleAdapter')).OnnxPaddleAdapter,
  face: async () => (await import('../adapters/MediaPipeFaceAdapter')).MediaPipeFaceAdapter,
}

function alignTextRows(boxes: Observation[], aspect: number): Observation[] {
  const angles = boxes.flatMap(({ line }) => line ? [line.angle] : []).sort((a, b) => a - b)
  const angle = angles[Math.floor(angles.length / 2)]
  if (angles.length < 3 || Math.abs(angle) < 0.035) return boxes
  const cos = Math.cos(angle), sin = Math.sin(angle)
  return boxes.map(box => {
    if (!box.line) return box
    const { centerX, centerY, w, h } = box.line
    return { ...box, x: centerX * cos + centerY * sin / aspect - w / 2,
      y: centerY * cos - centerX * sin * aspect - h / 2, w, h }
  })
}

function adjacentFieldValue(label: Observation, boxes: Observation[]): Observation | undefined {
  let right: Observation | undefined, below: Observation | undefined
  let rightGap = Infinity, belowGap = Infinity
  for (const box of boxes) {
    if (box === label || !box.text.trim() || startsWithFormField(box.text)) continue
    const dx = box.x - label.x - label.w
    const dy = box.y - label.y - label.h
    const rowOffset = Math.abs(box.y + box.h / 2 - label.y - label.h / 2)
    if (box.x > label.x && dx >= -label.w * 0.2 && dx <= Math.max(0.075, label.w * 1.6)
      && rowOffset <= Math.max(label.h, box.h) * 0.5 && dx < rightGap) {
      right = box
      rightGap = dx
    }
    const leftOffset = Math.abs(box.x - label.x)
    if (box.y > label.y && dy >= -label.h * 0.2 && dy <= label.h * 1.5
      && leftOffset <= Math.max(0.025, label.w * 0.35) && dy < belowGap) {
      below = box
      belowGap = dy
    }
  }
  return right ?? below
}

function includeAddressLines(anchor: Observation, boxes: Observation[], fields: Map<string, string>, policy: Policy) {
  let previous = anchor
  for (let line = 0; line < 3; line++) {
    const candidates = boxes.filter(box => box.y > previous.y + previous.h * 0.5
      && box.y - previous.y - previous.h <= previous.h * 1.5
      && Math.abs(box.x - anchor.x) <= Math.max(0.025, anchor.h)
    ).sort((a, b) => a.y - b.y)
    const next = candidates[0]
    if (!next || startsWithFormField(next.text) || !looksLikeAddressLine(next.text)
      || fields.has(next.id) || !detect('Address: ' + next.text.trim(), policy).some(f => f.kind === 'address')) break
    fields.set(next.id, 'address')
    previous = next
  }
}

const splitTokens = new Set(['ipv4', 'ipv6', 'email', 'api-key', 'jwt', 'discord-token', 'env'])

function includeSplitTokens(boxes: Observation[], fields: Map<string, string>, policy: Policy, aspect: number) {
  // DBNet can split tokens at dots, hyphens and equal signs. Only consult a
  // tight, same-baseline run, and require the normal risk rule to accept it.
  const ordered = boxes.filter(box => box.text.trim()).sort((a, b) => a.x - b.x)
  for (const [start, first] of ordered.entries()) {
    let joined = first.text.trim(), last = first
    const parts = [{ box: first, begin: 0, end: joined.length }]
    for (let index = start + 1; index < ordered.length && parts.length < 4; index++) {
      const next = ordered[index]
      const h = Math.min(last.h, next.h)
      const gap = next.x - last.x - last.w
      if (gap > last.h / aspect * 0.8) break
      if (!h || Math.abs(next.y + next.h / 2 - last.y - last.h / 2) > h * 0.28
        || gap < -h / aspect * 0.7 || gap > h / aspect * 0.8) continue
      const begin = joined.length
      joined += next.text.trim()
      parts.push({ box: next, begin, end: joined.length })
      last = next
      for (const finding of detect(joined, policy)) {
        if (!splitTokens.has(finding.kind) || finding.end <= begin || (finding.start >= begin && finding.kind !== 'env')) continue
        for (const part of parts) {
          if (finding.start < part.end && finding.end > part.begin && !fields.has(part.box.id)) fields.set(part.box.id, finding.kind)
        }
      }
    }
  }
}

export class Scanner {
  private adapters: { name: AdapterName; adapter: PerceptionAdapter }[] = []
  private statuses: AdapterStatus[] = []
  private policy: Policy = presets.work

  async handle(request: Request): Promise<Response | undefined> {
    try {
      if (request.type === 'INIT') {
        this.dispose()
        const names = request.adapters ?? (request.adapter ? [request.adapter] : ['paddle', 'face'])
        this.statuses = await Promise.all([...new Set(names)].map(async name => {
          let adapter: PerceptionAdapter | undefined
          try {
            const Adapter = await loaders[name]()
            adapter = new Adapter()
            await adapter.init({ forceWasm: request.forceWasm })
            this.adapters.push({ name, adapter })
            return { name, ok: true, backend: adapter.backend }
          } catch (error) {
            try { adapter?.dispose() } catch { /* Preserve the original adapter failure. */ }
            return {
              name, ok: false,
              fault: faultFrom(error, adapter ? 'adapter-init' : 'adapter-import'),
            }
          }
        }))
        this.policy = request.policy
        return {
          type: 'READY',
          adapters: this.statuses,
          aiActive: this.statuses.some(status => status.ok && status.name !== 'mock'),
        }
      }
      if (request.type === 'UPDATE_POLICY') {
        this.policy = request.policy
        return
      }
      const start = performance.now()
      const regions: Region[] = []
      const observations: VisionRegion[] = []
      const unreadable: Region[] = []
      const adapters = this.statuses.filter(status => !status.ok)
      const diagnostics: ScanDiagnostics = {
        detectorMs: 0, recognitionMs: 0, faceMs: 0, riskMs: 0, detectedText: 0, recognizedText: 0, sensitive: 0,
      }
      const active = this.adapters.filter(({ name }) =>
        name !== 'face' || request.frame.includeFaceObservations || this.policy.enabled.includes('face'))
      const results = await Promise.allSettled(active.map(async ({ name, adapter }) => {
        const adapterStart = performance.now()
        try { return await adapter.scan(request.frame, name === 'paddle' ? diagnostics : undefined) }
        finally { if (name === 'face') diagnostics.faceMs = performance.now() - adapterStart }
      }))
      const riskStart = performance.now()
      for (const [index, result] of results.entries()) {
        const { name, adapter } = active[index]
        adapters.push({ name, ok: result.status === 'fulfilled', backend: adapter.backend,
          fault: result.status === 'rejected' ? faultFrom(result.reason, 'adapter-scan') : undefined })
        if (result.status === 'rejected') {
          continue
        }
        const threshold = this.policy.confidenceThreshold ?? 0
        const eligible = result.value.filter(box => (box.confidence ?? 1) >= threshold)
        const bitmap = request.frame.bitmap
        const aspect = bitmap ? bitmap.width / bitmap.height : 16 / 9
        const textBoxes = alignTextRows(eligible.filter(box => box.type === 'text'), aspect)
        const inline = new Map(textBoxes.map(box => [box.id, detect(box.text, this.policy)]))
        const fields = new Map<string, string>()
        for (const box of textBoxes) {
          const kind = formFieldKind(box.text)
          if (!kind || !this.policy.enabled.includes(kind)) continue
          const value = adjacentFieldValue(box, textBoxes)
          if (!value || fields.has(value.id)) continue
          const prefix = box.text.trim().replace(/[：:=. –-]+$/, '') + ': '
          const finding = detect(prefix + value.text.trim(), this.policy).find(f => f.start >= prefix.length)
          if (finding) fields.set(value.id, finding.kind)
        }
        if (this.policy.enabled.includes('address')) {
          for (const box of textBoxes) {
            if (fields.get(box.id) === 'address' || inline.get(box.id)?.some(f => f.kind === 'address')) {
              includeAddressLines(box, textBoxes, fields, this.policy)
            }
          }
        }
        if (request.frame.source === 'screen') includeSplitTokens(textBoxes, fields, this.policy, aspect)
        for (const { text, type, confidence = 1, id, x, y, w, h } of result.value) {
          if (type === 'text') {
            diagnostics.detectedText++
            if (text.trim()) diagnostics.recognizedText++
          }
          const unclassified = type === 'text' ? !text.trim() || confidence < threshold
            : this.policy.enabled.includes(type) && confidence < threshold
          const label = unclassified ? 'unreadable' : confidence < threshold ? undefined
            : type === 'text' ? fields.get(id) ?? inline.get(id)?.[0]?.kind
              : this.policy.enabled.includes(type) ? type : undefined
          observations.push({ id, x, y, w, h, label: type, confidence, source: type === 'text' ? 'OCR' : 'Vision',
            stage: unclassified ? 'unreadable' : label ? 'classified' : type === 'text' ? 'recognized' : undefined })
          if (!label) continue
          // DBNet boxes can clip ascenders/descenders. Protect the surrounding
          // pixels as well, while the overlay still exposes the raw geometry.
          const padY = h * (type === 'text' ? 0.28 : 0.05)
          const aspectScale = bitmap ? bitmap.height / bitmap.width : 9 / 16
          const padX = type === 'text' ? Math.max(3 / (bitmap?.width ?? 960), h * 0.48 * aspectScale) : padY * aspectScale
          const left = Math.max(0, x - padX), top = Math.max(0, y - padY)
          const masks = unclassified ? unreadable : regions
          masks.push({ id, x: left, y: top, w: Math.min(1, x + w + padX) - left,
            h: Math.min(1, y + h + padY) - top, label, confidence, source: type === 'text' ? 'OCR' : 'Vision' })
        }
      }
      const { timestamp, frameId, revision } = request.frame
      diagnostics.riskMs = performance.now() - riskStart
      diagnostics.sensitive = regions.length
      return { type: 'SCAN_RESULT', timestamp, frameId, revision, regions, observations, unreadable, adapters, diagnostics, latency: performance.now() - start }
    } catch {
      return { type: 'ERROR', fault: request.type === 'INIT' ? 'worker-start' : 'scan-result' }
    } finally {
      if (request.type === 'SCAN_FRAME') request.frame.bitmap?.close()
    }
  }

  private dispose() {
    for (const { adapter } of this.adapters) adapter.dispose()
    this.adapters = []
    this.statuses = []
  }
}
