import { Fragment, useEffect, useRef, useState } from 'react'
import type { Rect, Region } from '../core/boxTracker'
import type { AuditAction, AuditEntry } from '../core/audit'
import { auditEntry } from '../core/audit'
import { studioPolicy, type Policy, type Preset } from '../core/policy'
import { hasRequiredVision } from '../core/broadcastCoverage'
import type { Settings, Source, Style } from '../store/session'
import { visionFaults } from '../workers/visionFault'
import { Monitor } from './Monitor'
import { PolicyControls, downloadJson } from './PolicyControls'
import { RegionDrawer } from './RegionDrawer'
import { useMonitor } from './useMonitor'
import { useSource } from './useSource'
import { RouteSwitch } from './RouteSwitch'
import { icons as I } from './icons'

const modeChoices = [
  { value: 'gaming', label: 'Gaming', icon: I.Gamepad2, blurb: 'Masks OTPs, IP addresses and player identifiers while leaving scores, timers and HUD readouts alone.' },
  { value: 'work', label: 'Work', icon: I.Briefcase, blurb: 'Masks credentials, identity fields, payment data and call banners. Enable Faces when needed.' },
  { value: 'studio', label: 'Content Studio', icon: I.SlidersHorizontal, blurb: 'Full manual control: every category, threshold, regex rule and policy file is editable.' },
] as const

const sourceChoices = [
  { value: 'webcam', label: 'Webcam', icon: I.Camera },
  { value: 'screen', label: 'Screen Capture', icon: I.Monitor },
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
    {offline ? <I.WifiOff/> : <I.Shield/>}{offline ? 'Offline' : cached ? 'Offline Ready' : 'Local'}
  </span>
}

export function Studio() {
  const capture = useSource()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [mode, setMode] = useState<Preset>('work')
  const [policy, setPolicy] = useState(() => studioPolicy('work'))
  const [style, setStyle] = useState<Style>('blur')
  const [delay, setDelay] = useState(1000)
  const [intensity, setIntensity] = useState(42)
  const [interval, setInterval] = useState(500)
  const [zones, setZones] = useState<Region[]>([])
  const [revealed, setRevealed] = useState<Set<string>>(new Set())
  const [overlay, setOverlay] = useState(false)
  const [caught, setCaught] = useState(0)
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [toast, setToast] = useState('')
  const [broadcasting, setBroadcasting] = useState(false)
  const [showVision, setShowVision] = useState(false)
  const nextZone = useRef(0)
  const seen = useRef(new Set<string>())
  const policyRef = useRef(policy)
  const broadcast = useRef<Window | null>(null)

  const settings: Settings = { policy, interval, intensity, preset: mode, delay, style, zones, revealed, overlay }
  const { stats, state, visible, getProtectedFrame, paintOutput, projector, vision, retryVision, lastCompleted, holdReason } =
    useMonitor(canvas, capture.source, capture.video, settings)

  const appendAudit = (action: AuditAction, label: string, nextMode: Preset = mode, nextSource: Source = capture.source) =>
    setAudit(previous => [...previous, auditEntry(action, label, nextMode, nextSource)].slice(-200))

  const lastSource = useRef(capture.source)
  useEffect(() => {
    setZones([])
    setRevealed(new Set())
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
  }, [toast, caught])

  useEffect(() => {
    const detectable = stats.regions.filter(region => region.label !== 'manual')
    const fresh = detectable.filter(region => !seen.current.has(region.id))
    seen.current = new Set(detectable.map(region => region.id))
    if (!fresh.length) return
    setCaught(value => value + 1)
    setToast(fresh.length + ' new region' + (fresh.length === 1 ? '' : 's') + ' detected in preview.')
    setAudit(previous => [...previous, ...fresh.map(region => auditEntry('detected', region.label, mode, capture.source))].slice(-200))
  }, [stats.regions])

  useEffect(() => () => {
    projector.current = null
    broadcast.current?.close()
  }, [projector])

  useEffect(() => {
    if (!broadcasting) return
    const timer = window.setInterval(() => {
      if (broadcast.current?.closed) {
        projector.current = null
        broadcast.current = null
        setBroadcasting(false)
      }
    }, 300)
    return () => window.clearInterval(timer)
  }, [broadcasting, projector])

  const chooseMode = (next: Preset) => {
    if (next === mode) return
    const nextPolicy = studioPolicy(next)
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
    setRevealed(new Set())
    if (structural) appendAudit('policy changed', 'session')
  }

  const changeSource = (next: Source) => {
    if (next === capture.source) return
    setZones([])
    setRevealed(new Set())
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
    const frame = getProtectedFrame()
    if (!frame) { setToast('Copy unavailable while broadcast is held.'); return }
    try {
      const blob = await new Promise<Blob | null>(resolve => frame.canvas.toBlob(resolve, 'image/png'))
      if (performance.now() >= frame.expires || getProtectedFrame()?.epoch !== frame.epoch) {
        setToast('The broadcast frame expired or changed.')
        return
      }
      if (!blob || !navigator.clipboard?.write) throw new Error('Clipboard images unavailable')
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      setToast('Protected broadcast frame copied.')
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
      if (attached) return
      if (win.closed || attempts++ > 100) {
        window.removeEventListener('message', onMessage)
        return
      }
      let stage: HTMLCanvasElement | null
      try { stage = win.document.querySelector<HTMLCanvasElement>('canvas[data-airgap-output]') }
      catch { window.removeEventListener('message', onMessage); return }
      if (!stage) { window.setTimeout(attach, 120); return }
      attached = true
      projector.current = stage
      paintOutput(stage)
      setBroadcasting(true)
      window.removeEventListener('message', onMessage)
      win.addEventListener('beforeunload', () => {
        projector.current = null
        broadcast.current = null
        setBroadcasting(false)
      }, { once: true })
      win.postMessage({ type: 'airgap-output-attached' }, window.location.origin)
      setToast('Broadcast window attached.')
    }
    const onMessage = (event: MessageEvent) => {
      if (event.source !== win || event.origin !== window.location.origin) return
      if ((event.data as { type?: string } | null)?.type === 'airgap-output-ready') attach()
    }
    window.addEventListener('message', onMessage)
    attach()
  }

  const downloadAudit = () => downloadJson('airgap-audit-log.json', audit)
  const activeMasks = stats.regions.filter(region => !revealed.has(region.id)).length
  const aiActive = vision.stage === 'ready' && hasRequiredVision(policy, vision.adapters)
  const visionStatus = aiActive ? 'Required models ready' : capture.source === 'idle' ? 'Choose a source'
    : !capture.video ? 'Waiting for capture' : vision.stage === 'starting' || vision.stage === 'inactive' ? 'Loading local models…' : 'Vision degraded'
  const workerStage = { inactive: 'Waiting for capture', starting: 'Starting worker and loading local adapters', ready: 'Initialization complete', stopped: 'Stopped' }
  const failure = vision.fault && visionFaults[vision.fault]
  const unsupported = policy.enabled.includes('nsfw-sensitive')

  return <>
    <header className="topbar studio-topbar"><div className="top-inner">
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
        <button className={'ai-pill' + (aiActive ? ' active' : '')} title="Vision diagnostics"
          aria-label={visionStatus + ' · Open vision diagnostics'} aria-expanded={showVision} aria-controls="studio-vision-diagnostics"
          onClick={() => setShowVision(value => !value)}>
          <I.BrainCircuit/><span>{visionStatus}</span>
        </button>
        <div className="telemetry" aria-label="Live telemetry">
          <span><span className="telemetry-label">Source FPS</span><strong>{stats.fps ?? '—'}</strong></span>
          <span><span className="telemetry-label">Scan</span><strong>{stats.latency ? stats.latency.toFixed(1) : '—'}</strong><span className="telemetry-label">ms</span></span>
          <span key={caught} className={'masks-metric' + (caught ? ' caught' : '')}><span className="telemetry-label">Masks</span><strong>{activeMasks}</strong></span>
        </div>
        <button aria-label="Broadcast Output" className={'broadcast-btn' + (broadcasting ? ' live' : '')} onClick={openBroadcast}>
          <I.Radio/><span className="broadcast-label">{broadcasting ? 'Output attached' : 'Broadcast Output'}</span>
        </button>
      </div>
    </div></header>
    <main className="workspace">
      {capture.notice && <div role="status" className="notice"><I.CircleHelp/>{capture.notice}</div>}
      {showVision && <section className="rail-card vision-panel" id="studio-vision-diagnostics" aria-labelledby="studio-vision-title">
        <h2 id="studio-vision-title">Vision diagnostics</h2>
        <dl>
          <dt>Worker</dt><dd>{workerStage[vision.stage]}</dd>
          {(['paddle', 'face'] as const).map(name => {
            const adapter = vision.adapters.find(item => item.name === name)
            const required = name === 'paddle' || policy.enabled.includes('face')
            const issue = adapter?.fault && visionFaults[adapter.fault]
            return <Fragment key={name}>
              <dt>{name === 'paddle' ? 'PaddleOCR' : 'BlazeFace'} ({required ? 'required' : 'optional'})</dt>
              <dd>{adapter ? adapter.ok ? 'Ready' : 'Failed' : vision.stage === 'starting' ? 'Loading' : 'Unavailable'}
                {adapter?.backend && <> · {adapter.backend}</>}
                {issue && <small>{issue.join(' · ')}</small>}
              </dd>
            </Fragment>
          })}
          <dt>Scheduling</dt><dd>{stats.scanning ? 'Scanning one capture snapshot' : vision.stage === 'ready'
            ? 'Waiting for the next eligible source frame' : 'Waiting for vision readiness'}</dd>
          <dt>Last completed scan</dt><dd>{lastCompleted ? `${new Date(lastCompleted).toLocaleTimeString()} · ${stats.latency.toFixed(1)} ms` : 'None yet'}</dd>
          <dt>Broadcast</dt><dd>{stats.output === 'protected' ? 'Showing a protected frame' : `Privacy hold · ${holdReason}`}</dd>
          {failure && <><dt>Failure</dt><dd>{failure.join(' · ')}</dd></>}
          {unsupported && <><dt>Policy</dt><dd>Sensitive content requires an adapter that is unavailable.</dd></>}
        </dl>
        {capture.video && <div className="vision-retry">
          <button className="dock-btn" disabled={vision.stage === 'starting'} onClick={retryVision}>Retry Vision</button>
          <small>Retry restarts local vision with WASM while broadcast holds.
            {unsupported && ' Disable Sensitive content to restore coverage with the available adapters.'}
            {vision.fault === 'worker-start' && ' If the worker still cannot load, close every app window and reopen while online.'}</small>
        </div>}
      </section>}
      <div className="studio-layout">
        <Monitor canvas={canvas} settings={settings} telemetry={stats} state={state} regions={visible}
          toggle={toggleRegion} addZone={addZone} onStyle={setStyle} onBuffer={toggleBuffer}
          onClearZones={clearZones} onCopyFrame={() => void copySafeFrame()}
          idle={capture.source === 'idle'} onStart={changeSource} onStop={() => changeSource('idle')} onOverlay={() => setOverlay(value => !value)}/>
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
            </div>
          </section>
          <section className="rail-card">
            <PolicyControls preset={mode} policy={policy} change={changePolicy}
              intensity={intensity} setIntensity={setIntensity}
              interval={interval} setInterval={setInterval}
              delay={delay} setDelay={setDelay} revealed={stats.regions.filter(r => revealed.has(r.id))} lock={toggleRegion}/>
          </section>
          <RegionDrawer regions={stats.regions} revealed={revealed} audit={audit}
            toggle={toggleRegion} download={downloadAudit}/>
        </aside>
      </div>
      <p className="workspace-foot"><I.Shield/>Frames stay on this device. Raw secrets never enter the audit log.</p>
    </main>
    {toast && <div key={caught} role="status" className="studio-toast"><I.Shield/>{toast}</div>}
  </>
}
