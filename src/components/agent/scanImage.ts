import type { Region } from '../../core/boxTracker'
import type { Policy } from '../../core/policy'
import type { Request, Response } from '../../workers/protocol'

export interface ImageScanResult {
  regions: Region[]
  aiActive: boolean
  note: string
}

/**
 * One-shot image OCR through the same typed perception worker used by the
 * studio. No ring buffer and no animation loop: the bitmap is transferred once,
 * scanned once, closed by the worker, and the worker is terminated.
 */
export function scanImageBitmap(bitmap: ImageBitmap, policy: Policy): Promise<ImageScanResult> {
  return new Promise(resolve => {
    let settled = false
    let transferred = false
    let aiActive = false
    let initNote = 'Fallback: Rules/Demo'
    const worker = new Worker(new URL('../../workers/perception.worker.ts', import.meta.url), { type: 'module' })
    const finish = (result: ImageScanResult) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      worker.terminate()
      if (!transferred) bitmap.close()
      resolve(result)
    }
    const timer = window.setTimeout(() => finish({
      regions: [], aiActive: false, note: 'OCR timed out on this device. Rules/Demo fallback is active.',
    }), 25_000)

    worker.onerror = () => finish({
      regions: [], aiActive: false, note: 'OCR worker unavailable. Rules/Demo fallback is active.',
    })
    worker.onmessage = ({ data }: MessageEvent<Response>) => {
      if (data.type === 'READY') {
        aiActive = data.aiActive
        initNote = data.aiActive
          ? 'On-Device AI Active'
          : 'Fallback: Rules/Demo · ' + (data.adapters.find(status => !status.ok)?.error ?? 'no model available')
        const request: Request = { type: 'SCAN_FRAME', frame: { timestamp: performance.now(), bitmap } }
        transferred = true
        worker.postMessage(request, [bitmap])
        return
      }
      if (data.type === 'SCAN_RESULT') {
        finish({
          regions: data.regions,
          aiActive,
          note: aiActive
            ? 'On-Device AI Active · ' + data.latency.toFixed(0) + ' ms'
            : initNote,
        })
        return
      }
      if (data.type === 'ERROR') {
        finish({ regions: [], aiActive: false, note: 'Fallback: Rules/Demo · ' + data.message })
      }
    }
    worker.postMessage({ type: 'INIT', adapters: ['paddle', 'face'], policy } satisfies Request)
  })
}
