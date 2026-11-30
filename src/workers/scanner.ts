import type { PerceptionAdapter } from '../adapters/PerceptionAdapter'
import { MockPerceptionAdapter } from '../adapters/MockPerceptionAdapter'
import { OnnxPaddleAdapter } from '../adapters/OnnxPaddleAdapter'
import { MediaPipeFaceAdapter } from '../adapters/MediaPipeFaceAdapter'
import { detect } from '../core/riskEngine'
import { presets, type Policy } from '../core/policy'
import type { Region } from '../core/boxTracker'
import type { Request, Response } from './protocol'

const adapters = { mock: MockPerceptionAdapter, paddle: OnnxPaddleAdapter, face: MediaPipeFaceAdapter }

export class Scanner {
  private adapter?: PerceptionAdapter
  private policy: Policy = presets.gaming

  async handle(request: Request): Promise<Response | undefined> {
    try {
      if (request.type === 'INIT') {
        this.adapter?.dispose()
        this.adapter = undefined
        const next = new adapters[request.adapter]()
        try { await next.init() } catch (error) { next.dispose(); throw error }
        this.adapter = next
        this.policy = request.policy
        return { type: 'READY' }
      }
      if (request.type === 'UPDATE_POLICY') {
        this.policy = request.policy
        return
      }
      if (!this.adapter) throw new Error('Initialize the perception adapter before scanning.')
      const start = performance.now()
      const regions: Region[] = []
      for (const { text, type, confidence = 1, id, x, y, w, h } of await this.adapter.scan(request.frame)) {
        if (confidence < (this.policy.confidenceThreshold ?? 0)) continue
        const label = type === 'text' ? detect(text, this.policy)[0]?.kind :
          this.policy.enabled.includes(type) ? type : undefined
        if (label) regions.push({ id, x, y, w, h, label })
      }
      return { type: 'SCAN_RESULT', timestamp: request.frame.timestamp, regions, latency: performance.now() - start }
    } catch (error) {
      return { type: 'ERROR', message: error instanceof Error ? error.message : 'Perception failed.' }
    } finally {
      if (request.type === 'SCAN_FRAME') request.frame.bitmap?.close()
    }
  }
}
