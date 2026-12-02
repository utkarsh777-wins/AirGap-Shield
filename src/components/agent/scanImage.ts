import type { ImageRegion } from '../../core/imageRegion'
import type { AgentPolicy } from '../../core/policy'
import { hasCompleteAnalysis, type ImageScanRequest, type ImageScanResponse } from '../../workers/protocol'

export type ImageScanResult =
  | { complete: true; regions: ImageRegion[]; note: string }
  | { complete: false; note: string }

/** Transfers one raster to a dedicated worker for one scan, then tears it down. */
export function scanImageBitmap(bitmap: ImageBitmap, policy: AgentPolicy, signal: AbortSignal): Promise<ImageScanResult> {
  return new Promise(resolve => {
    let settled = false
    let transferred = false
    let worker: Worker | undefined
    let timer = 0
    const finish = (result: ImageScanResult) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      worker?.terminate()
      if (!transferred) bitmap.close()
      resolve(result)
    }
    const fail = (note: string) => finish({ complete: false, note })
    const cancel = () => fail('Image scan replaced')
    if (signal.aborted) { cancel(); return }
    signal.addEventListener('abort', cancel, { once: true })
    timer = window.setTimeout(() => fail('Image analysis timed out. Export held.'), 25_000)

    const workerFailed = () => fail('Image worker unavailable. Export held.')
    try {
      worker = new Worker(new URL('../../workers/perception.worker.ts', import.meta.url), { type: 'module' })
      worker.onerror = worker.onmessageerror = workerFailed
      worker.onmessage = ({ data }: MessageEvent<ImageScanResponse>) => {
        if (!hasCompleteAnalysis(policy, data)) {
          const failed = data.adapters.filter(adapter => !adapter.ok).map(adapter => adapter.name === 'paddle' ? 'OCR' : 'face detection')
          fail(failed.length ? failed.join(' and ') + ' unavailable. Export held.' : 'Invalid image analysis. Export held.')
          return
        }
        finish({ complete: true, regions: data.regions, note: 'Local image analysis complete · ' + data.latency.toFixed(0) + ' ms' })
      }
      worker.postMessage({ bitmap, policy } satisfies ImageScanRequest, [bitmap])
      transferred = true
    } catch {
      workerFailed()
    }
  })
}
