import type { PerceptionAdapter } from '../adapters/PerceptionAdapter'
import { detect } from '../core/riskEngine'
import { presets, type Policy } from '../core/policy'
import type { Region } from '../core/boxTracker'
import type { AdapterName, AdapterStatus, Request, Response } from './protocol'

type AdapterClass = new () => PerceptionAdapter
// Heavy vision libraries are loaded only when an adapter is requested. This
// keeps the mock path instant and lets a missing model fail in isolation.
const loaders: Record<AdapterName, () => Promise<AdapterClass>> = {
  mock: async () => (await import('../adapters/MockPerceptionAdapter')).MockPerceptionAdapter,
  paddle: async () => (await import('../adapters/OnnxPaddleAdapter')).OnnxPaddleAdapter,
  face: async () => (await import('../adapters/MediaPipeFaceAdapter')).MediaPipeFaceAdapter,
}

export class Scanner {
  private adapters: { name: AdapterName; adapter: PerceptionAdapter }[] = []
  private statuses: AdapterStatus[] = []
  private policy: Policy = presets.gaming

  async handle(request: Request): Promise<Response | undefined> {
    try {
      if (request.type === 'INIT') {
        this.dispose()
        const names = request.adapters ?? (request.adapter ? [request.adapter] : ['mock'])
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
        // A failed model must never stop manual zones or the studio loop. Keep a
        // harmless null/mock adapter so scans still resolve with an empty result.
        if (!this.adapters.length) {
          const Mock = await loaders.mock()
          this.adapters.push({ name: 'mock', adapter: new Mock() })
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
      const active = this.adapters.filter(({ name }) => name !== 'face' || this.policy.enabled.includes('face'))
      const results = await Promise.allSettled(active.map(({ adapter }) => adapter.scan(request.frame)))
      for (const result of results) {
        if (result.status === 'rejected') {
          console.error('Perception adapter scan failed', result.reason)
          continue
        }
        for (const { text, type, confidence = 1, id, x, y, w, h } of result.value) {
          if (confidence < (this.policy.confidenceThreshold ?? 0)) continue
          const label = type === 'text' ? detect(text, this.policy)[0]?.kind :
            this.policy.enabled.includes(type) ? type : undefined
          if (label) regions.push({ id, x, y, w, h, label })
        }
      }
      return { type: 'SCAN_RESULT', timestamp: request.frame.timestamp, regions, latency: performance.now() - start }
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
