import { useEffect, useRef, useState, type RefObject } from 'react'
import { BoxTracker, type Region } from '../core/boxTracker'
import { FrameRing } from '../core/ringBuffer'
import { WIDTH, HEIGHT } from '../core/frame'
import type { AdapterName, Request, Response } from '../workers/protocol'
import { initialTelemetry, type Settings, type Source } from '../store/session'
import { paintMask } from './masks'

interface Snapshot {
  pixels: HTMLCanvasElement
  regions: Region[]
  close(): void
}

function mergeMasks(previous: Region[], observed: Region[]): Region[] {
  const merged = new Map(previous.map(region => [region.id, region]))
  for (const region of observed) {
    const old = merged.get(region.id)
    if (!old) {
      merged.set(region.id, region)
      continue
    }
    const x = Math.min(old.x, region.x), y = Math.min(old.y, region.y)
    merged.set(region.id, { ...region, x, y,
      w: Math.max(old.x + old.w, region.x + region.w) - x,
      h: Math.max(old.y + old.h, region.y + region.h) - y,
    })
  }
  return [...merged.values()]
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
  const [state, setState] = useState('Choose a source to begin')
  const [ai, setAi] = useState({ active: false, note: 'Choose a source' })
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
    scanCanvas.width = source === 'screen' ? 1280 : 960
    scanCanvas.height = scanCanvas.width * HEIGHT / WIDTH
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
    setAi({ active: false, note: source === 'idle' ? 'Choose a source' : 'Loading local models…' })
    blank(!video ? 'Waiting for capture…' : 'Starting monitor…')
    if (!video) return () => { output.current = null; program.width = 0 }
    const player = video
    const worker = new Worker(new URL('../workers/perception.worker.ts', import.meta.url), { type: 'module' })
    const send = (request: Request) => worker.postMessage(request)
    let tracker = new BoxTracker(1200, true)
    let observations: Region[] = [], reported: Region[] = []
    let recentScans: { timestamp: number; regions: Region[] }[] = []
    let lastResult = 0
    let policy = latest.current.policy, preset = latest.current.preset
    let version = 0, submittedVersion = 0
    let pending = false, ready = false, failed = false, showing = false
    let checkedFrame = false, visionAvailable = false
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
      setAi({ active: false, note: 'Vision worker stopped' })
      stop('Perception worker stopped. Restart capture to retry.')
    }
    worker.onmessage = ({ data }: MessageEvent<Response>) => {
      if (data.type === 'ERROR') {
        setAi({ active: false, note: 'Vision limited · ' + data.message })
        stop(data.message)
        return
      }
      if (data.type === 'READY') {
        ready = true
        visionAvailable = data.aiActive
        const active = data.adapters.filter(status => status.ok && status.name !== 'mock')
        setAi({
          active: data.adapters.every(status => status.ok),
          note: data.aiActive
            ? 'On-Device AI Active · ' + active.map(status => status.name).join(' + ')
            : 'Vision limited · ' + (data.adapters.find(status => !status.ok)?.error ?? 'manual zones and rules still active'),
        })
        return
      }
      pending = false
      setStats(previous => ({ ...previous, scanning: false }))
      if (submittedVersion !== version) return
      latency = data.latency
      // Real inference can outlast the tracker retention window. Start the
      // display lifetime when results arrive so fresh masks remain visible.
      lastResult = performance.now()
      tracker.update(lastResult, data.regions)
      observations = data.observations
      checkedFrame = true
      const regions = tracker.active(lastResult)
      recentScans.push({ timestamp: data.timestamp, regions })
      const next = [...regions, ...latest.current.zones]
      reported = next
      setStats(previous => ({ ...previous, latency: data.latency, regions: next }))
    }
    const adapters: AdapterName[] = ['paddle', 'face']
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
        tracker = new BoxTracker(1200, true)
        observations = []; reported = []; recentScans = []; checkedFrame = false; lastResult = 0
        if (!pending) lastScan = -Infinity
        ring.clear()
        send({ type: 'UPDATE_POLICY', policy })
        showing = false
        blank('Applying policy…')
      }
      if (ready && !pending && player.readyState >= 2 && (now - lastScan >= s.interval)) {
        lastScan = now; submittedVersion = version; pending = true
        setStats(previous => ({ ...previous, scanning: true }))
        drawVideo(scanCanvas.getContext('2d')!, player)
        void createImageBitmap(scanCanvas).then(bitmap => {
          if (failed) { bitmap.close(); return }
          try {
            worker.postMessage({ type: 'SCAN_FRAME', frame: { timestamp: now, bitmap, includeFaceObservations: s.overlay } } satisfies Request, [bitmap])
          } catch (error) {
            bitmap.close()
            throw error
          }
        }).catch(() => {
          if (!failed) stop('Could not scan this feed. Restart capture to retry.')
        })
      }
      if (pending && now - lastScan > 25_000) { stop('Scan timed out. Restart capture to retry.'); return }
      if (player.readyState < 2) return
      try {
        const detected = tracker.active(pending ? lastResult : now)
        visible.current = [...detected, ...s.zones]
        // The monitor reads the current media element directly on every animation frame.
        drawVideo(c, player)
        mask(c, visible.current, true)
        if (s.overlay) {
          c.strokeStyle = '#d4a359'; c.lineWidth = 1
          for (const box of observations) c.strokeRect(box.x * WIDTH, box.y * HEIGHT, box.w * WIDTH, box.h * HEIGHT)
        }
        draws++
        if (!showing) { showing = true; setState('') }

        // Capture at most 30 outgoing frames per second.
        if (now - lastCapture >= 1000 / 30 - 0.5) {
          lastCapture = now
          if (s.delay === 0) {
            drawVideo(out, player)
            publish(out, visible.current)
          } else if (ready && (checkedFrame || !visionAvailable)) {
            const pixels = pool.pop() ?? document.createElement('canvas')
            if (pixels.width !== captureWidth) {
              pixels.width = captureWidth
              pixels.height = captureWidth * HEIGHT / WIDTH
            }
            drawVideo(pixels.getContext('2d')!, player)
            ring.push(now, { pixels, regions: detected, close() { pool.push(pixels) } })
          }
        }
        recentScans = recentScans.filter(scan => now - scan.timestamp <= 1500 + s.interval)
        while (ring.consume(now, (frame, timestamp) => {
          // A scan sampled after this frame can still protect it if the worker
          // finishes before the buffer releases its pixels.
          const scan = recentScans.find(result => result.timestamp >= timestamp && result.timestamp - timestamp <= s.interval)
          const regions = scan ? mergeMasks(frame.regions, scan.regions) : frame.regions
          out.drawImage(frame.pixels, 0, 0, WIDTH, HEIGHT)
          publish(out, [...regions, ...s.zones])
        })) { /* Drain eligible frames after a suspended tab resumes. */ }
      } catch {
        stop('The renderer could not draw this feed. Switch sources to retry.')
        return
      }
      const changed = reported.length !== visible.current.length || reported.some((region, index) => region.id !== visible.current[index].id)
      if (changed) reported = visible.current
      if (now - lastStats >= 500) {
        setStats({ fps: Math.round(draws * 1000 / (now - lastStats)), latency, elapsed: Math.floor((now - started) / 1000), regions: reported, scanning: pending })
        draws = 0; lastStats = now
      } else if (changed) {
        const regions = reported
        setStats(previous => ({ ...previous, regions }))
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
