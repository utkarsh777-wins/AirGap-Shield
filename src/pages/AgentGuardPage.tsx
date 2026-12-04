import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type FormEvent } from 'react'
import { auditEntry, auditLog, type ActionAuditEntry } from '../core/audit'
import { Detokenizer } from '../core/detokenizer'
import { GhostVault, webOrigin } from '../core/ghostVault'
import type { ImageRegion } from '../core/imageRegion'
import { defaultAgentPolicy, type AgentPolicy } from '../core/policy'
import { sanitizeTextPayload } from '../core/sanitizer'
import { createSampleScreenshot } from '../core/sampleScreenshot'
import { PolicyControls, downloadJson } from '../components/PolicyControls'
import { ThemeToggle } from '../components/ThemeToggle'
import { AgentActions } from '../components/agent/AgentActions'
import { RedactedImage } from '../components/agent/RedactedImage'
import { ImageScanClient } from '../components/agent/scanImage'
import { paintMask } from '../components/masks'
import { icons as I } from '../components/icons'
import { labels } from '../components/categoryLabels'

interface LoadedImage { input: Blob | HTMLCanvasElement; name: string }
interface AnalyzedImage { raster: HTMLCanvasElement; regions: ImageRegion[]; time: Date }

const styleChoices = [
  { value: 'blur', label: 'Blur', icon: I.Blend },
  { value: 'pixelate', label: 'Pixelate', icon: I.Grid2X2 },
  { value: 'solid', label: 'Solid', icon: I.Square },
] as const

function copyText(value: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value)
  return Promise.reject(new Error('Clipboard unavailable'))
}

export function AgentGuardPage() {
  const [policy, setPolicy] = useState<AgentPolicy>(defaultAgentPolicy)
  const [rawText, setRawText] = useState('')
  const [sourceDraft, setSourceDraft] = useState('')
  const [sourceOrigin, setSourceOrigin] = useState('')
  const [{ vault, detokenizer }] = useState(() => {
    const vault = new GhostVault()
    return { vault, detokenizer: new Detokenizer(vault) }
  })
  const [sanitized, setSanitized] = useState(() => sanitizeTextPayload('', defaultAgentPolicy))
  const [actionAudit, setActionAudit] = useState<ActionAuditEntry[]>([])
  const [image, setImage] = useState<LoadedImage | null>(null)
  const [analysis, setAnalysis] = useState<AnalyzedImage | null>(null)
  const [revealed, setRevealed] = useState<Set<string>>(new Set())
  const [aiNote, setAiNote] = useState('Vision loads when you add an image')
  const [scanning, setScanning] = useState(false)
  const [toast, setToast] = useState('')
  const [airplane, setAirplane] = useState(true)
  const [geminiKey, setGeminiKey] = useState('')
  const [agentResult, setAgentResult] = useState('')
  const [running, setRunning] = useState(false)
  const [imageScanner] = useState(() => new ImageScanClient())
  const fileInput = useRef<HTMLInputElement>(null)
  const scanSequence = useRef(0)
  const scanController = useRef<AbortController | null>(null)
  const exportRaster = useRef<HTMLCanvasElement | null>(null)
  const previewRaster = useRef<HTMLCanvasElement | null>(null)

  const imageRegions = analysis?.regions ?? []
  const audit = useMemo(() => auditLog([
    ...sanitized.auditEntries,
    ...(analysis?.regions.map(region => auditEntry(region.label, 'image', analysis.time)) ?? []),
    ...actionAudit,
  ]), [sanitized.auditEntries, analysis, actionAudit])
  const activeMasks = imageRegions.filter(region => !revealed.has(region.id)).length

  const payload = useMemo(() => ({
    schema: 'xcrypt.agent.payload.v1',
    generatedAt: new Date().toISOString(),
    policy: { enabled: policy.enabled, blurFaces: policy.blurFaces, redactionMode: policy.redactionMode ?? 'strip' },
    image: image ? {
      state: scanning ? 'pending' : analysis ? 'analyzed' : 'held',
      pixelsIncluded: false,
      detectedRegions: analysis?.regions.length ?? 0,
    } : null,
    redactions: audit.entries.filter(entry => entry.action === 'redacted')
      .map(({ category, token, surface }) => ({ category, token, surface })),
    audit: audit.entries,
  }), [policy.enabled, policy.blurFaces, policy.redactionMode, image, analysis, scanning, audit])

  const payloadJson = useMemo(() => JSON.stringify(payload, null, 2), [payload])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 4200)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => () => {
    scanSequence.current++
    scanController.current?.abort()
    imageScanner.dispose()
    detokenizer.cancelPending()
    vault.revokeAll()
    if (exportRaster.current) exportRaster.current.width = 0
    if (previewRaster.current) previewRaster.current.width = 0
  }, [detokenizer, imageScanner, vault])

  const scanSource = async (input: LoadedImage['input'], scanPolicy = policy) => {
    const sequence = ++scanSequence.current
    scanController.current?.abort()
    const controller = new AbortController()
    scanController.current = controller
    if (exportRaster.current) exportRaster.current.width = 0
    if (previewRaster.current) previewRaster.current.width = 0
    exportRaster.current = null
    previewRaster.current = null
    setAnalysis(null)
    setRevealed(new Set())
    setScanning(true)
    setAiNote('Scanning locally…')
    let raster: HTMLCanvasElement | undefined
    let output: HTMLCanvasElement | undefined
    try {
      const decoded = await createImageBitmap(input)
      try {
        if (sequence !== scanSequence.current) return
        raster = document.createElement('canvas')
        raster.width = decoded.width
        raster.height = decoded.height
        const ctx = raster.getContext('2d', { alpha: false })
        if (!ctx) throw new Error('Image canvas unavailable')
        ctx.drawImage(decoded, 0, 0, raster.width, raster.height)
      } finally {
        decoded.close()
      }
      const result = await imageScanner.scan(await createImageBitmap(raster), scanPolicy, controller.signal)
      if (sequence !== scanSequence.current) return
      if (result.complete) {
        output = document.createElement('canvas')
        output.width = raster.width
        output.height = raster.height
        const ctx = output.getContext('2d', { alpha: false })
        if (!ctx) throw new Error('Export canvas unavailable')
        ctx.drawImage(raster, 0, 0)
        const scratch = document.createElement('canvas')
        for (const region of result.regions) paintMask(ctx, scratch, region, 'solid')
        exportRaster.current = output
        previewRaster.current = raster
        setAnalysis({ raster, regions: result.regions, time: new Date() })
      }
      setAiNote(result.note)
      setToast(result.note)
    } catch {
      if (sequence !== scanSequence.current) return
      setAiNote('Image processing unavailable')
      setToast('The image could not be processed. Export held.')
    } finally {
      if (raster && raster !== previewRaster.current) raster.width = 0
      if (output && output !== exportRaster.current) output.width = 0
      if (sequence === scanSequence.current) setScanning(false)
    }
  }

  const updateText = (text: string, nextPolicy = policy, nextOrigin = sourceOrigin) => {
    setRawText(text)
    setSanitized(sanitizeTextPayload(text, nextPolicy, new Date(), { vault, sourceOrigin: nextOrigin || undefined }))
  }

  const changePolicy = (next: AgentPolicy) => {
    setPolicy(next)
    updateText(rawText, next)
    if (image && (policy.enabled !== next.enabled || policy.blurFaces !== next.blurFaces
      || policy.confidenceThreshold !== next.confidenceThreshold || policy.entropyThreshold !== next.entropyThreshold
      || policy.blocklist !== next.blocklist || policy.blocklistRegex !== next.blocklistRegex
      || policy.allowlist !== next.allowlist || policy.allowlistRegex !== next.allowlistRegex)) void scanSource(image.input, next)
  }

  const bindSource = (event: FormEvent) => {
    event.preventDefault()
    const origin = webOrigin(sourceDraft.trim())
    if (sourceDraft.trim() && !origin) {
      setToast('Enter a valid HTTP or HTTPS source origin.')
      return
    }
    setSourceOrigin(origin ?? '')
    setSourceDraft(origin ?? '')
    updateText(rawText, policy, origin ?? '')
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
    setImage({ input: file, name: file.name })
    void scanSource(file)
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
    setImage({ input: sample.canvas, name: 'sample-id-credentials.png' })
    const sampleOrigin = 'https://checkout.example.test'
    updateText(sample.text, policy, sampleOrigin)
    setSourceOrigin(sampleOrigin)
    setSourceDraft(sampleOrigin)
    void scanSource(sample.canvas)
  }

  const toggleRegion = (region: ImageRegion) => {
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
    link.download = 'xcrypt-safe-screenshot.png'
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
      setAgentResult(detokenizer.scrubResponse(response.text || '(The model returned no text.)'))
      setToast('Gemini responded to the sanitized payload.')
    } catch {
      setAgentResult('Gemini request failed.')
      setToast('The Gemini request failed.')
    } finally {
      setRunning(false)
    }
  }

  const downloadAudit = () => downloadJson('xcrypt-agent-audit.json', audit)

  return <>
    <header className="topbar"><div className="top-inner">
      <div className="brand">
        <span className="brand-mark"><I.Bot/></span>
        <span className="brand-title">XCrypt <b>Agent</b></span>
      </div>
      <div className="header-right">
        <div className="telemetry" aria-label="Redaction counts">
          <span><span className="telemetry-label">Tokens</span><strong>{sanitized.detections.length}</strong></span>
          <span><span className="telemetry-label">Masks</span><strong>{activeMasks}</strong></span>
        </div>
        <span className={'ai-pill' + (analysis ? ' active' : '')} title={aiNote}>
          <I.BrainCircuit/>{analysis ? 'Image analyzed' : scanning ? 'Scanning image' : image ? 'Image export held' : 'Ready to scan'}
        </span>
        <ThemeToggle/>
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
                  <h1>Redact screenshots and page text</h1>
                  <p>Upload a screenshot or paste page text. Review for missed content before sharing.</p>
                </div>
                <span className="agent-intro-mark"><I.ShieldCheck/></span>
              </div>
            </div>
            <div className="agent-input-grid">
              <div className="agent-dropzone" tabIndex={0} onPaste={onPasteImage} onDrop={onDrop}
                onDragOver={event => event.preventDefault()}
                onKeyDown={event => {
                  if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
                  event.preventDefault()
                  fileInput.current?.click()
                }}>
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
                  onChange={event => updateText(event.target.value)} autoComplete="off"/>
                <div className="file-actions">
                  <button type="button" onClick={() => updateText('')}><I.Trash2/>Clear text</button>
                </div>
                {policy.redactionMode === 'ghost' && <form className="ghost-form" onSubmit={bindSource}>
                  <label className="ghost-field">Page text source origin
                    <input value={sourceDraft} onChange={event => setSourceDraft(event.target.value)}
                      placeholder="https://checkout.example.test"/>
                  </label>
                  <div className="file-actions"><button type="submit">Set source origin</button></div>
                  <p className="agent-note">{sourceOrigin ? 'Current source ' + sourceOrigin : 'Set a source origin to make new handles eligible for release.'}</p>
                </form>}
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
                  {analysis
                    ? <RedactedImage raster={analysis.raster} regions={analysis.regions} revealed={revealed} style={policy.maskStyle}/>
                    : <div className="agent-empty">
                        <I.ImageUp/>
                        {scanning ? <span role="status">On-device vision running…</span>
                          : image ? <span>{aiNote}</span>
                            : <span>No screenshot loaded</span>}
                      </div>}
                  <div className="agent-image-tools">
                    <div className="mask-styles" role="group" aria-label="Preview mask style">
                      {styleChoices.map(({ value, label, icon: Icon }) =>
                        <button key={value} className="mask-style" aria-pressed={policy.maskStyle === value}
                          onClick={() => setPolicy({ ...policy, maskStyle: value })}><Icon/><span>{label}</span></button>)}
                    </div>
                    <div className="file-actions">
                      <button type="button" disabled={!analysis} onClick={() => void downloadImage()}><I.Download/>Download Safe Image</button>
                      <button type="button" disabled={!analysis} onClick={() => void copyImage()}><I.Copy/>Copy Safe Image</button>
                      {image && <button type="button" onClick={() => void scanSource(image.input)} disabled={scanning}><I.Scan/>Rescan</button>}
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
                        <code>{labels[detection.category]}</code><span className="chip-token">{detection.token}</span>
                      </span>)}
                    {!sanitized.detections.length && <span className="empty">No text secrets detected.</span>}
                  </div>
                </div>
              </div>
            </div>
            <div className="rail-section">
              <div className="rail-title">
                <h3><I.Scan/>Detected regions &amp; redaction audit</h3>
                <span>{audit.entries.length} entries</span>
              </div>
              <div className="region-list">
                {imageRegions.map(region => region.label === 'unreadable'
                  ? <span key={region.id} className="region"><I.Lock/>{labels[region.label]}</span>
                  : <button key={region.id} className={'region' + (revealed.has(region.id) ? ' revealed' : '')}
                      aria-pressed={revealed.has(region.id)} onClick={() => toggleRegion(region)}>
                      {revealed.has(region.id) ? <I.Unlock/> : <I.Lock/>}
                      {revealed.has(region.id) ? 'Revealed' : 'Masked'} · {labels[region.label]}
                    </button>)}
                {!imageRegions.length && <span className="empty">No image regions yet.</span>}
              </div>
              <div className="audit-log agent-audit-log" aria-label="Redaction audit log">
                {audit.entries.slice(-40).reverse().map((entry, index) =>
                  <div className="audit-entry" key={entry.time + entry.token + index}>
                    <time>{entry.time.slice(11, 19)}</time>
                    <span><strong>{entry.surface === 'action' ? entry.action.replaceAll('_', ' ') : entry.surface}</strong> · {entry.token}</span>
                  </div>)}
                {!audit.entries.length && <span className="empty">The audit log will list categories and tokens only.</span>}
              </div>
              <div className="drawer-actions">
                <button type="button" className="ghost-btn" onClick={downloadAudit}><I.Download/>Download Audit JSON</button>
              </div>
            </div>
          </section>
          <AgentActions vault={vault} detokenizer={detokenizer} detections={sanitized.detections}
            onAudit={entries => { if (entries.length) setActionAudit(previous => [...previous, ...entries].slice(-1000)) }}/>
        </div>

        <aside className="rail" aria-label="Policy and outbound payload">
          <PolicyControls policy={policy} change={changePolicy}/>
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
                <button type="submit" className="agent-test-btn" disabled={running}>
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
      <p className="workspace-foot"><I.Shield/>Screenshots, OCR text and policy edits stay on this device.</p>
    </main>
  </>
}
