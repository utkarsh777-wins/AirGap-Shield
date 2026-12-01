import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const origin = new URL(process.env.XCRYPT_ORIGIN || 'http://127.0.0.1:4173').origin
const channel = process.env.XCRYPT_BROWSER || 'chrome'
const duration = Number(process.env.XCRYPT_DURATION || 6000)
const repeats = Number(process.env.XCRYPT_RUNS || 3)
const attachedOnly = process.argv.includes('--moving-output-only')
const cases = [
  ['webcam', 30, false, false], ['webcam', 30, true, false],
  ['screen', 30, false, false], ['screen', 30, true, false],
  ['webcam', 9, true, true], ['screen', 30, true, true],
]

function instrument({ source, fps, stationary }) {
  const metrics = window.pipelineMetrics = {
    source: 0, callbacks: 0, presented: 0, preview: 0, samples: 0, program: 0, transfers: 0,
    shieldPaints: 0, shieldMs: 0, shieldSince: performance.now(), surfaces: 0, longTasks: 0, longTaskMs: 0,
    sampleAges: [], projectMs: [], captureToOutput: [], heldTicks: 0, outputTicks: 0,
  }
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) { metrics.longTasks++; metrics.longTaskMs += entry.duration }
  }).observe({ type: 'longtask' })
  const canvases = new WeakSet()
  const programs = new WeakSet()
  const draw = CanvasRenderingContext2D.prototype.drawImage
  CanvasRenderingContext2D.prototype.drawImage = function (input, ...args) {
    if (!canvases.has(this.canvas)) { canvases.add(this.canvas); metrics.surfaces++ }
    const projection = this.canvas.matches('[data-airgap-output]')
    const started = projection ? performance.now() : 0
    const result = draw.call(this, input, ...args)
    if (projection) {
      metrics.transfers++
      metrics.projectMs.push(performance.now() - started)
      if (metrics.shieldSince !== null) metrics.shieldMs += started - metrics.shieldSince
      metrics.shieldSince = null
    }
    else if (input instanceof HTMLVideoElement) {
      if (this.canvas.parentElement?.classList.contains('viewport')) metrics.preview++
      else metrics.samples++
    } else if (programs.has(this.canvas)) metrics.program++
    return result
  }
  const fill = CanvasRenderingContext2D.prototype.fillRect
  CanvasRenderingContext2D.prototype.fillRect = function (...args) {
    if (this.canvas.matches('[data-airgap-output]') && this.fillStyle === '#090b0e') {
      metrics.shieldPaints++
      metrics.shieldSince ??= performance.now()
    }
    if (!this.canvas.isConnected && this.fillStyle === '#090b0e' && this.canvas.width === 960 && args[2] === 960) programs.add(this.canvas)
    return fill.apply(this, args)
  }
  const rVFC = HTMLVideoElement.prototype.requestVideoFrameCallback
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
    return rVFC.call(this, (now, metadata) => {
      metrics.callbacks++
      metrics.presented = metadata.presentedFrames
      callback(now, metadata)
    })
  }
  const post = Worker.prototype.postMessage
  Worker.prototype.postMessage = function (request, ...args) {
    if (request.type === 'SCAN_FRAME') metrics.sampleAges.push(performance.now() - request.frame.timestamp)
    return post.call(this, request, ...args)
  }
  const capture = async () => {
    const canvas = document.createElement('canvas')
    canvas.width = source === 'screen' ? 1920 : 1280
    canvas.height = canvas.width * 9 / 16
    const ctx = canvas.getContext('2d', { alpha: false })
    const dim = fps === 9
    const stream = canvas.captureStream(0)
    const [track] = stream.getVideoTracks()
    const { width, height, aspectRatio, frameRate, resizeMode } = track.getSettings()
    metrics.settings = { width, height, aspectRatio, frameRate, resizeMode }
    const paint = () => {
      const n = stationary ? 0 : ++metrics.source
      if (stationary) metrics.source++
      ctx.fillStyle = dim ? '#575953' : '#e2e8ef'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = dim ? '#3b403c' : '#151922'
      ctx.font = '28px monospace'
      const y = 170 + n % 85
      ctx.fillText('Endpoint: 198.51.100.27', 150, y)
      ctx.fillText('OTP: 364851', 150, y + 50)
      ctx.fillStyle = '#0149b9'
      ctx.fillRect(40 + n % 100, 25, 20, 18)
      track.requestFrame()
    }
    paint()
    const timer = setInterval(() => track.readyState === 'live' ? paint() : clearInterval(timer), 1000 / fps)
    return stream
  }
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = navigator.mediaDevices.getDisplayMedia = capture
}

function watchOutput() {
  const stage = document.querySelector('[data-airgap-output]')
  let previous = 0
  const observer = new MutationObserver(() => {
    const expires = Number(stage.dataset.protectedUntil)
    if (expires && expires !== previous) window.pipelineMetrics.captureToOutput.push(performance.timeOrigin + performance.now() - expires + 5000)
    previous = expires
  })
  observer.observe(stage, { attributes: true, attributeFilter: ['data-protected-until'] })
  let lastPresented = 0
  const presentation = () => {
    const version = Number(stage.dataset.protectedUntil) || 0
    if (version > performance.timeOrigin + performance.now()) {
      window.pipelineMetrics.outputTicks++
      if (lastPresented === version) window.pipelineMetrics.heldTicks++
    }
    lastPresented = version
    requestAnimationFrame(presentation)
  }
  requestAnimationFrame(presentation)
}

function projectionMetrics() {
  const metrics = structuredClone(window.pipelineMetrics)
  if (metrics.shieldSince !== null) metrics.shieldMs += performance.now() - metrics.shieldSince
  return metrics
}

const percentile = (values, q) => values.length ? +[...values].sort((a, b) => a - b)[Math.ceil(q * values.length) - 1].toFixed(2) : null
const browser = await chromium.launch({ channel, headless: true, args: [
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  ...(process.argv.includes('--force-wasm') ? ['--disable-webgpu'] : []),
] })
try {
  const samples = []
  for (const [source, targetFps, attach, stationary] of cases) {
    if (attachedOnly && (!attach || stationary)) continue
    for (let run = 0; run < repeats; run++) {
      const context = await browser.newContext({ serviceWorkers: 'block' })
      const errors = []
      context.on('request', request => {
        const url = new URL(request.url())
        if (url.protocol.startsWith('http') && url.origin !== origin) errors.push(url.origin)
      })
      context.on('page', page => page.on('pageerror', error => errors.push(error.message)))
      try {
        await context.addInitScript(instrument, { source, fps: targetFps, stationary })
        const page = await context.newPage()
        await page.goto(origin + '/studio')
        let popup
        if (attach) {
          const event = page.waitForEvent('popup')
          await page.getByRole('button', { name: 'Broadcast Output' }).click()
          popup = await event
          await popup.getByLabel('AirGap Shield sanitized broadcast output').waitFor()
          await popup.evaluate(watchOutput)
        }
        await page.getByRole('button', { name: source === 'screen' ? 'Share Screen' : 'Start Webcam' }).click()
        await page.waitForFunction(() => window.pipelineMetrics.sampleAges.length > 0)
        const previous = await popup?.evaluate(projectionMetrics)
        const stats = await page.evaluate(async ms => {
          const metrics = window.pipelineMetrics
          const before = structuredClone(metrics)
          const started = performance.now()
          await new Promise(resolve => setTimeout(resolve, ms))
          const elapsed = performance.now() - started
          const delta = key => metrics[key] - before[key]
          const perSecond = key => +(delta(key) * 1000 / elapsed).toFixed(2)
          return {
            settings: metrics.settings, sourceFps: perSecond('presented'), fixtureFps: perSecond('source'),
            droppedCallbacks: delta('presented') - delta('callbacks'), previewFps: perSecond('preview'),
            sampleHz: perSecond('samples'), releaseHz: perSecond('program'), elapsed,
            canvasCount: metrics.surfaces,
            longTasks: delta('longTasks'), longTaskMs: Math.round(delta('longTaskMs')),
            sampleAges: metrics.sampleAges.slice(before.sampleAges.length),
          }
        }, duration)
        const { sampleAges, elapsed, ...counts } = stats
        const result = await popup?.evaluate(projectionMetrics)
        const projectMs = result?.projectMs.slice(previous.projectMs.length) ?? []
        const captureToOutput = result?.captureToOutput.slice(previous.captureToOutput.length) ?? []
        if (popup && projectMs.length) assert.ok(captureToOutput.length, 'The attached output must report its capture timestamps')
        const protectedTicks = result ? result.outputTicks - previous.outputTicks : 0
        samples.push({ source, targetFps, attach, stationary, run: run + 1, ...counts,
          projectionHz: +(projectMs.length * 1000 / elapsed).toFixed(2),
          shieldPaints: result ? result.shieldPaints - previous.shieldPaints : 0,
          shieldPercent: result ? Math.min(100, +((result.shieldMs - previous.shieldMs) * 100 / elapsed).toFixed(2)) : null,
          heldPercent: protectedTicks ? +((result.heldTicks - previous.heldTicks) * 100 / protectedTicks).toFixed(2) : null,
          captureToOutputP50Ms: percentile(captureToOutput, 0.5), captureToOutputP95Ms: percentile(captureToOutput, 0.95),
          bitmapP50Ms: percentile(sampleAges, 0.5), bitmapP95Ms: percentile(sampleAges, 0.95),
          projectionP50Ms: percentile(projectMs, 0.5), projectionP95Ms: percentile(projectMs, 0.95) })
        assert.deepEqual(errors, [])
      } finally { await context.close() }
    }
  }
  console.log(JSON.stringify(samples, null, 2))
} finally { await browser.close() }
