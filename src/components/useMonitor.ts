import { useEffect, useRef, useState, type RefObject } from 'react'
import { BoxTracker, type Region } from '../core/boxTracker'
import { FrameRing } from '../core/ringBuffer'
import { presets } from '../core/policy'
import type { DemoState } from '../adapters/PerceptionAdapter'
import { WIDTH, HEIGHT } from '../adapters/mockScene'
import type { Request, Response } from '../workers/protocol'
import { initialTelemetry, type Settings, type Source } from '../store/session'
import { drawDemo } from './demoCanvas'
import { paintMask } from './masks'

interface Snapshot {
  demo?: DemoState
  pixels?: HTMLCanvasElement
  close(): void
}
interface Scan { time: number; popup: boolean; regions: Region[] }

function capture(video: HTMLVideoElement, width: number): Snapshot {
  const pixels = document.createElement('canvas')
  pixels.width = width; pixels.height = Math.round(width * HEIGHT / WIDTH)
  const scale = Math.min(pixels.width/video.videoWidth, pixels.height/video.videoHeight)
  const w = video.videoWidth*scale, h = video.videoHeight*scale
  const c = pixels.getContext('2d')!
  c.fillStyle = '#0b0d10'; c.fillRect(0,0,pixels.width,pixels.height)
  c.drawImage(video,(pixels.width-w)/2,(pixels.height-h)/2,w,h)
  return { pixels, close() { pixels.width = pixels.height = 0 } }
}

export function useMonitor(canvas: RefObject<HTMLCanvasElement | null>, source: Source, video: HTMLVideoElement | null, settings: Settings) {
  const latest = useRef(settings)
  latest.current = settings
  const [stats, setStats] = useState(initialTelemetry)
  const [state, setState] = useState('Starting monitor…')
  const visible = useRef<Region[]>([])
  const { preset, delay } = settings
  const started = useRef<number | null>(null)

  useEffect(() => {
    const target = canvas.current!
    const c = target.getContext('2d')!
    const blank = (message: string) => {
      c.fillStyle = '#101719'; c.fillRect(0,0,WIDTH,HEIGHT)
      visible.current = []
      setState(message)
    }
    blank(source !== 'mock' && !video ? 'Waiting for capture permission…' : delay ? 'Filling safety buffer…' : 'Starting monitor…')
    setStats(initialTelemetry)
    if (source !== 'mock' && !video) return
    const ring = new FrameRing<Snapshot>(20, delay)
    const scratch = document.createElement('canvas')
    const worker = new Worker(new URL('../workers/perception.worker.ts', import.meta.url), { type: 'module' })
    const send = (request: Request) => worker.postMessage(request)
    const tracker = new BoxTracker()
    const scans: Scan[] = []
    let lastScan = -Infinity, pending = false, submittedPopup = false, ready = false
    let latency = 0, lastCapture = -Infinity, raf = 0, failed = false, draws = 0
    let nowAtStats = performance.now()
    started.current ??= nowAtStats
    const stop = (message: string) => {
      failed = true; ring.clear(); blank(message); setStats(initialTelemetry)
    }
    worker.onerror = () => stop('Perception worker unavailable. Reopen the studio to retry.')
    worker.onmessage = ({ data }: MessageEvent<Response>) => {
      if (data.type === 'ERROR') { stop(data.message); return }
      if (data.type === 'READY') { ready = true; return }
      pending = false; latency = data.latency
      tracker.update(data.timestamp, data.regions)
      scans.push({ time: data.timestamp, popup: submittedPopup, regions: tracker.active(data.timestamp) })
      while (scans.length > 1 && scans[1].time < performance.now()-1500) scans.shift()
    }
    send({ type: 'INIT', adapter: 'mock', policy: presets[preset] })
    function tick(now: number) {
      if (failed) return
      raf = requestAnimationFrame(tick)
      if (now-lastCapture < 1000/15 || !ready) return
      lastCapture = now
      const popup = latest.current.popupUntil > now
      const demo = source === 'mock' ? { preset, popup } : undefined
      if (!pending && (now-lastScan >= 180 || submittedPopup !== popup)) {
        lastScan = now; pending = true; submittedPopup = popup
        send({ type: 'SCAN_FRAME', frame: { timestamp: now, demo } })
      }
      if (video && !video.videoWidth) return
      try {
        ring.push(now, video ? capture(video, window.innerWidth < 700 ? 640 : WIDTH) : { demo, close() {} })
        ring.consume(now, (frame, time) => {
          let scan: Scan | undefined
          for (let i = scans.length-1; i >= 0; i--) {
            if (scans[i].time <= time) { scan = scans[i]; break }
          }
          if (frame.demo) {
            // Keep the previous protected output while the first scan of a new scene is pending.
            if (!scan || scan.popup !== frame.demo.popup || time-scan.time > 400) return
            drawDemo(c, frame.demo, time)
          } else if (frame.pixels) {
            c.drawImage(frame.pixels,0,0,WIDTH,HEIGHT)
          }
          visible.current = [...(scan?.regions ?? []), ...latest.current.zones]
          for (const region of visible.current) {
            if (!latest.current.revealed.has(region.id)) paintMask(c,scratch,region,latest.current.style)
          }
          setState('')
          draws++
        })
      } catch {
        stop('The local renderer could not draw this capture. Switch source to retry.')
      }
      if (now-nowAtStats >= 500) {
        setStats({ fps: Math.round(draws*1000/(now-nowAtStats)), latency,
          elapsed: Math.floor((now-started.current!)/1000), regions: visible.current })
        draws = 0; nowAtStats = now
      }
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf); worker.terminate(); ring.clear()
      scratch.width = scratch.height = 0
      c.clearRect(0,0,WIDTH,HEIGHT); visible.current = []
    }
  }, [canvas, preset, source, video, delay])
  return { stats, state, visible }
}
