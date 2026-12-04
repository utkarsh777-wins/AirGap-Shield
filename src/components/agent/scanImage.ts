import type { ImageRegion } from '../../core/imageRegion'
import type { AgentPolicy } from '../../core/policy'
import { hasCompleteAnalysis, type ImageScanRequest, type ImageScanResponse } from '../../workers/protocol'

export type ImageScanResult =
  | { complete: true; regions: ImageRegion[]; note: string }
  | { complete: false; note: string }

/** Owns one worker per workspace and transfers at most one image at a time. */
export class ImageScanClient {
  private worker?: Worker
  private cancelPending?: () => void

  scan(bitmap: ImageBitmap, policy: AgentPolicy, signal: AbortSignal): Promise<ImageScanResult> {
    if (signal.aborted) {
      bitmap.close()
      return Promise.resolve({ complete: false, note: 'Image scan replaced' })
    }
    this.cancelPending?.()

    return new Promise(resolve => {
      let settled = false
      let transferred = false
      let timer = 0
      const finish = (result: ImageScanResult) => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        this.cancelPending = undefined
        if (result.complete && this.worker) {
          this.worker.onmessage = null
          this.worker.onerror = this.worker.onmessageerror = () => this.stopWorker()
        } else this.stopWorker()
        if (!transferred) bitmap.close()
        resolve(result)
      }
      const fail = (note: string) => finish({ complete: false, note })
      const cancel = () => fail('Image scan replaced')
      this.cancelPending = cancel
      signal.addEventListener('abort', cancel, { once: true })
      timer = window.setTimeout(() => fail('Image analysis timed out. Export held.'), 25_000)

      const workerFailed = () => fail('Image worker unavailable. Export held.')
      try {
        const worker = this.worker ??= new Worker(new URL('../../workers/perception.worker.ts', import.meta.url), { type: 'module' })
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

  dispose() {
    this.cancelPending?.()
    this.stopWorker()
  }

  private stopWorker() {
    const worker = this.worker
    this.worker = undefined
    if (!worker) return
    worker.onmessage = worker.onerror = worker.onmessageerror = null
    worker.terminate()
  }
}
