import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import type { Rect, Region } from '../core/boxTracker'
import type { Settings, Style, Telemetry } from '../store/session'
import { WIDTH, HEIGHT } from '../core/frame'
import { icons as I } from './icons'

interface Props {
  canvas: RefObject<HTMLCanvasElement | null>
  settings: Settings
  telemetry: Telemetry
  state: string
  regions: RefObject<Region[]>
  toggle: (region: Region) => void
  addZone: (zone: Rect) => void
  onStyle: (style: Style) => void
  onBuffer: () => void
  onClearZones: () => void
  onCopyFrame: () => void
  idle: boolean
  onStart: (source: 'webcam' | 'screen') => void
  onStop: () => void
  onOverlay: () => void
}

interface Point { x: number; y: number }

const styleChoices = [
  { value: 'blur', label: 'Blur', icon: I.Blend },
  { value: 'pixelate', label: 'Pixelate', icon: I.Grid2X2 },
  { value: 'solid', label: 'Solid', icon: I.Square },
] as const

function rect(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
}

export function Monitor({ canvas, settings, telemetry, state, regions, toggle, addZone, onStyle, onBuffer, onClearZones, onCopyFrame, idle, onStart, onStop, onOverlay }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [draft, setDraft] = useState<Rect | null>(null)
  const [hint, setHint] = useState('')
  const drag = useRef<{ point: Point; id: number } | null>(null)

  useEffect(() => {
    if (!hint) return
    const timer = window.setTimeout(() => setHint(''), 3200)
    return () => window.clearTimeout(timer)
  }, [hint])

  useEffect(() => {
    if (!expanded) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [expanded])

  const point = (e: PointerEvent<HTMLDivElement>): Point => {
    const bounds = e.currentTarget.getBoundingClientRect()
    const clamp = (value: number) => Math.min(1, Math.max(0, value))
    return { x: clamp((e.clientX - bounds.left) / bounds.width), y: clamp((e.clientY - bounds.top) / bounds.height) }
  }

  const toggleBox = (region: Region) => {
    setHint(settings.revealed.has(region.id) ? 'Preview region re-locked' : 'Revealed in local preview')
    toggle(region)
  }

  const finish = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.id !== e.pointerId) return
    const start = drag.current.point
    const end = point(e)
    const selection = rect(start, end)
    drag.current = null
    setDraft(null)
    const bounds = e.currentTarget.getBoundingClientRect()
    if (Math.max(selection.w * bounds.width, selection.h * bounds.height) < 6) {
      const hit = [...regions.current].reverse().find(region =>
        end.x >= region.x && end.x <= region.x + region.w && end.y >= region.y && end.y <= region.y + region.h)
      if (hit) toggleBox(hit)
    } else if (selection.w * bounds.width >= 3 && selection.h * bounds.height >= 3) {
      addZone(selection)
      setHint('Manual zone locked')
    }
  }

  return <div className="stage">
    <section className={'stage-shell' + (idle ? ' idle' : '') + (expanded ? ' expanded' : '')}>
      <div className="stage-frame">
        <div className="viewport"
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0 || state || e.target !== canvas.current) return
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { point: point(e), id: e.pointerId }
          }}
          onPointerMove={e => { if (drag.current?.id === e.pointerId) setDraft(rect(drag.current.point, point(e))) }}
          onPointerUp={finish}
          onPointerCancel={() => { drag.current = null; setDraft(null) }}>
          <canvas width={WIDTH} height={HEIGHT} ref={canvas}
            aria-label="Local preview. It can show sensitive content. Tap a mask to toggle it or drag to lock an area."/>
          <span className={'live-pill' + (state ? ' standby' : '') + (telemetry.scanning ? ' scanning' : '')}><i/>{telemetry.scanning ? 'SCANNING' : state ? 'STANDBY' : 'LIVE'}</span>
          <div className="stage-actions">
            {!idle && <button className="icon-button" aria-label="Stop capture" title="Stop capture" onClick={onStop}><I.Square/></button>}
            <button className="icon-button" aria-label={expanded ? 'Collapse monitor' : 'Expand monitor'}
              onClick={() => setExpanded(!expanded)}>{expanded ? <I.Shrink/> : <I.Expand/>}</button>
          </div>
          {hint && <span className="stage-hint" role="status">{hint}</span>}
          {idle ? <div className="launch-state">
            <I.Shield/><h1>Choose what to protect</h1>
            <div><button onClick={() => onStart('webcam')}><I.Camera/>Start Webcam</button>
              <button onClick={() => onStart('screen')}><I.Monitor/>Share Screen</button></div>
            <small>Tab + Enter to start · Drag to mask · Tap a mask to reveal</small>
          </div> : state && <div role="status" className="loading">{state}</div>}
          {!state && telemetry.regions.filter(region => settings.revealed.has(region.id)).map(region =>
            <span key={region.id} className="revealed-tag"
              style={{ left: Math.min(region.x * 100, 62) + '%', top: Math.min((region.y + region.h) * 100, 94) + '%' }}>
              Unblurred · tap to re-lock
            </span>)}
          {draft && <div className="draft" style={{ left: draft.x * 100 + '%', top: draft.y * 100 + '%', width: draft.w * 100 + '%', height: draft.h * 100 + '%' }}/>}
        </div>
        <div className="stage-dock" role="toolbar" aria-label="Broadcast stage controls">
          <div className="dock-group" role="group" aria-label="Preview mask style">
            {styleChoices.map(({ value, label, icon: Icon }) =>
              <button key={value} className="dock-btn" aria-pressed={settings.style === value}
                onClick={() => onStyle(value)}><Icon/><span>{label}</span></button>)}
          </div>
          <span className="dock-divider"/>
          <button className="dock-btn" aria-pressed={settings.overlay} onClick={onOverlay}><I.Scan/><span>Vision Overlay</span></button>
          <button className="dock-btn" role="switch" aria-checked={settings.delay > 0}
            aria-label="1-second broadcast buffer" title="Set a minimum release delay for analyzed frames"
            onClick={onBuffer}><I.Layers/><span>1s Buffer</span></button>
          <span className="dock-divider"/>
          <button className="dock-btn" onClick={onClearZones} disabled={!settings.zones.length}><I.Trash2/><span>Clear zones</span></button>
          <button className="dock-btn" onClick={onCopyFrame} disabled={telemetry.output === 'held'}><I.Copy/><span>Copy frame</span></button>
        </div>
      </div>
      <div className="stage-foot">
        <span><I.MousePointer2/>Tap a mask to reveal</span>
        <span><I.Scan/>Drag to lock a manual zone</span>
        <span role="status"><I.Shield/>{telemetry.output === 'held' ? 'Broadcast held' : 'Broadcast showing analyzed frame'}</span>
        <span>Local preview can show sensitive content</span>
      </div>
      {settings.overlay && <div className="stage-foot" aria-label="Vision diagnostics">
        <span>Preview {telemetry.renderFps} FPS · Scans {telemetry.inferenceHz.toFixed(1)}/s · Sample {telemetry.samplingMs.toFixed(0)} ms after presentation</span>
        <span>Released {telemetry.released} · Unsampled {telemetry.skipped} · Rejected {telemetry.rejected}</span>
        {telemetry.diagnostics && <span>
          Detection {telemetry.diagnostics.detectorMs.toFixed(0)} ms · Recognition {telemetry.diagnostics.recognitionMs.toFixed(0)} ms ·
          Face {telemetry.diagnostics.faceMs.toFixed(0)} ms · Risk {telemetry.diagnostics.riskMs.toFixed(1)} ms ·
          Text {telemetry.diagnostics.recognizedText}/{telemetry.diagnostics.detectedText} recognized · Sensitive {telemetry.diagnostics.sensitive} ·
          Oldest mask {telemetry.maskAge.toFixed(0)}/{telemetry.maskHold.toFixed(0)} ms
        </span>}
      </div>}
    </section>
  </div>
}
