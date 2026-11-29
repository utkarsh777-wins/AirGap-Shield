import { useRef, useState, type PointerEvent } from 'react'
import { Monitor as MonitorIcon, Expand, Shrink, MousePointer2, Scan, LockKeyhole, UnlockKeyhole } from 'lucide-react'
import type { Rect, Region } from '../core/boxTracker'
import type { Settings, Source } from '../store/session'
import { labels } from '../store/session'
import { WIDTH, HEIGHT } from '../adapters/mockScene'
import { useMonitor } from './useMonitor'
import { TelemetryPanel } from './TelemetryPanel'

interface Props {
  source: Source; video: HTMLVideoElement | null; settings: Settings
  toggle: (id: string) => void; addZone: (zone: Rect) => void
}
interface Point { x: number; y: number }
function rect(a: Point, b: Point): Rect {
  return { x: Math.min(a.x,b.x), y: Math.min(a.y,b.y), w: Math.abs(a.x-b.x), h: Math.abs(a.y-b.y) }
}
function clock(seconds: number) {
  return [Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60].map(n => String(n).padStart(2,'0')).join(':')
}
export function Monitor({ source, video, settings, toggle, addZone }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [draft, setDraft] = useState<Rect | null>(null)
  const [hint, setHint] = useState('')
  const drag = useRef<{ point: Point; id: number } | null>(null)
  const { stats, state, visible } = useMonitor(canvas, source, video, settings)
  const point = (e: PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    const clamp = (v: number) => Math.min(1,Math.max(0,v))
    return { x: clamp((e.clientX-r.left)/r.width), y: clamp((e.clientY-r.top)/r.height) }
  }
  const toggleBox = (r: Region) => {
    setHint(settings.revealed.has(r.id) ? 'Region re-locked' : 'Unblurred (tap to re-lock)')
    toggle(r.id)
  }
  const finish = (e: PointerEvent) => {
    if (!drag.current || drag.current.id !== e.pointerId) return
    const a = drag.current.point, b = point(e), selection = rect(a,b)
    drag.current = null; setDraft(null)
    const bounds = e.currentTarget.getBoundingClientRect()
    if (Math.max(selection.w*bounds.width, selection.h*bounds.height) < 6) {
      const hit = [...visible.current].reverse().find(r => b.x >= r.x && b.x <= r.x+r.w && b.y >= r.y && b.y <= r.y+r.h)
      if (hit) toggleBox(hit)
    } else if (selection.w*bounds.width >= 3 && selection.h*bounds.height >= 3) {
      addZone(selection); setHint('Manual zone locked')
    }
  }

  return <div className="monitor-column">
    <section className={'panel monitor' + (expanded ? ' expanded' : '')}
      onKeyDown={e => { if (e.key === 'Escape') setExpanded(false) }}>
      <div className="panel-head"><h2><MonitorIcon/>Live monitor</h2>
        <div className="monitor-status"><span className="live"><i/>{state ? 'STANDBY' : 'LIVE'}</span><time>{clock(stats.elapsed)}</time>
          <button className="icon-button" aria-label={expanded ? 'Collapse monitor' : 'Expand monitor'} onClick={() => setExpanded(!expanded)}>{expanded ? <Shrink/> : <Expand/>}</button>
        </div>
      </div>
      <div className="monitor-frame"><div className="viewport"
        onPointerDown={e => { if (!e.isPrimary || e.button !== 0 || state) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { point: point(e), id: e.pointerId } }}
        onPointerMove={e => { if (drag.current?.id === e.pointerId) setDraft(rect(drag.current.point,point(e))) }}
        onPointerUp={finish} onPointerCancel={() => { drag.current = null; setDraft(null) }}>
        <canvas width={WIDTH} height={HEIGHT} ref={canvas} aria-label="Local redaction preview. Tap a mask to toggle it or drag to lock an area."/>
        {state && <div role="status" className="loading">{state}</div>}
        {!state && stats.regions.filter(r => settings.revealed.has(r.id)).map(r =>
          <span key={r.id} className="revealed-tag" style={{ left: Math.min(r.x*100,62)+'%', top: Math.min((r.y+r.h)*100,94)+'%' }}>Unblurred · tap to re-lock</span>)}
        {draft && <div className="draft" style={{ left: draft.x*100+'%', top: draft.y*100+'%', width: draft.w*100+'%', height: draft.h*100+'%' }}/>}
      </div></div>
      <div className="monitor-foot"><span><MousePointer2/>Tap a mask to reveal</span><span><Scan/>Drag to lock a zone</span></div>
    </section>
    <TelemetryPanel stats={stats} revealed={settings.revealed} source={source}/>
    <section className="panel regions">
      <div className="panel-head"><h2><Scan/>Detected regions</h2><span className="secondary" aria-live="polite">{hint || (stats.regions.length + ' in view')}</span></div>
      <div className="region-list">{stats.regions.length ? stats.regions.map((r,i) => <button key={r.id} aria-pressed={settings.revealed.has(r.id)}
        className={'region ' + (settings.revealed.has(r.id) ? 'revealed' : '')} onClick={() => toggleBox(r)}>
        {settings.revealed.has(r.id) ? <UnlockKeyhole/> : <LockKeyhole/>}{labels[r.label] ?? r.label}{r.label === 'manual' ? ' ' + (i+1) : ''}
      </button>) : <span className="secondary">{source === 'mock' ? 'Waiting for detections…' : 'Drag on the monitor to add a manual zone.'}</span>}</div>
    </section>
  </div>
}
