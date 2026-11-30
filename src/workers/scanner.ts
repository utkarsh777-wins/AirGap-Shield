import type { Observation, PerceptionAdapter } from '../adapters/PerceptionAdapter'
import { detect, isFieldLabel } from '../core/riskEngine'
import { presets, type Policy } from '../core/policy'
import type { Region } from '../core/boxTracker'
import type { AdapterName, AdapterStatus, Request, Response } from './protocol'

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

function adjacentFieldValue(label: Observation, boxes: Observation[]): Observation | undefined {
  let right: Observation | undefined, below: Observation | undefined
  let rightGap = Infinity, belowGap = Infinity
  for (const box of boxes) {
    if (box === label || !box.text.trim()) continue
    const dx = box.x - label.x - label.w
    const dy = box.y - label.y - label.h
    const rowOffset = Math.abs(box.y + box.h / 2 - label.y - label.h / 2)
    if (box.x > label.x && dx >= -label.w * 0.2 && dx <= Math.max(0.045, label.w)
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

export class Scanner {
  private adapters: { name: AdapterName; adapter: PerceptionAdapter }[] = []
  private statuses: AdapterStatus[] = []
  private policy: Policy = presets.work

  async handle(request: Request): Promise<Response | undefined> {
    try {
      if (request.type === 'INIT') {
        this.dispose()
        const names = request.adapters ?? (request.adapter ? [request.adapter] : ['paddle', 'face'])
        for (const name of [...new Set(names)]) {
          let adapter: PerceptionAdapter | undefined
          try {
            const Adapter = await loaders[name]()
            adapter = new Adapter()
            await adapter.init()
            this.adapters.push({ name, adapter })
            this.statuses.push({ name, ok: true })
          } catch (error) {
            adapter?.dispose()
            this.statuses.push({
              name, ok: false,
              error: error instanceof Error ? error.message : 'Adapter initialization failed.',
            })
          }
        }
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
      const observations: Region[] = []
      const active = this.adapters.filter(({ name }) =>
        name !== 'face' || request.frame.includeFaceObservations || this.policy.enabled.includes('face'))
      const results = await Promise.allSettled(active.map(({ adapter }) => adapter.scan(request.frame)))
      for (const result of results) {
        if (result.status === 'rejected') {
          console.error('Perception adapter scan failed', result.reason)
          continue
        }
        const threshold = this.policy.confidenceThreshold ?? 0
        const eligible = result.value.filter(box => (box.confidence ?? 1) >= threshold)
        const textBoxes = eligible.filter(box => box.type === 'text')
        const fields = new Map<string, string>()
        for (const box of textBoxes) {
          if (!isFieldLabel(box.text)) continue
          const value = adjacentFieldValue(box, textBoxes)
          if (!value || isFieldLabel(value.text)) continue
          const prefix = box.text.trim().replace(/[：:=. –-]+$/, '') + ': '
          const finding = detect(prefix + value.text.trim(), this.policy).find(f => f.start >= prefix.length)
          if (finding) fields.set(value.id, finding.kind)
        }
        for (const { type, confidence = 1, id, x, y, w, h } of result.value) {
          observations.push({ id, x, y, w, h, label: type, confidence, source: type === 'text' ? 'OCR' : 'Vision' })
        }
        for (const { text, type, confidence = 1, id, x, y, w, h } of eligible) {
          const label = type === 'text' ? fields.get(id) ?? detect(text, this.policy)[0]?.kind
            : this.policy.enabled.includes(type) ? type : undefined
          if (!label) continue
          // DBNet boxes can clip ascenders/descenders. Protect the surrounding
          // pixels as well, while the overlay still exposes the raw geometry.
          const padY = h * (type === 'text' ? 0.28 : 0.05)
          const bitmap = request.frame.bitmap
          const padX = padY * (bitmap ? bitmap.height / bitmap.width : 9 / 16)
          const left = Math.max(0, x - padX), top = Math.max(0, y - padY)
          regions.push({ id, x: left, y: top, w: Math.min(1, x + w + padX) - left,
            h: Math.min(1, y + h + padY) - top, label, confidence, source: type === 'text' ? 'OCR' : 'Vision' })
        }
      }
      return { type: 'SCAN_RESULT', timestamp: request.frame.timestamp, regions, observations, latency: performance.now() - start }
    } catch (error) {
      return { type: 'ERROR', message: error instanceof Error ? error.message : 'Perception failed.' }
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
