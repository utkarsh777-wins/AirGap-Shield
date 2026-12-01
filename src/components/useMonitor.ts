import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { BoxTracker, type Region } from '../core/boxTracker'
import { coveredUntil, hasRequiredVision, matchesSample, validRegion, type FrameCoverage } from '../core/broadcastCoverage'
import { FrameRing } from '../core/ringBuffer'
import { CanvasPool } from '../core/canvasPool'
import { WIDTH, HEIGHT } from '../core/frame'
import type { AdapterStatus, Request, Response, ScanDiagnostics, VisionRegion } from '../workers/protocol'
import type { VisionFault } from '../workers/visionFault'
import { initialTelemetry, type Settings, type Source } from '../store/session'
import { paintMask, paintPrivacyScreen } from './masks'

const TRACK_HOLD = 1200
const MAX_TRACK_HOLD = 4500
const WORKER_TIMEOUT = 25_000
const OUTPUT_SLOTS = 4
const FRAME_CALLBACK_GRACE = 250

interface VisionState {
  stage: 'inactive' | 'starting' | 'ready' | 'stopped'
  adapters: readonly AdapterStatus[]
  fault?: VisionFault
}

interface ApprovedFrame {
  pixels: HTMLCanvasElement
  revision: number
  expires: number
  close(): void
}

function projectFrame(target: HTMLCanvasElement, frame?: { canvas: HTMLCanvasElement; expires: number }) {
  const ctx = target.getContext('2d', { alpha: false })
  if (!ctx) return
  if (frame) ctx.drawImage(frame.canvas, 0, 0)
  else paintPrivacyScreen(ctx)
  target.dataset.protectedUntil = String(frame ? performance.timeOrigin + frame.expires : 0)
}

function drawVideo(ctx: CanvasRenderingContext2D, video: HTMLVideoElement) {
  const { width, height } = ctx.canvas
  const scale = Math.min(width / video.videoWidth, height / video.videoHeight)
  const w = video.videoWidth * scale, h = video.videoHeight * scale
  ctx.fillStyle = '#090b0e'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(video, (width - w) / 2, (height - h) / 2, w, h)
}

export function useMonitor(canvas: RefObject<HTMLCanvasElement | null>, source: Source, video: HTMLVideoElement | null, settings: Settings) {
  const latest = useRef(settings)
  const revision = useRef(0)
  const [stats, setStats] = useState(initialTelemetry)
  const [state, setState] = useState('Choose a source to begin')
  const [vision, setVision] = useState<VisionState>({ stage: 'inactive', adapters: [] })
  const [attempt, setAttempt] = useState(0)
  const activeAttempt = useRef(attempt)
  const [lastCompleted, setLastCompleted] = useState(0)
  const [holdReason, setHoldReason] = useState('Waiting for capture')
  const visible = useRef<Region[]>([])
  const output = useRef<HTMLCanvasElement | null>(null)
  const published = useRef({ expires: 0, epoch: 0 })
  const projector = useRef<HTMLCanvasElement | null>(null)

  const concealOutput = useCallback(() => {
    if (published.current.expires) {
      published.current = { expires: 0, epoch: published.current.epoch + 1 }
      setStats(previous => previous.output === 'held' ? previous : { ...previous, output: 'held' })
    }
    const ctx = output.current?.getContext('2d', { alpha: false })
    if (ctx) paintPrivacyScreen(ctx)
    if (projector.current?.isConnected) projectFrame(projector.current)
  }, [])

  const getProtectedFrame = () => {
    const { expires, epoch } = published.current
    return output.current && performance.now() < expires ? { canvas: output.current, expires, epoch } : undefined
  }

  const paintOutput = (target: HTMLCanvasElement) => projectFrame(target, getProtectedFrame())

  useLayoutEffect(() => { latest.current = settings }, [settings])
  useLayoutEffect(() => {
    activeAttempt.current = attempt
    revision.current++
    concealOutput()
    setHoldReason(video ? 'Waiting for a matching analyzed frame' : 'Waiting for capture')
  }, [attempt, concealOutput, settings.delay, settings.policy, settings.preset, settings.zones, source, video])

  useEffect(() => {
    const c = canvas.current!.getContext('2d')!
    const program = document.createElement('canvas')
    program.width = WIDTH
    program.height = HEIGHT
    output.current = program
    const out = program.getContext('2d', { alpha: false })!
    concealOutput()
    c.clearRect(0, 0, WIDTH, HEIGHT)
    setState(video ? 'Starting monitor…' : 'Waiting for capture…')
    setStats(initialTelemetry)
    setVision({ stage: video ? 'starting' : 'inactive', adapters: [] })
    setLastCompleted(0)
    if (!video) return () => { output.current = null; program.width = 0 }

    const player = video
    const scratch = document.createElement('canvas')
    // Keep this raster untouched until the worker returns. Only a copy of
    // these exact pixels, with opaque masks applied, can enter the output ring.
    const scanCanvas = document.createElement('canvas')
    const scanCtx = scanCanvas.getContext('2d', { alpha: false })!
    const ring = new FrameRing<ApprovedFrame>(OUTPUT_SLOTS, latest.current.delay)
    const pool = new CanvasPool(ring.capacity, WIDTH, HEIGHT)
    const tracker = new BoxTracker(TRACK_HOLD, true)
    let worker: Worker | undefined
    let pending: FrameCoverage | undefined
    let ready = false, stopped = false, showing = false, disposed = false
    let observedRevision = revision.current
    let policy = latest.current.policy
    let observations: VisionRegion[] = [], reported: Region[] = []
    let observationsExpire = 0, frameId = 0, maskHold = TRACK_HOLD
    let latency = 0, lastScan = -Infinity, raf = 0, draws = 0, expiryTimer = 0, releaseTimer = 0, scans = 0
    let workerTimer = 0, submitted = false
    let presented = 0, previousPresented = 0, statsPresented = 0, videoCallback = 0, lastSampledFrame = -1
    let skipped = 0, rejected = 0, released = 0, samplingMs = 0
    let presentedAt = 0, lastDecoded = -1, lastMediaTime = -1, previewDirty = true
    let lastCallbackAt = -Infinity, lastCompositorFrame = 0
    let previousSettings = latest.current
    let diagnostics: ScanDiagnostics | undefined
    let adapters: AdapterStatus[] = []
    const reportsVideoFrames = typeof player.requestVideoFrameCallback === 'function'
    const started = performance.now()
    let lastStats = started

    const onVideoFrame: VideoFrameRequestCallback = (now, metadata) => {
      if (disposed) return
      videoCallback = player.requestVideoFrameCallback(onVideoFrame)
      if (metadata.presentedFrames <= lastCompositorFrame) return
      const advanced = metadata.presentedFrames - lastCompositorFrame
      lastCompositorFrame = metadata.presentedFrames
      lastCallbackAt = now
      lastMediaTime = player.currentTime
      presented += advanced
      presentedAt = now
      capturePresentedFrame(advanced)
    }

    function capturePresentedFrame(advanced: number) {
      if (disposed || stopped || activeAttempt.current !== attempt) return
      try {
        const current = latest.current
        syncRevision(current)
        const shouldSample = ready && !pending && !stopped && player.readyState >= 2 && player.videoWidth > 0 && player.videoHeight > 0
          && presented > 0 && performance.now() - lastScan >= current.interval && presented !== lastSampledFrame
        skipped += Math.max(0, advanced - (shouldSample ? 1 : 0))
        if (shouldSample) sample(current)
      } catch { stopWorker('snapshot-draw') }
    }

    function pollVideoFrame(now: number) {
      if (disposed || player.readyState < 2 || now - lastCallbackAt < FRAME_CALLBACK_GRACE) return
      const quality = player.getVideoPlaybackQuality?.()
      const decoded = quality ? quality.totalVideoFrames - quality.droppedVideoFrames : -1
      const mediaTime = player.currentTime
      // Detached video can advance its media clock while its compositor count stays flat.
      if (decoded === lastDecoded && mediaTime === lastMediaTime) return
      lastDecoded = decoded
      lastMediaTime = mediaTime
      presented++
      presentedAt = now
      capturePresentedFrame(1)
    }

    // A popup can suspend Studio's animation callbacks while video keeps playing.
    const onVideoClock = () => pollVideoFrame(performance.now())

    function reportVision(next: AdapterStatus[]) {
      if (!ready || next.length !== adapters.length || next.some((item, index) => {
        const previous = adapters[index]
        return item.name !== previous.name || item.ok !== previous.ok || item.backend !== previous.backend || item.fault !== previous.fault
      })) setVision({ stage: 'ready', adapters: next })
      adapters = next
    }

    const block = (reason?: string) => {
      rejected += ring.size
      ring.clear()
      window.clearTimeout(expiryTimer)
      window.clearTimeout(releaseTimer)
      releaseTimer = 0
      concealOutput()
      if (reason) setHoldReason(reason)
    }

    const stopWorker = (fault: VisionFault) => {
      if (disposed || stopped || activeAttempt.current !== attempt) return
      stopped = true
      if (pending) rejected++
      pending = undefined
      window.clearTimeout(workerTimer)
      worker?.terminate()
      block('Vision stopped before it could protect the current frame')
      setVision({ stage: 'stopped', adapters, fault })
      setStats(previous => ({ ...previous, scanning: false }))
    }

    function syncRevision(current: Settings) {
      if (observedRevision === revision.current) return false
      observedRevision = revision.current
      ring.setDelay(current.delay)
      block('Waiting for a frame analyzed with the current settings')
      if (current.policy !== policy) {
        policy = current.policy
        tracker.active(Infinity)
        observations = []
        previewDirty = true
        if (!stopped) {
          try { worker!.postMessage({ type: 'UPDATE_POLICY', policy } satisfies Request) }
          catch { stopWorker('worker-message') }
        }
      }
      lastSampledFrame = -1
      lastScan = -Infinity
      return true
    }

    function approve(sample: FrameCoverage, regions: readonly Region[], expires: number) {
      const pixels = pool.acquire()
      // Keep the oldest scheduled release if inference outpaces the delay.
      if (!pixels) { rejected++; return }
      try {
        const ctx = pixels.getContext('2d', { alpha: false })!
        ctx.drawImage(scanCanvas, 0, 0, WIDTH, HEIGHT)
        for (const region of regions) paintMask(ctx, scratch, region, 'solid', 0)
        ring.push(sample.timestamp, { pixels, revision: sample.revision, expires, close() { pool.release(pixels) } })
      } catch (error) {
        pool.release(pixels)
        throw error
      }
      if (!published.current.expires) setHoldReason('Waiting for the protected frame’s release delay')
      if (!releaseTimer) releaseDue()
    }

    function publish(frame: ApprovedFrame, now: number) {
      if (frame.revision !== revision.current || now >= frame.expires) { rejected++; return }
      out.drawImage(frame.pixels, 0, 0)
      published.current.expires = frame.expires
      setStats(previous => previous.output === 'protected' ? previous : { ...previous, output: 'protected' })
      released++
      const target = projector.current
      if (target?.isConnected) projectFrame(target, { canvas: program, expires: frame.expires })
      window.clearTimeout(expiryTimer)
      expiryTimer = window.setTimeout(() => {
        if (ring.nextRelease !== undefined && ring.nextRelease <= performance.now()) releaseDue()
        if (performance.now() >= published.current.expires) {
          concealOutput()
          setHoldReason('The last protected frame expired')
        }
      }, Math.max(1, Math.ceil(frame.expires - performance.now())))
    }

    function releaseDue() {
      window.clearTimeout(releaseTimer)
      releaseTimer = 0
      if (disposed || stopped || activeAttempt.current !== attempt) return
      if (observedRevision !== revision.current || player.readyState < 2) { block('Waiting for a current capture frame'); return }
      try {
        const now = performance.now()
        rejected += ring.consumeLatest(now, frame => publish(frame, now))
        const next = ring.nextRelease
        if (next !== undefined) releaseTimer = window.setTimeout(releaseDue, Math.max(1, Math.ceil(next - performance.now())))
      } catch {
        stopWorker('output-render')
      }
    }

    function onResponse({ data }: MessageEvent<Response>) {
      if (disposed || stopped || activeAttempt.current !== attempt) return
      if (data.type === 'ERROR') {
        stopWorker(data.fault ?? 'worker-message')
        return
      }
      if (data.type === 'READY') {
        if (ready) { stopWorker('worker-message'); return }
        window.clearTimeout(workerTimer)
        reportVision(data.adapters)
        ready = true
        if (!hasRequiredVision(latest.current.policy, adapters)) setHoldReason('A required category or adapter is unavailable')
        pollVideoFrame(performance.now())
        capturePresentedFrame(0)
        return
      }
      const sample = pending
      if (data.type !== 'SCAN_RESULT' || !submitted || !sample || !matchesSample(sample, data)) {
        stopWorker('worker-message')
        return
      }
      pending = undefined
      submitted = false
      window.clearTimeout(workerTimer)
      setStats(previous => ({ ...previous, scanning: false }))
      if (sample.revision !== revision.current) {
        rejected++
        capturePresentedFrame(0)
        return
      }

      const now = performance.now()
      latency = now - sample.timestamp
      setLastCompleted(Date.now())
      diagnostics = data.diagnostics
      scans++
      const current = latest.current
      maskHold = Math.min(MAX_TRACK_HOLD, Math.max(TRACK_HOLD, latency * 1.6 + current.interval + 150))
      const health = adapters.map(adapter => data.adapters.find(result => result.name === adapter.name) ?? adapter)
      reportVision(health)
      // Preview keeps good detections even when a different adapter failed or
      // the analyzed raster has aged out of the broadcast release window.
      if (latency < maskHold) tracker.update(sample.timestamp, data.regions.filter(validRegion), maskHold)
      observations = latency < maskHold ? data.observations.filter(validRegion) : []
      observationsExpire = sample.timestamp + maskHold
      const next = [...tracker.active(now, maskHold), ...current.zones]
      visible.current = reported = next
      previewDirty = true
      setStats(previous => ({ ...previous, latency, diagnostics, regions: next }))

      const expires = coveredUntil(sample, data, revision.current, current.policy, now)
      if (expires === undefined || player.readyState < 2 || !current.zones.every(validRegion)) {
        rejected++
        block(!hasRequiredVision(current.policy, data.adapters) ? 'A required category or adapter did not complete analysis'
          : player.readyState < 2 ? 'Waiting for a current capture frame' : 'The analyzed frame expired or could not be safely masked')
        return
      }
      try {
        approve(sample, [...data.regions, ...data.unreadable, ...current.zones], expires)
      } catch {
        stopWorker('output-render')
        return
      }
    }

    try {
      worker = new Worker(new URL('../workers/perception.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = event => {
        try { onResponse(event) }
        catch { stopWorker('worker-message') }
      }
      worker.onerror = () => stopWorker(ready ? 'worker-crash' : 'worker-start')
      worker.onmessageerror = () => stopWorker('worker-message')
      worker.postMessage({ type: 'INIT', adapters: ['paddle', 'face'], policy, forceWasm: attempt > 0 } satisfies Request)
      workerTimer = window.setTimeout(() => stopWorker('worker-init-timeout'), WORKER_TIMEOUT)
    } catch {
      stopWorker('worker-start')
    }

    function sample(current: Settings) {
      const stamp = { timestamp: performance.now(), frameId: ++frameId, revision: revision.current }
      // Account for the shared window being resized during capture. Keep one
      // reusable snapshot and cap it independently of the output resolution.
      const nativeWidth = Math.max(player.videoWidth, player.videoHeight * WIDTH / HEIGHT)
      const width = source === 'screen' ? Math.min(1920, Math.max(1280, Math.round(nativeWidth / 16) * 16)) : WIDTH
      if (scanCanvas.width !== width) {
        scanCanvas.width = width
        scanCanvas.height = width * HEIGHT / WIDTH
      }
      drawVideo(scanCtx, player)
      lastSampledFrame = presented
      samplingMs = Math.max(0, stamp.timestamp - presentedAt)
      pending = stamp
      lastScan = stamp.timestamp
      setStats(previous => ({ ...previous, scanning: true }))
      workerTimer = window.setTimeout(() => stopWorker('scan-timeout'), WORKER_TIMEOUT)
      let image: Promise<ImageBitmap>
      try { image = createImageBitmap(scanCanvas) }
      catch { stopWorker('snapshot-bitmap'); return }
      void image.then(bitmap => {
        if (disposed || stopped || activeAttempt.current !== attempt) {
          bitmap.close()
          return
        }
        if (stamp.revision !== revision.current) {
          bitmap.close()
          if (pending === stamp) {
            pending = undefined
            window.clearTimeout(workerTimer)
            lastScan = -Infinity
            rejected++
            setStats(previous => ({ ...previous, scanning: false }))
            capturePresentedFrame(0)
          }
          return
        }
        try {
          worker!.postMessage({ type: 'SCAN_FRAME', frame: {
            ...stamp, bitmap, source: source === 'idle' ? undefined : source, includeFaceObservations: current.overlay,
          } } satisfies Request, [bitmap])
          submitted = true
        } catch {
          bitmap.close()
          stopWorker('snapshot-transfer')
        }
      }).catch(() => stopWorker('snapshot-bitmap'))
    }

    function tick(now: number) {
      if (disposed || activeAttempt.current !== attempt) return
      raf = requestAnimationFrame(tick)
      const current = latest.current
      try {
        if (!stopped && syncRevision(current)) capturePresentedFrame(0)
        if (player.readyState < 2 || !player.videoWidth || !player.videoHeight) {
          if (ring.size || published.current.expires) block('Waiting for a current capture frame')
          return
        }

        pollVideoFrame(now)
        const advanced = Math.max(0, presented - previousPresented)
        const detectorExpired = now >= observationsExpire && observations.length > 0
        if (detectorExpired) observations = []
        const detected = tracker.active(now, maskHold)
        visible.current = [...detected, ...current.zones]
        const changed = reported.length !== visible.current.length || reported.some((region, index) => region.id !== visible.current[index].id)
        if (advanced || previewDirty || changed || detectorExpired || current.revealed !== previousSettings.revealed
          || current.style !== previousSettings.style || current.intensity !== previousSettings.intensity
          || current.overlay !== previousSettings.overlay) {
          drawVideo(c, player)
          for (const region of visible.current) {
            if (!current.revealed.has(region.id)) paintMask(c, scratch, region, current.style, current.intensity, true)
          }
          if (current.overlay) {
            c.save()
            c.lineWidth = 1
            for (const box of observations) {
              c.strokeStyle = box.stage === 'classified' ? '#f87171' : box.stage === 'unreadable' ? '#a3aab8' : '#d4a359'
              c.setLineDash(box.stage === 'unreadable' ? [4, 3] : [])
              c.strokeRect(box.x * WIDTH, box.y * HEIGHT, box.w * WIDTH, box.h * HEIGHT)
            }
            c.restore()
          }
          draws++
          previewDirty = false
          previousSettings = current
        }
        if (!showing) { showing = true; setState('') }
        previousPresented = presented
        if (changed) reported = visible.current
        if (now - lastStats >= 500) {
          const perSecond = 1000 / (now - lastStats)
          setStats({
            fps: reportsVideoFrames ? Math.round((lastCompositorFrame - statsPresented) * perSecond) : null,
            renderFps: Math.round(draws * perSecond), inferenceHz: scans * perSecond,
            latency, samplingMs, maskHold, maskAge: tracker.oldestAge(now), diagnostics, released, skipped, rejected,
            output: published.current.expires ? 'protected' : 'held',
            elapsed: Math.floor((now - started) / 1000), regions: reported, scanning: !!pending,
          })
          draws = 0; scans = 0; lastStats = now; statsPresented = lastCompositorFrame
        } else if (changed) {
          const regions = reported
          setStats(previous => ({ ...previous, regions }))
        }
      } catch {
        stopWorker('preview-render')
      }
    }
    if (reportsVideoFrames) videoCallback = player.requestVideoFrameCallback(onVideoFrame)
    player.addEventListener('timeupdate', onVideoClock)
    raf = requestAnimationFrame(tick)
    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      if (reportsVideoFrames) player.cancelVideoFrameCallback(videoCallback)
      player.removeEventListener('timeupdate', onVideoClock)
      window.clearTimeout(workerTimer)
      worker?.terminate()
      block()
      pool.dispose()
      output.current = null
      program.width = scratch.width = scanCanvas.width = 0
      c.clearRect(0, 0, WIDTH, HEIGHT)
      visible.current = []
    }
  }, [attempt, canvas, concealOutput, source, video])
  const retryVision = () => setAttempt(previous => previous + 1)
  return { stats, state, visible, getProtectedFrame, paintOutput, projector, vision, retryVision, lastCompleted, holdReason }
}
