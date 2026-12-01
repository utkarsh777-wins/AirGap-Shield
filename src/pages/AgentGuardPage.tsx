import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type FormEvent } from 'react'
import type { Region } from '../core/boxTracker'
import { studioPolicy, type Policy, type Preset } from '../core/policy'
import {
  isRedactionCategory, redactionToken, sanitizeTextPayload,
  type RedactionCategory, type SanitizerAuditEntry,
} from '../core/sanitizer'
import { createSampleScreenshot } from '../core/sampleScreenshot'
import { downloadJson } from '../components/PolicyControls'
import { RouteSwitch } from '../components/RouteSwitch'
import { RedactedImage } from '../components/agent/RedactedImage'
import { scanImageBitmap } from '../components/agent/scanImage'
import { paintMask } from '../components/masks'
import { icons as I } from '../components/icons'
import { labels, type Style } from '../store/session'

type AgentAuditEntry = SanitizerAuditEntry & { surface: 'text' | 'image' }
interface LoadedImage { src: string; name: string }

const modeChoices = [
  { value: 'gaming', label: 'Gaming', icon: I.Gamepad2 },
  { value: 'work', label: 'Work', icon: I.Briefcase },
  { value: 'studio', label: 'Content Studio', icon: I.SlidersHorizontal },
] as const

const styleChoices = [
  { value: 'blur', label: 'Blur', icon: I.Blend },
  { value: 'pixelate', label: 'Pixelate', icon: I.Grid2X2 },
  { value: 'solid', label: 'Solid', icon: I.Square },
] as const

function agentPolicy(preset: Preset): Policy {
  const policy = studioPolicy(preset)
  return preset === 'work' ? { ...policy, enabled: [...policy.enabled, 'face'] } : policy
}

function categoryOf(label: string): RedactionCategory {
  return isRedactionCategory(label) ? label : 'custom'
}

function copyText(value: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value)
  return Promise.reject(new Error('Clipboard unavailable'))
}

export function AgentGuardPage() {
  const [preset, setPreset] = useState<Preset>('work')
  const [policy, setPolicy] = useState<Policy>(() => agentPolicy('work'))
  const [rawText, setRawText] = useState('')
  const [image, setImage] = useState<LoadedImage | null>(null)
  const [imageRegions, setImageRegions] = useState<Region[]>([])
  const [revealed, setRevealed] = useState<Set<string>>(new Set())
  const [scanTime, setScanTime] = useState(new Date().toISOString())
  const [style, setStyle] = useState<Style>('blur')
  const [intensity, setIntensity] = useState(58)
  const [imageReady, setImageReady] = useState(false)
  const [aiNote, setAiNote] = useState('Vision unavailable · paste text works immediately')
  const [scanning, setScanning] = useState(false)
  const [toast, setToast] = useState('')
  const [airplane, setAirplane] = useState(true)
  const [geminiKey, setGeminiKey] = useState('')
  const [agentResult, setAgentResult] = useState('')
  const [running, setRunning] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const scanSequence = useRef(0)
  const scanController = useRef<AbortController | null>(null)
  const exportRaster = useRef<HTMLCanvasElement | null>(null)

  const sanitized = useMemo(() => sanitizeTextPayload(rawText, policy), [rawText, policy])
  const imageAudit = useMemo<AgentAuditEntry[]>(() => imageRegions.map(region => {
    const category = categoryOf(region.label)
    return {
      time: scanTime, action: 'redacted', category,
      token: redactionToken(category), offset: 0, surface: 'image',
    }
  }), [imageRegions, scanTime])
  const audit = useMemo<AgentAuditEntry[]>(() => [
    ...sanitized.auditEntries.map(entry => ({ ...entry, surface: 'text' as const })),
    ...imageAudit,
  ], [sanitized.auditEntries, imageAudit])
  const activeMasks = imageRegions.filter(region => !revealed.has(region.id)).length
  const generatedAt = useMemo(() => new Date().toISOString(), [rawText, preset, image?.name, imageRegions.length])

  const payload = useMemo(() => ({
    schema: 'airgap.agent_guard.v1',
    generatedAt,
    mode: preset,
    policy: { preset, enabled: policy.enabled },
    image: image ? {
      state: scanning ? 'pending' : imageReady ? 'analyzed' : 'held',
      pixelsIncluded: false,
      detectedRegions: imageRegions.length,
    } : null,
    redactions: audit.map(entry => ({ category: entry.category, token: entry.token, surface: entry.surface })),
    audit: audit.map(entry => ({ time: entry.time, action: entry.action, category: entry.category, token: entry.token, surface: entry.surface })),
  }), [generatedAt, preset, policy.enabled, image, imageReady, scanning, imageRegions.length, audit])

  const payloadJson = useMemo(() => JSON.stringify(payload, null, 2), [payload])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 4200)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => () => {
    if (image?.src.startsWith('blob:')) URL.revokeObjectURL(image.src)
  }, [image])
  useEffect(() => () => {
    scanSequence.current++
    scanController.current?.abort()
    if (exportRaster.current) exportRaster.current.width = 0
  }, [])

  const choosePreset = (next: Preset) => {
    if (next === preset) return
    const nextPolicy = agentPolicy(next)
    setPreset(next)
    setPolicy(nextPolicy)
    setRevealed(new Set())
    if (image) void scanSource(image.src, nextPolicy)
    setToast('Policy switched to ' + (next === 'studio' ? 'Content Studio' : next) + '.')
  }

  const scanSource = async (src: string, scanPolicy = policy) => {
    const sequence = ++scanSequence.current
    scanController.current?.abort()
    const controller = new AbortController()
    scanController.current = controller
    if (exportRaster.current) exportRaster.current.width = 0
    exportRaster.current = null
    setImageReady(false)
    setImageRegions([])
    setScanning(true)
    setAiNote('Scanning locally…')
    let raster: HTMLCanvasElement | undefined
    try {
      const blob = await (await fetch(src, { signal: controller.signal })).blob()
      const decoded = await createImageBitmap(blob)
      try {
        if (sequence !== scanSequence.current) return
        const scale = Math.min(1, 1400 / Math.max(decoded.width, decoded.height))
        raster = document.createElement('canvas')
        raster.width = Math.max(1, Math.round(decoded.width * scale))
        raster.height = Math.max(1, Math.round(decoded.height * scale))
        const ctx = raster.getContext('2d', { alpha: false })
        if (!ctx) throw new Error('Image canvas unavailable')
        ctx.drawImage(decoded, 0, 0, raster.width, raster.height)
      } finally {
        decoded.close()
      }
      const result = await scanImageBitmap(await createImageBitmap(raster), scanPolicy, controller.signal)
      if (sequence !== scanSequence.current) return
      setImageRegions(result.regions)
      setRevealed(new Set())
      setScanTime(new Date().toISOString())
      setAiNote(result.note)
      if (result.opaqueMasks) {
        const ctx = raster.getContext('2d', { alpha: false })!
        const scratch = document.createElement('canvas')
        for (const region of result.opaqueMasks) paintMask(ctx, scratch, region, 'solid', 0)
        exportRaster.current = raster
        setImageReady(true)
      }
      setToast(result.note)
    } catch {
      if (sequence !== scanSequence.current) return
      setImageRegions([])
      setAiNote('Vision unavailable · image could not be decoded')
      setToast('The image could not be analyzed. Export held.')
    } finally {
      if (raster && raster !== exportRaster.current) raster.width = 0
      if (sequence === scanSequence.current) setScanning(false)
    }
  }

  const acceptFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setToast('Choose a PNG, JPG, WebP or other image file.')
      return
    }
    if (file.size > 20 * 1024 * 1024) {
      setToast('Choose an image smaller than 20 MiB.')
      return
    }
    const src = URL.createObjectURL(file)
    setImage({ src, name: file.name })
    setImageRegions([])
    setRevealed(new Set())
    void scanSource(src)
  }

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) acceptFile(file)
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    const file = event.dataTransfer.files[0]
    if (file) acceptFile(file)
  }

  const onPasteImage = (event: ClipboardEvent<HTMLDivElement>) => {
    const item = [...event.clipboardData.items].find(candidate => candidate.type.startsWith('image/'))
    if (!item) return
    const file = item.getAsFile()
    if (!file) return
    event.preventDefault()
    acceptFile(file)
  }

  const loadSample = () => {
    const sample = createSampleScreenshot()
    setImage({ src: sample.dataUrl, name: 'sample-id-credentials.png' })
    setImageRegions([])
    setRevealed(new Set())
    setRawText(sample.text)
    setScanTime(new Date().toISOString())
    void scanSource(sample.dataUrl)
  }

  const toggleRegion = (region: Region) => {
    setRevealed(previous => {
      const next = new Set(previous)
      if (next.has(region.id)) next.delete(region.id)
      else next.add(region.id)
      return next
    })
  }

  const downloadImage = async () => {
    const canvas = exportRaster.current
    if (!canvas) { setToast('Image export is held pending complete analysis.'); return }
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (canvas !== exportRaster.current) return
    if (!blob) { setToast('The safe image could not be encoded.'); return }
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'airgap-safe-screenshot.png'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setToast('Analyzed image downloaded with opaque masks.')
  }

  const copyImage = async () => {
    const canvas = exportRaster.current
    if (!canvas) { setToast('Image export is held pending complete analysis.'); return }
    try {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
      if (canvas !== exportRaster.current) return
      if (!blob || !navigator.clipboard?.write) throw new Error('Image clipboard unavailable')
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      setToast('Analyzed image copied with opaque masks.')
    } catch {
      setToast('Image clipboard access is unavailable here. Use Download Safe Image.')
    }
  }

  const copySanitized = async () => {
    try {
      await copyText(sanitized.sanitizedText)
      setToast('Redacted text copied.')
    } catch {
      setToast('Clipboard access is unavailable here.')
    }
  }

  const copyPayload = async () => {
    try {
      await copyText(payloadJson)
      setToast('Sanitized outbound payload copied.')
    } catch {
      setToast('Clipboard access is unavailable here.')
    }
  }

  const testWithGemini = async (event: FormEvent) => {
    event.preventDefault()
    if (airplane) {
      setAgentResult([
        'Local payload validation',
        '────────────────────────────',
        'Value-free payload accepted: ' + payloadJson.length + ' characters.',
        'Redaction tokens: ' + sanitized.detections.length + ' text · ' + imageRegions.length + ' image.',
        'Network requests issued: 0 (Airplane Mode)',
        '',
        'The JSON above is the exact payload a cloud agent would receive.',
      ].join('\n'))
      setToast('Offline agent check complete. Zero network requests.')
      return
    }
    if (!geminiKey.trim()) {
      setToast('Enter a Gemini API key or switch Airplane Mode on for the offline check.')
      return
    }
    setRunning(true)
    setAgentResult('')
    try {
      const { GoogleGenAI } = await import('@google/genai')
      const ai = new GoogleGenAI({ apiKey: geminiKey.trim() })
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: payloadJson,
      })
      setAgentResult(response.text || '(The model returned no text.)')
      setToast('Gemini responded to the sanitized payload.')
    } catch {
      setAgentResult('Gemini request failed.')
      setToast('The Gemini request failed.')
    } finally {
      setRunning(false)
    }
  }

  const downloadAudit = () => downloadJson('airgap-agent-audit.json', audit)

  return <>
    <header className="topbar agent-topbar"><div className="top-inner">
      <div className="brand">
        <span className="brand-mark"><I.Bot/></span>
        <span className="brand-title">Agent <b>Guard</b></span>
        <span className="status-pill"><I.Shield/>PS 09 Lite</span>
        <RouteSwitch active="agent"/>
      </div>
      <div className="header-center">
        <span className="agent-header-title"><I.ScanText/>Browser-agent handoff sanitizer</span>
      </div>
      <div className="header-right">
        <div className="telemetry" aria-label="Agent Guard telemetry">
          <span><span className="telemetry-label">Tokens</span><strong>{sanitized.detections.length}</strong></span>
          <span><span className="telemetry-label">Masks</span><strong>{activeMasks}</strong></span>
          <span className="masks-metric"><span className="telemetry-label">Net</span><strong>{airplane ? '0' : 'ON'}</strong></span>
        </div>
        <span className={'ai-pill' + (imageReady ? ' active' : '')} title={aiNote}>
          <I.BrainCircuit/>{imageReady ? 'Image analyzed' : scanning ? 'Scanning image' : image ? 'Image export held' : 'Vision unavailable'}
        </span>
      </div>
    </div></header>

    <main className="workspace agent-workspace">
      {toast && <div role="status" className="notice"><I.CircleHelp/>{toast}</div>}
      <div className="agent-layout">
        <div className="agent-main">
          <section className="rail-card agent-card">
            <div className="rail-section">
              <div className="agent-intro">
                <div>
                  <h1>Sanitize before the agent leaves the browser</h1>
                  <p>Upload a screenshot or paste page text. Review for missed content before sharing.</p>
                </div>
                <span className="agent-intro-mark"><I.ShieldCheck/></span>
              </div>
              <div className="agent-policy-tabs" role="group" aria-label="Agent Guard policy">
                {modeChoices.map(({ value, label, icon: Icon }) =>
                  <button key={value} aria-pressed={preset === value} onClick={() => choosePreset(value)}>
                    <Icon/><span>{label}</span>
                  </button>)}
              </div>
            </div>
            <div className="agent-input-grid">
              <div className="agent-dropzone" tabIndex={0} onPaste={onPasteImage} onDrop={onDrop}
                onDragOver={event => event.preventDefault()}
                onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') fileInput.current?.click() }}>
                <I.ImageUp/>
                <strong>Drop, paste or choose a screenshot</strong>
                <span>Focus here and press Ctrl+V to paste a screenshot.</span>
                <div className="file-actions">
                  <button type="button" onClick={() => fileInput.current?.click()}><I.Upload/>Choose image</button>
                  <button type="button" onClick={loadSample}><I.Sparkles/>Load Test Case</button>
                </div>
                {image && <span className="agent-file-name"><I.ImageDown/>{image.name}</span>}
                <input ref={fileInput} hidden type="file" accept="image/*" aria-label="Upload screenshot" onChange={onFile}/>
              </div>
              <div className="agent-text-input">
                <label htmlFor="agent-raw-text">Raw DOM / page text</label>
                <textarea id="agent-raw-text" value={rawText} spellCheck={false}
                  placeholder="Paste the page text your browser agent is about to send…"
                  onChange={event => setRawText(event.target.value)}/>
                <div className="file-actions">
                  <button type="button" onClick={() => setRawText('')}><I.Trash2/>Clear text</button>
                </div>
              </div>
            </div>
          </section>

          <section className="rail-card agent-card">
            <div className="rail-section">
              <div className="rail-title">
                <h2><I.Shield/>Sanitized output</h2>
                <span>{sanitized.detections.length} text · {activeMasks} image mask{activeMasks === 1 ? '' : 's'}</span>
              </div>
              <div className="agent-output-grid">
                <div className="agent-image-panel">
                  {image
                    ? <RedactedImage src={image.src} regions={imageRegions} revealed={revealed}
                      style={style} intensity={intensity} canvasRef={preview}/>
                    : <div className="agent-empty"><I.ImageUp/><span>No screenshot loaded</span><small>Upload, paste or drop a screenshot to begin.</small></div>}
                  {scanning && <div className="agent-scanning" role="status"><I.BrainCircuit/>On-device OCR running…</div>}
                  <div className="agent-image-tools">
                    <div className="dock-group" role="group" aria-label="Mask style">
                      {styleChoices.map(({ value, label, icon: Icon }) =>
                        <button key={value} className="dock-btn" aria-pressed={style === value}
                          onClick={() => setStyle(value)}><Icon/><span>{label}</span></button>)}
                    </div>
                    <div className="file-actions">
                      <button type="button" disabled={!imageReady} onClick={() => void downloadImage()}><I.Download/>Download Safe Image</button>
                      <button type="button" disabled={!imageReady} onClick={() => void copyImage()}><I.Copy/>Copy Safe Image</button>
                      {image && <button type="button" onClick={() => void scanSource(image.src)} disabled={scanning}><I.Scan/>Rescan</button>}
                    </div>
                  </div>
                </div>
                <div className="agent-text-panel">
                  <div className="agent-output-label">
                    <span>Redacted text</span>
                    <button type="button" onClick={() => void copySanitized()}><I.Copy/>Copy</button>
                  </div>
                  <pre className="agent-redacted-text">{sanitized.sanitizedText || 'No page text yet.'}</pre>
                  <div className="chips" aria-label="Detected text categories">
                    {sanitized.detections.map((detection, index) =>
                      <span className="chip" key={detection.token + index}>
                        <code>{labels[detection.category] ?? detection.category}</code><span className="chip-token">{detection.token}</span>
                      </span>)}
                    {!sanitized.detections.length && <span className="empty">No text secrets detected.</span>}
                  </div>
                </div>
              </div>
            </div>
            <div className="rail-section">
              <div className="rail-title">
                <h3><I.Scan/>Detected regions &amp; redaction audit</h3>
                <span>{audit.length} entries</span>
              </div>
              <div className="region-list">
                {imageRegions.map(region =>
                  <button key={region.id} className={'region' + (revealed.has(region.id) ? ' revealed' : '')}
                    onClick={() => toggleRegion(region)}>
                    {revealed.has(region.id) ? <I.Unlock/> : <I.Lock/>}
                    {labels[region.label] ?? region.label}
                  </button>)}
                {!imageRegions.length && <span className="empty">No image regions yet.</span>}
              </div>
              <div className="audit-log agent-audit-log" aria-label="Redaction audit log">
                {audit.slice(-40).reverse().map((entry, index) =>
                  <div className="audit-entry" key={entry.time + entry.token + index}>
                    <time>{entry.time.slice(11, 19)}</time>
                    <span><strong>{entry.surface}</strong> · {entry.token}</span>
                  </div>)}
                {!audit.length && <span className="empty">The audit log will list categories and tokens only.</span>}
              </div>
              <div className="drawer-actions">
                <button type="button" className="ghost-btn" onClick={downloadAudit}><I.Download/>Download Audit JSON</button>
              </div>
            </div>
          </section>
        </div>

        <aside className="rail agent-rail" aria-label="Outbound payload">
          <section className="rail-card">
            <div className="rail-section">
              <div className="rail-title"><h2><I.FileJson/>Outbound payload</h2><span>sanitized only</span></div>
              <p className="agent-note">The optional Gemini request sends this value-free report. Review and copy the redacted page text separately.</p>
              <pre className="agent-json" aria-label="Sanitized outbound JSON payload">{payloadJson}</pre>
              <div className="file-actions">
                <button type="button" className="ghost-btn" onClick={() => void copyPayload()}><I.Copy/>Copy payload</button>
              </div>
            </div>
            <div className="rail-section">
              <div className="rail-title"><h3><I.Plane/>Gemini handoff test</h3><span>{airplane ? 'offline' : 'network on'}</span></div>
              <label className="agent-toggle">
                <input type="checkbox" checked={airplane} onChange={event => setAirplane(event.target.checked)}/>
                <span><strong>Airplane Mode</strong><small>Validate sanitized payload locally</small></span>
              </label>
              {!airplane && <input className="agent-key" type="password" value={geminiKey} autoComplete="off"
                placeholder="Gemini API key (memory only)" aria-label="Gemini API key"
                onChange={event => setGeminiKey(event.target.value)}/>}
              <form onSubmit={testWithGemini}>
                <button type="submit" className="broadcast-btn agent-test-btn" disabled={running}>
                  <I.Send/>{running ? 'Testing…' : airplane ? 'Validate Payload Locally' : 'Test Payload with Gemini'}
                </button>
              </form>
              <p className="agent-note">{airplane
                ? 'Local validation is on. No cloud request is sent.'
                : 'Press the button to send the report above to Gemini.'}</p>
              {agentResult && <pre className="agent-agent-result" aria-live="polite">{agentResult}</pre>}
            </div>
          </section>
        </aside>
      </div>
      <p className="workspace-foot"><I.Shield/>Agent Guard never stores raw secrets or your API key. Screenshots and OCR stay on this device.</p>
    </main>
  </>
}
