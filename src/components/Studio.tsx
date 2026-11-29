import { useEffect, useRef, useState } from 'react'
import { ShieldCheck, Shield, SlidersHorizontal, MonitorPlay, Camera, AppWindow, ChevronDown, Gamepad2, Code2, ContactRound, Layers, Info, BellRing, Square, Grid2X2, Blend, HardDrive, WifiOff, ScanLine } from 'lucide-react'
import { Monitor } from './Monitor'
import { useSource } from './useSource'
import type { Preset } from '../core/policy'
import type { Rect, Region } from '../core/boxTracker'
import type { Delay } from '../core/ringBuffer'
import type { Source, Style } from '../store/session'

const presetChoices = [
  { value: 'gamer', label: 'Gamer', icon: Gamepad2 },
  { value: 'developer', label: 'Dev', icon: Code2 },
  { value: 'id-card', label: 'ID Card', icon: ContactRound },
] as const
const styleChoices = [
  { value: 'blur', label: 'Blur', icon: Blend },
  { value: 'pixelate', label: 'Pixelate', icon: Grid2X2 },
  { value: 'solid', label: 'Solid', icon: Square },
] as const
const descriptions = {
  gamer: 'Masks OTPs, IP addresses, email and player handles.',
  developer: 'Masks credentials, tokens and environment secrets.',
  'id-card': 'Masks identity numbers, phone numbers and dates of birth.',
}

function LocalStatus() {
  const [offline, setOffline] = useState(false)
  const [cached, setCached] = useState(false)
  useEffect(() => {
    let active = true
    const update = () => setOffline(!navigator.onLine)
    update()
    window.addEventListener('online',update); window.addEventListener('offline',update)
    if (navigator.serviceWorker) void navigator.serviceWorker.ready.then(() => { if (active) setCached(true) })
    return () => { active = false; window.removeEventListener('online',update); window.removeEventListener('offline',update) }
  }, [])
  return <span className="local-badge">{offline ? <WifiOff/> : <HardDrive/>}{offline ? 'Offline' : cached ? 'Offline ready' : 'Local session'}</span>
}

export function Studio() {
  const capture = useSource()
  const [preset, setPreset] = useState<Preset>('gamer')
  const [style, setStyle] = useState<Style>('blur')
  const [delay, setDelay] = useState<Delay>(1000)
  const [zones, setZones] = useState<Region[]>([])
  const [revealed, setRevealed] = useState<Set<string>>(new Set())
  const [popupUntil, setPopupUntil] = useState(0)
  const nextZone = useRef(0)
  const [generation, setGeneration] = useState(0)
  const changeSource = (source: Source) => {
    setZones([]); setRevealed(new Set()); setPopupUntil(0); setGeneration(n => n+1)
    void capture.select(source)
  }
  // Scope visible overrides to the chosen feed, including browser-ended captures.
  useEffect(() => { setZones([]); setRevealed(new Set()); setPopupUntil(0) }, [capture.source])
  useEffect(() => {
    if (!popupUntil) return
    const t = window.setTimeout(() => setPopupUntil(0),Math.max(0,popupUntil-performance.now()))
    return () => clearTimeout(t)
  }, [popupUntil])
  const toggle = (id: string) => setRevealed(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const addZone = (r: Rect) => {
    const id = 'manual-' + ++nextZone.current
    setZones(prev => [...prev,{ ...r, id, label: 'manual' }])
  }
  const SourceIcon = { mock: MonitorPlay, webcam: Camera, screen: AppWindow }[capture.source]
  return <>
    <header className="topbar"><div className="top-inner">
      <div className="brand"><div className="brand-mark"><ShieldCheck/></div><span>AirGap <b>Shield</b></span></div>
      <span className="studio-label">Studio</span>
      <div className="header-right"><span className="processing"><i/>On-device processing</span><LocalStatus/></div>
    </div></header>
    <main className="workspace">
      <div className="page-title"><div><h1>Redaction studio</h1><p>Inspect your feed and mask sensitive information in real time.</p></div></div>
      {capture.notice && <div role="status" className="notice"><Info/>{capture.notice}</div>}
      <div className="studio-grid">
        <Monitor key={generation + capture.source} source={capture.source} video={capture.video}
          settings={{ style, delay, preset, zones, revealed, popupUntil }} toggle={toggle} addZone={addZone}/>
        <aside className="panel controls">
          <div className="panel-head"><h2><SlidersHorizontal/>Studio controls</h2></div>
          <div className="control-group">
            <label htmlFor="source">Input source</label>
            <div className="select-wrap"><SourceIcon/><select id="source" value={capture.source} onChange={e => changeSource(e.target.value as Source)}>
              <option value="mock">Mock Demo Feed</option><option value="webcam">Webcam</option><option value="screen">Screen Capture</option>
            </select><ChevronDown/></div>
            <p>{capture.source === 'mock' ? 'Simulated feed with sample sensitive data.' : 'Manual redaction only. Drag to cover sensitive areas.'}</p>
          </div>
          <div className="control-group"><h3 id="preset-label">Policy preset</h3>
            <div className="segmented" role="group" aria-labelledby="preset-label">{presetChoices.map(({value,label,icon: Icon}) =>
              <button key={value} aria-pressed={preset === value} onClick={() => { setPreset(value); setRevealed(new Set()) }}><Icon/>{label}</button>)}</div>
            <p>{descriptions[preset]}</p>
          </div>
          <div className="control-group"><h3 id="style-label">Redaction style</h3>
            <div className="segmented" role="group" aria-labelledby="style-label">{styleChoices.map(({value,label,icon: Icon}) =>
              <button key={value} aria-pressed={style === value} onClick={() => setStyle(value)}><Icon/>{label}</button>)}</div>
          </div>
          <div className="control-group"><div className="switch-row"><h3><Layers/>Safety buffer</h3>
            <button className="switch" type="button" role="switch" aria-checked={delay === 1000} aria-label="1-second safety buffer" onClick={() => setDelay(delay ? 0 : 1000)}><span/></button></div>
            <p>Delay output by one second to give scans time to finish.</p>
          </div>
          {capture.source === 'mock' && <div className="control-group simulation"><h3><BellRing/>Demo trigger</h3><p>Inject a six-second OTP popup into the Gamer feed.</p>
            <button className="simulate" onClick={() => { setPreset('gamer'); setPopupUntil(performance.now()+6000) }}><ScanLine/>{popupUntil ? 'Trigger OTP again' : 'Simulate OTP popup'}</button></div>}
        </aside>
      </div>
      <footer><Shield/><span>Frames stay on this device.</span></footer>
    </main>
  </>
}
