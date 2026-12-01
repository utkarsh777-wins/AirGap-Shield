import type { Region } from '../../core/boxTracker'
import type { Policy } from '../../core/policy'
import { hasCompleteAnalysis, matchesSample, validRegion } from '../../core/broadcastCoverage'
import type { AdapterName, Request, Response } from '../../workers/protocol'

export interface ImageScanResult {
  regions: Region[]
  opaqueMasks?: Region[]
  note: string
}

/** Transfers one immutable raster and tears down the worker on completion, error or replacement. */
export function scanImageBitmap(bitmap: ImageBitmap, policy: Policy, signal: AbortSignal): Promise<ImageScanResult> {
  return new Promise(resolve => {
    let settled = false
    let transferred = false
    let worker: Worker | undefined
    let timer = 0
    const sample = { frameId: 1, revision: 0, timestamp: performance.now() }
    const finish = (result: ImageScanResult) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      worker?.terminate()
      if (!transferred) bitmap.close()
      resolve(result)
    }
    const fail = (note: string) => finish({ regions: [], note })
    const cancel = () => fail('Image scan replaced')
    if (signal.aborted) { cancel(); return }
    signal.addEventListener('abort', cancel, { once: true })
    timer = window.setTimeout(() => fail('Image analysis timed out. Export held.'), 25_000)

    const workerFailed = () => fail('Image worker unavailable. Export held.')
    try {
      const activeWorker = new Worker(new URL('../../workers/perception.worker.ts', import.meta.url), { type: 'module' })
      worker = activeWorker
      worker.onerror = worker.onmessageerror = workerFailed
      worker.onmessage = ({ data }: MessageEvent<Response>) => {
        if (settled) return
        if (data.type === 'READY') {
          if (transferred) { workerFailed(); return }
          const request: Request = { type: 'SCAN_FRAME', frame: { ...sample, bitmap } }
          try { activeWorker.postMessage(request, [bitmap]); transferred = true }
          catch { workerFailed() }
        } else if (data.type === 'SCAN_RESULT') {
          if (!transferred || !matchesSample(sample, data)) { workerFailed(); return }
          const covered = hasCompleteAnalysis(policy, data)
          finish({
            regions: data.regions.filter(validRegion),
            opaqueMasks: covered ? [...data.regions, ...data.unreadable] : undefined,
            note: covered ? 'Local image analysis complete · ' + data.latency.toFixed(0) + ' ms' : 'Image analysis degraded. Export held.',
          })
        } else {
          fail('Image analysis failed. Export held.')
        }
      }
      const adapters: AdapterName[] = policy.enabled.includes('face') ? ['paddle', 'face'] : ['paddle']
      worker.postMessage({ type: 'INIT', adapters, policy } satisfies Request)
    } catch {
      workerFailed()
    }
  })
}
