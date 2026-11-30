import { useEffect, useRef, useState, type RefObject } from 'react'
import { BoxTracker, type Region } from '../core/boxTracker'
import { FrameRing } from '../core/ringBuffer'
import type { DemoState } from '../adapters/PerceptionAdapter'
import { WIDTH, HEIGHT } from '../adapters/mockScene'
import type { AdapterName, Request, Response } from '../workers/protocol'
import { initialTelemetry, type Settings, type Source } from '../store/session'
import { drawDemo } from './demoCanvas'
import { paintMask } from './masks'

interface Snapshot {
  demo?: DemoState
  pixels?: HTMLCanvasElement
  regions: Region[]
  close(): void
}

function drawVideo(c: CanvasRenderingContext2D, video: HTMLVideoElement) {
  const { width, height } = c.canvas
  const scale = Math.min(width / video.videoWidth, height / video.videoHeight)
  const w = video.videoWidth * scale, h = video.videoHeight * scale
  c.fillStyle = '#090b0e'
  c.fillRect(0, 0, width, height)
  c.drawImage(video, (width - w) / 2, (height - h) / 2, w, h)
}

export function useMonitor(canvas: RefObject<HTMLCanvasElement | null>, source: Source, video: HTMLVideoElement | null, settings: Settings) {
  const latest = useRef(settings)
  const [stats, setStats] = useState(initialTelemetry)
  const [state, setState] = useState('Starting monitor…')
  const [ai, setAi] = useState({ active: false, note: 'Fallback: Rules/Demo' })
  const visible = useRef<Region[]>([])
  const output = useRef<HTMLCanvasElement | null>(null)
  const outputReady = useRef(false)
  const projector = useRef<HTMLCanvasElement | null>(null)
  const resetOutput = () => {
    outputReady.current = false
    for (const target of [output.current, projector.current]) target?.getContext('2d')?.clearRect(0, 0, WIDTH, HEIGHT)
  }
  useEffect(() => {
    latest.current = settings
  }, [settings])
  useEffect(resetOutput, [settings.delay, settings.policy, source, video, settings.preset, settings.zones, settings.revealed])

  useEffect(() => {
    const c = canvas.current!.getContext('2d')!
    const program = document.createElement('canvas')
    program.width = WIDTH
    program.height = HEIGHT
    output.current = program
    const out = program.getContext('2d')!
    const scratch = document.createElement('canvas')
    const scanCanvas = document.createElement('canvas')
    scanCanvas.width = 640
    scanCanvas.height = 640 * HEIGHT / WIDTH
    const ring = new FrameRing<Snapshot>(48, latest.current.delay)
    const pool: HTMLCanvasElement[] = []
    const captureWidth = window.innerWidth < 700 ? 480 : 640
    const blank = (message: string) => {
      c.clearRect(0, 0, WIDTH, HEIGHT)
      visible.current = []
      resetOutput()
      setState(message)
      setStats(initialTelemetry)
    }
    blank(source !== 'mock' && !video ? 'Waiting for capture…' : 'Starting monitor…')
    if (source !== 'mock' && !video) return () => { output.current = null; program.width = 0 }
    const worker = new Worker(new URL('../workers/perception.worker.ts', import.meta.url), { type: 'module' })
    const send = (request: Request) => worker.postMessage(request)
    let tracker = new BoxTracker()
    let policy = latest.current.policy, preset = latest.current.preset
    let version = 0, submittedVersion = 0, submittedPopup = false, scannedPopup: boolean | undefined
    let pending = false, ready = false, failed = false, showing = false
    let latency = 0, lastScan = -Infinity, lastCapture = -Infinity, raf = 0, draws = 0
    const started = performance.now()
    let lastStats = started
    const stop = (message: string) => {
      failed = true
      ring.clear()
      worker.terminate()
      blank(message)
    }
    worker.onerror = () => {
      setAi({ active: false, note: 'Fallback: Rules/Demo · worker stopped' })
      stop('Perception worker stopped. Change source or edit the policy to retry.')
    }
    worker.onmessage = ({ data }: MessageEvent<Response>) => {
      if (data.type === 'ERROR') {
        setAi({ active: false, note: 'Fallback: Rules/Demo · ' + data.message })
        stop(data.message)
        return
      }
      if (data.type === 'READY') {
        ready = true
        const active = data.adapters.filter(status => status.ok && status.name !== 'mock')
        setAi({
          active: data.aiActive,
          note: data.aiActive
            ? 'On-Device AI Active · ' + active.map(status => status.name).join(' + ')
            : 'Fallback: Rules/Demo · ' + (data.adapters.find(status => !status.ok)?.error ?? 'manual zones and rules still active'),
        })
        return
      }
      pending = false
      if (submittedVersion !== version) return
      latency = data.latency
      scannedPopup = submittedPopup
      // Real inference can outlast the tracker retention window. Start the
      // display lifetime when results arrive so fresh masks remain visible.
      tracker.update(performance.now(), data.regions)
    }
    const adapters: AdapterName[] = source === 'mock' ? ['mock'] : ['paddle', 'face']
    send({ type: 'INIT', adapters, policy })

    function mask(ctx: CanvasRenderingContext2D, regions: Region[], outline: boolean) {
      const s = latest.current
      for (const region of regions) {
        if (!s.revealed.has(region.id)) paintMask(ctx, scratch, region, s.style, s.intensity, outline)
      }
    }

    function publish(ctx: CanvasRenderingContext2D, regions: Region[]) {
      mask(ctx, regions, false)
      outputReady.current = true
      const target = projector.current
      if (target?.ownerDocument.defaultView?.closed === false) target.getContext('2d')?.drawImage(program, 0, 0)
    }

    function tick(now: number) {
      if (failed) return
      raf = requestAnimationFrame(tick)
      const s = latest.current
      ring.setDelay(s.delay)
      if (s.policy !== policy || s.preset !== preset) {
        policy = s.policy; preset = s.preset; version++
        tracker = new BoxTracker()
        scannedPopup = undefined; lastScan = -Infinity
        ring.clear()
        send({ type: 'UPDATE_POLICY', policy })
        showing = false
        blank('Applying policy…')
      }
      const popup = s.popupUntil > now
      const demo = source === 'mock' ? { preset, popup } : undefined
      if (ready && !pending && (!video || video.readyState >= 2) && (now - lastScan >= s.interval || submittedPopup !== popup)) {
        lastScan = now; submittedPopup = popup; submittedVersion = version; pending = true
        if (video) {
          drawVideo(scanCanvas.getContext('2d')!, video)
          void createImageBitmap(scanCanvas).then(bitmap => {
            if (failed) { bitmap.close(); return }
            try {
              worker.postMessage({ type: 'SCAN_FRAME', frame: { timestamp: now, bitmap } } satisfies Request, [bitmap])
            } catch (error) {
              bitmap.close()
              throw error
            }
          }).catch(() => {
            if (!failed) stop('Could not scan this feed. Switch sources to retry.')
          })
        } else send({ type: 'SCAN_FRAME', frame: { timestamp: now, demo } })
      }
      if (pending && now - lastScan > 25_000) { stop('Scan timed out. Edit the rule and restart the source.'); return }
      if (video && video.readyState < 2) return
      if (demo && scannedPopup !== popup) return
      try {
        const detected = tracker.active(now)
        visible.current = [...detected, ...s.zones]
        // The monitor reads the current media element directly on every animation frame.
        if (video) drawVideo(c, video)
        else if (demo) drawDemo(c, demo, now)
        mask(c, visible.current, true)
        draws++
        if (!showing) { showing = true; setState('') }

        // Capture at most 30 outgoing frames/s. Demo snapshots only own scene descriptors.
        if (now - lastCapture >= 1000 / 30 - 0.5) {
          lastCapture = now
          if (s.delay === 0) {
            if (video) drawVideo(out, video)
            else if (demo) drawDemo(out, demo, now)
            publish(out, visible.current)
          } else {
            let pixels: HTMLCanvasElement | undefined
            if (video) {
              pixels = pool.pop()
              if (!pixels) {
                pixels = document.createElement('canvas')
                pixels.width = captureWidth
                pixels.height = captureWidth * HEIGHT / WIDTH
              }
              drawVideo(pixels.getContext('2d')!, video)
            }
            ring.push(now, { demo, pixels, regions: detected, close() { if (pixels) pool.push(pixels) } })
          }
        }
        while (ring.consume(now, (frame, time) => {
          if (frame.demo) drawDemo(out, frame.demo, time)
          else if (frame.pixels) out.drawImage(frame.pixels, 0, 0, WIDTH, HEIGHT)
          publish(out, [...frame.regions, ...s.zones])
        })) { /* Drain eligible frames after a suspended tab resumes. */ }
      } catch {
        stop('The renderer could not draw this feed. Switch sources to retry.')
        return
      }
      if (now - lastStats >= 500) {
        setStats({ fps: Math.round(draws * 1000 / (now - lastStats)), latency, elapsed: Math.floor((now - started) / 1000), regions: visible.current })
        draws = 0; lastStats = now
      }
    }
    raf = requestAnimationFrame(tick)
    return () => {
      failed = true
      cancelAnimationFrame(raf)
      worker.terminate()
      ring.clear()
      for (const pixels of pool) pixels.width = pixels.height = 0
      resetOutput()
      output.current = null
      program.width = scratch.width = scanCanvas.width = 0
      c.clearRect(0, 0, WIDTH, HEIGHT)
      visible.current = []
    }
  }, [canvas, source, video])
  return { stats, state, visible, output, outputReady, projector, aiActive: ai.active, aiNote: ai.note }
}
