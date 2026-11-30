import { useEffect, useRef, useState } from 'react'
import type { Rect, Region } from '../core/boxTracker'
import type { AuditAction, AuditEntry } from '../core/audit'
import { auditEntry } from '../core/audit'
import { presets, type Policy, type Preset } from '../core/policy'
import type { Settings, Source, Style } from '../store/session'
import { WIDTH, HEIGHT } from '../adapters/mockScene'
import { Monitor } from './Monitor'
import { PolicyControls, downloadJson } from './PolicyControls'
import { RegionDrawer } from './RegionDrawer'
import { useMonitor } from './useMonitor'
import { useSource } from './useSource'
import { RouteSwitch } from './RouteSwitch'
import { icons as I } from './icons'

const modeChoices = [
  { value: 'gaming', label: 'Gaming', icon: I.Gamepad2, blurb: 'Masks OTPs, IP addresses and player identifiers while leaving scores, timers and HUD readouts alone.' },
  { value: 'work', label: 'Work', icon: I.Briefcase, blurb: 'Masks credentials, identity documents, payment data, call banners, faces and sensitive overlays.' },
  { value: 'studio', label: 'Content Studio', icon: I.SlidersHorizontal, blurb: 'Full manual control: every category, threshold, regex rule and policy file is editable.' },
] as const

const sourceChoices = [
  { value: 'webcam', label: 'Webcam', icon: I.Camera },
  { value: 'screen', label: 'Screen Capture', icon: I.Monitor },
  { value: 'mock', label: 'Demo Feed', icon: I.PlaySquare },
] as const

function LocalStatus() {
  const [offline, setOffline] = useState(false)
  const [cached, setCached] = useState(false)
  useEffect(() => {
    let active = true
    const update = () => setOffline(!navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    if (navigator.serviceWorker) void navigator.serviceWorker.ready.then(() => { if (active) setCached(true) })
    return () => {
      active = false
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return <span className={'status-pill' + (offline ? ' offline' : '')}
    title={cached ? 'App shell cached for offline use' : 'Registering the offline cache'}>
    {offline ? <I.WifiOff/> : <I.Shield/>}{offline ? 'Offline' : 'Offline Ready'}
  </span>
}

export function Studio() {
  const capture = useSource()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [mode, setMode] = useState<Preset>('gaming')
  const [policy, setPolicy] = useState<Policy>({ ...presets.gaming })
  const [style, setStyle] = useState<Style>('blur')
  const [delay, setDelay] = useState(1000)
  const [intensity, setIntensity] = useState(42)
  const [interval, setInterval] = useState(180)
  const [zones, setZones] = useState<Region[]>([])
  const [revealed, setRevealed] = useState<Set<string>>(new Set())
  const [popupUntil, setPopupUntil] = useState(0)
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [toast, setToast] = useState('')
  const [broadcasting, setBroadcasting] = useState(false)
  const nextZone = useRef(0)
  const seen = useRef(new Set<string>())
  const policyRef = useRef(policy)
  const broadcast = useRef<Window | null>(null)

  const settings: Settings = { policy, interval, intensity, preset: mode, delay, style, zones, revealed, popupUntil }
  const { stats, state, output, projector, aiActive, aiNote } = useMonitor(canvas, capture.source, capture.video, settings)

  const appendAudit = (action: AuditAction, label: string, nextMode: Preset = mode, nextSource: Source = capture.source) =>
    setAudit(previous => [...previous, auditEntry(action, label, nextMode, nextSource)].slice(-200))

  const lastSource = useRef(capture.source)
  useEffect(() => {
    setZones([])
    setRevealed(new Set())
    setPopupUntil(0)
    seen.current.clear()
    if (lastSource.current !== capture.source) {
      lastSource.current = capture.source
      setAudit(previous => [...previous, auditEntry('source changed', 'session', mode, capture.source)].slice(-200))
    }
  }, [capture.source]) // mode is intentionally read at the moment the source changes

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 4200)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    if (!popupUntil) return
    const timer = window.setTimeout(() => setPopupUntil(0), Math.max(0, popupUntil - performance.now()))
    return () => window.clearTimeout(timer)
  }, [popupUntil])

  useEffect(() => {
    const detectable = stats.regions.filter(region => region.label !== 'manual')
    const fresh = detectable.filter(region => !seen.current.has(region.id))
    seen.current = new Set(detectable.map(region => region.id))
    if (!fresh.length) return
    setAudit(previous => [...previous, ...fresh.map(region => auditEntry('detected', region.label, mode, capture.source))].slice(-200))
  }, [stats.regions, mode, capture.source])

  useEffect(() => () => {
    projector.current = null
    broadcast.current?.close()
  }, [projector])

  const chooseMode = (next: Preset) => {
    if (next === mode) return
    const nextPolicy = { ...presets[next] }
    setMode(next)
    policyRef.current = nextPolicy
    setPolicy(nextPolicy)
    setRevealed(new Set())
    seen.current.clear()
    appendAudit('policy changed', 'session', next)
    if (next === 'studio') setToast('Content Studio unlocked every category, threshold and rule.')
  }

  const changePolicy = (next: Policy) => {
    const previous = policyRef.current
    const structural = next.enabled.length !== previous.enabled.length
      || next.enabled.some(kind => !previous.enabled.includes(kind))
      || (['blacklist', 'whitelist', 'blacklistRegex', 'whitelistRegex'] as const)
        .some(list => (next[list] ?? []).join('\u0000') !== (previous[list] ?? []).join('\u0000'))
    policyRef.current = next
    setPolicy(next)
    if (structural) appendAudit('policy changed', 'session')
  }

  const changeSource = (next: Source) => {
    if (next === capture.source) return
    setZones([])
    setRevealed(new Set())
    setPopupUntil(0)
    seen.current.clear()
    void capture.select(next)
  }

  const toggleRegion = (region: Region) => {
    const reveal = !revealed.has(region.id)
    setRevealed(previous => {
      const next = new Set(previous)
      if (reveal) next.add(region.id)
      else next.delete(region.id)
      return next
    })
    appendAudit(reveal ? 'unblurred' : 'locked', region.label)
  }

  const addZone = (area: Rect) => {
    const id = 'manual-' + ++nextZone.current
    setZones(previous => [...previous, { ...area, id, label: 'manual' }])
    appendAudit('locked', 'manual')
  }

  const clearZones = () => {
    if (!zones.length) return
    setZones([])
    appendAudit('cleared', 'manual')
  }

  const toggleBuffer = () => setDelay(previous => previous > 0 ? 0 : 1000)

  const copySafeFrame = async () => {
    const frame = output.current
    if (!frame) { setToast('The safe output is still starting.'); return }
    try {
      const blob = await new Promise<Blob | null>(resolve => frame.toBlob(resolve, 'image/png'))
      if (!blob || !navigator.clipboard?.write) throw new Error('Clipboard images unavailable')
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      setToast('Safe frame copied to the clipboard.')
    } catch {
      setToast('Image clipboard access is unavailable here. Use Broadcast Output instead.')
    }
  }

  const openBroadcast = () => {
    if (broadcast.current && !broadcast.current.closed) { broadcast.current.focus(); return }
    const win = window.open('/output', 'airgap-broadcast', 'popup=yes,width=1024,height=620')
    if (!win) { setToast('Allow pop-ups to open the Broadcast Output window.'); return }
    broadcast.current = win
    let attached = false
    let attempts = 0
    const attach = () => {
      if (attached || win.closed || attempts++ > 100) return
      const stage = win.document.querySelector<HTMLCanvasElement>('canvas[data-airgap-output]')
      if (!stage) { window.setTimeout(attach, 120); return }
      attached = true
      stage.width = WIDTH
      stage.height = HEIGHT
      projector.current = stage
      setBroadcasting(true)
      win.postMessage({ type: 'airgap-output-live' }, window.location.origin)
      setToast('Broadcast Output is live in the new window.')
    }
    const onMessage = (event: MessageEvent) => {
      if (event.source !== win) return
      if ((event.data as { type?: string } | null)?.type === 'airgap-output-ready') attach()
    }
    window.addEventListener('message', onMessage)
    win.addEventListener('beforeunload', () => {
      window.removeEventListener('message', onMessage)
      if (projector.current === null) return
      projector.current = null
      broadcast.current = null
      setBroadcasting(false)
    })
    attach()
  }

  const downloadAudit = () => downloadJson('airgap-audit-log.json', audit)
  const activeMasks = stats.regions.filter(region => !revealed.has(region.id)).length

  return <>
    <header className="topbar"><div className="top-inner">
      <div className="brand">
        <span className="brand-mark"><I.Shield/></span>
        <span className="brand-title">AirGap <b>Shield</b></span>
        <LocalStatus/>
        <RouteSwitch active="studio"/>
      </div>
      <div className="header-center">
        <div className="source-switch" role="group" aria-label="Input source">
          {sourceChoices.map(({ value, label, icon: Icon }) =>
            <button key={value} aria-label={label} aria-pressed={capture.source === value} onClick={() => changeSource(value)}>
              <Icon/><span className="source-label">{label}</span>
            </button>)}
        </div>
      </div>
      <div className="header-right">
        <span className={'ai-pill' + (aiActive ? ' active' : '')} title={aiNote}>
          <I.BrainCircuit/>{aiActive ? 'On-Device AI Active' : 'Fallback: Rules/Demo'}
        </span>
        <div className="telemetry" aria-label="Live telemetry">
          <span><span className="telemetry-label">FPS</span><strong>{stats.fps}</strong></span>
          <span><span className="telemetry-label">Scan</span><strong>{stats.latency ? stats.latency.toFixed(1) : '—'}</strong><span className="telemetry-label">ms</span></span>
          <span className="masks-metric"><span className="telemetry-label">Masks</span><strong>{activeMasks}</strong></span>
        </div>
        <button aria-label={broadcasting ? 'Output Live' : 'Broadcast Output'} className={'broadcast-btn' + (broadcasting ? ' live' : '')} onClick={openBroadcast}>
          <I.Radio/><span className="broadcast-label">{broadcasting ? 'Output Live' : 'Broadcast Output'}</span>
        </button>
      </div>
    </div></header>
    <main className="workspace">
      {(capture.notice || toast) && <div role="status" className="notice"><I.CircleHelp/>{capture.notice || toast}</div>}
      <div className="studio-layout">
        <Monitor canvas={canvas} settings={settings} telemetry={stats} state={state} regions={stats.regions}
          toggle={toggleRegion} addZone={addZone} onStyle={setStyle} onBuffer={toggleBuffer}
          onClearZones={clearZones} onCopyFrame={() => void copySafeFrame()}/>
        <aside className="rail" aria-label="Protection controls">
          <section className="rail-card">
            <div className="rail-section">
              <div className="rail-title"><h2><I.SlidersHorizontal/>What are you using this for?</h2></div>
              <div className="mode-switcher" role="group" aria-label="Protection mode">
                {modeChoices.map(({ value, label, icon: Icon, blurb }) =>
                  <button key={value} className="mode-card" aria-pressed={mode === value} title={blurb} onClick={() => chooseMode(value)}>
                    <Icon/><span>{label}</span>
                  </button>)}
              </div>
              <p className="mode-blurb">{modeChoices.find(choice => choice.value === mode)?.blurb}</p>
              {mode === 'gaming' && capture.source === 'mock' && <div className="file-actions">
                <button onClick={() => setPopupUntil(performance.now() + 6000)}><I.BellRing/>{popupUntil ? 'Trigger OTP again' : 'Simulate OTP popup'}</button>
              </div>}
            </div>
          </section>
          <section className="rail-card">
            <PolicyControls preset={mode} policy={policy} change={changePolicy}
              intensity={intensity} setIntensity={setIntensity}
              interval={interval} setInterval={setInterval}
              delay={delay} setDelay={setDelay}/>
          </section>
          <RegionDrawer regions={stats.regions} revealed={revealed} audit={audit}
            toggle={toggleRegion} download={downloadAudit}/>
        </aside>
      </div>
      <p className="workspace-foot"><I.Shield/>Frames stay on this device. Raw secrets never enter the audit log.</p>
    </main>
  </>
}
