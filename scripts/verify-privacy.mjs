import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const origin = new URL(process.env.XCRYPT_ORIGIN || 'http://127.0.0.1:4173').origin
const channel = process.env.XCRYPT_BROWSER || 'msedge'
const runs = Number(process.env.XCRYPT_RUNS || 5)
const profileOnly = process.argv.includes('--profile-only')
const studioOnly = process.argv.includes('--studio-only')
const routesOnly = process.argv.includes('--routes-only')
const devWorker = process.argv.includes('--dev-worker')
const baseline = process.argv.includes('--baseline')
const forceWasm = process.argv.includes('--force-wasm')
const fallbackVideo = process.argv.includes('--fallback-video')
const ocrMatrix = process.argv.includes('--ocr-matrix')
const screenWidth = Number(process.env.XCRYPT_SCREEN_WIDTH || 1920)
const assets = process.env.XCRYPT_ASSETS || new URL('../dist/assets/', import.meta.url)
const workerPath = devWorker ? '/src/workers/perception.worker.ts' : routesOnly ? null
  : '/assets/' + (await readdir(assets)).find(name => /^perception\.worker-.*\.js$/.test(name))
const browser = await chromium.launch({ channel, headless: true })
const faults = []
const external = []
const hold = [9, 11, 14, 255]
const solid = [32, 37, 43, 255]

function watch(context) {
  context.on('request', request => {
    const url = new URL(request.url())
    if (url.protocol.startsWith('http') && url.origin !== origin) external.push(url.origin)
  })
  context.on('page', page => {
    page.on('pageerror', error => faults.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error') faults.push(message.text())
    })
  })
}

async function profile(page) {
  if (forceWasm) await page.context().route(origin + workerPath, async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: "Object.defineProperty(navigator, 'gpu', { value: undefined });\n" + await response.text() })
  })
  const measurements = await page.evaluate(async ({ runs, workerPath, ocrMatrix, screenWidth }) => {
    const worker = new Worker(workerPath, { type: 'module' })
    const policy = { enabled: ['name', 'id-number', 'address', 'email', 'otp', 'api-key', 'env', 'face'] }
    const ask = (message, transfer = []) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Worker response timed out')), 30_000)
      worker.onmessage = event => { clearTimeout(timer); resolve(event.data) }
      worker.onerror = event => { clearTimeout(timer); reject(new Error(event.message)) }
      worker.postMessage(message, transfer)
    })
    const ready = await ask({ type: 'INIT', adapters: ['paddle', 'face'], policy })
    if (ready.type !== 'READY' || !ready.adapters.every(adapter => adapter.ok)) {
      worker.terminate()
      throw new Error(JSON.stringify(ready))
    }

    function render(fixture) {
      const canvas = document.createElement('canvas')
      canvas.width = 960
      canvas.height = 540
      const ctx = canvas.getContext('2d', { alpha: false })
      const marks = []
      ctx.fillStyle = '#e1e4e8'
      ctx.fillRect(0, 0, 960, 540)
      ctx.translate(480, 270)
      ctx.rotate(fixture === 'tilted' ? 0.13 : fixture === 'steep-card' ? -0.54 : 0)
      if (fixture === 'dim-card') ctx.transform(0.85, -0.12, 0.16, 0.78, 0, 0)
      ctx.translate(-480, -270)
      ctx.fillStyle = fixture === 'dim-card' ? '#454749' : fixture === 'low-light' ? '#686968' : '#fffdf7'
      ctx.fillRect(85, 40, 790, 460)
      ctx.fillStyle = fixture === 'dim-card' ? '#393d40' : fixture === 'low-light' ? '#555956' : '#16181b'
      function line(text, x, y, { kind, font = '30px Arial', slope = 0 } = {}) {
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(slope)
        ctx.font = font
        ctx.fillText(text, 0, 0)
        if (kind) {
          const center = ctx.getTransform().transformPoint({ x: ctx.measureText(text).width / 2, y: -parseFloat(font) * 0.35 })
          marks.push({ x: center.x / 960, y: center.y / 540, kind })
        }
        ctx.restore()
      }
      if (fixture.startsWith('editor-')) {
        canvas.width = 1920
        canvas.height = 1080
        ctx.fillStyle = '#141922'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.fillStyle = '#e2e8f0'
        ctx.textBaseline = 'alphabetic'
        const font = `${16 * Number(fixture.split('-')[1]) / 100}px monospace`
        const fields = [
          ['198.51.100.27', 'ipv4'], ['2001:db8:48::ff01', 'ipv6'],
          ['sk-fakeA1b2C3d4E5f6', 'api-key'], ['DB_PASSWORD="fictional-dashes_74"', 'env'],
          ['qa-bot@example.test', 'email'], ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJxYSJ9.c2lnbmF0dXJl', 'jwt'],
          ['OTP: 364851', 'otp'],
        ]
        for (const [i, [value, kind]] of fields.entries()) {
          ctx.font = font
          const x = 127, y = 164 + i * 47
          ctx.fillText(value, x, y)
          const { actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent, width } = ctx.measureText(value)
          marks.push({ kind, x: (x + width / 2) / 1920, y: (y - ascent / 2) / 1080,
            left: x / 1920, right: (x + width) / 1920, top: (y - ascent) / 1080, bottom: (y + descent) / 1080 })
        }
      } else if (fixture === 'digital' || fixture === 'small') {
        const font = fixture === 'small' ? '16px Arial' : '32px Arial'
        line('qa-bot@example.test', 170, 168, { kind: 'email', font })
        line('OTP: 364851', 170, 220, { kind: 'otp', font })
        line('sk-fakeA1b2C3d4E5f6', 170, 276, { kind: 'api-key', font })
      } else if (fixture === 'handwriting-style') {
        line('Participant badge', 145, 110, { font: '36px Arial' })
        line('Participant Name:', 135, 228)
        line('Robin Vale', 435, 228, { font: '42px cursive', slope: 0.035, kind: 'name' })
        line('Reg. No.:', 135, 327)
        line('QA-7M49', 435, 327, { font: '42px cursive', slope: -0.04, kind: 'id-number' })
      } else if (fixture === 'ordinary') {
        line('Match results', 145, 110)
        line('SCORE 88 - 91', 135, 228)
        line('TIMER 04:23', 135, 327)
        line('localhost 127.0.0.1', 135, 396)
      } else {
        line('Student identification', 135, 107, { font: '36px Arial' })
        line('Student Name:', 135, 171)
        line('Morgan Vale', 385, 171, { kind: 'name' })
        line('Registration No.:', 135, 218)
        line('QA-7M49X', 430, 218, { kind: 'id-number' })
        line('Guardian Name:', 135, 265)
        line('Robin Brook', 415, 265, { kind: 'name' })
        line('Address:', 135, 319)
        line('84 Paper Lane', 360, 319, { kind: 'address' })
        line('North Ward, Unit 9', 360, 362, { kind: 'address' })
        line('Example City 123456', 360, 405, { kind: 'address' })
        for (let bar = 0; bar < 45; bar++) if (bar % 3) ctx.fillRect(139 + bar * 3, 420, 2, 41)
        if (fixture === 'dim-card') {
          const reflection = ctx.createLinearGradient(400, 0, 590, 200)
          reflection.addColorStop(0, '#ffffff00')
          reflection.addColorStop(0.48, '#ffffff12')
          reflection.addColorStop(0.56, '#ffffff24')
          reflection.addColorStop(1, '#ffffff00')
          ctx.fillStyle = reflection
          ctx.fillRect(85, 40, 790, 460)
        }
      }
      return { canvas, marks }
    }

    function covers(mark, region) {
      return mark.x >= region.x && mark.x <= region.x + region.w && mark.y >= region.y && mark.y <= region.y + region.h
    }

    const results = {}
    let frameId = 0
    const fixtures = ['digital', 'printed', 'handwriting-style', 'small', 'tilted', 'low-light', 'ordinary']
    if (ocrMatrix) fixtures.push('dim-card', 'steep-card', 'editor-100', 'editor-125', 'editor-150', 'editor-200')
    for (const fixture of fixtures) {
      const { canvas, marks } = render(fixture)
      const screen = fixture.startsWith('editor-')
      if (fixture === 'editor-100') worker.postMessage({ type: 'UPDATE_POLICY', policy: {
        enabled: [...policy.enabled, 'ipv4', 'ipv6', 'jwt'], whitelist: ['localhost', '127.0.0.1'],
      } })
      const raster = screen ? document.createElement('canvas') : canvas
      if (screen) {
        raster.width = screenWidth
        raster.height = screenWidth * 9 / 16
        raster.getContext('2d', { alpha: false }).drawImage(canvas, 0, 0, raster.width, raster.height)
      }
      results[fixture] = []
      for (let run = 0; run < runs; run++) {
        const timestamp = performance.now()
        const bitmap = await createImageBitmap(raster)
        const result = await ask({ type: 'SCAN_FRAME', frame: { timestamp, bitmap, frameId: ++frameId, revision: 0, source: screen ? 'screen' : 'webcam' } }, [bitmap])
        if (result.type !== 'SCAN_RESULT' || result.adapters?.some(adapter => !adapter.ok)) throw new Error('Worker analysis failed on ' + fixture)
        const { diagnostics = {}, regions, observations, unreadable = [] } = result
        results[fixture].push({
          expected: marks.length,
          localized: marks.filter(mark => observations.some(region => region.label === 'text' && covers(mark, region))).length,
          classified: marks.filter(mark => regions.some(region => mark.kind === region.label && covers(mark, region))).length,
          classifiedKinds: marks.filter(mark => regions.some(region => mark.kind === region.label && covers(mark, region))).map(m => m.kind),
          protected: marks.filter(mark => [...regions, ...unreadable].some(region => covers(mark, region))).length,
          fullBounds: screen ? marks.filter(m => [...regions, ...unreadable].some(r =>
            r.x <= m.left && r.y <= m.top && r.x + r.w >= m.right && r.y + r.h >= m.bottom)).length : undefined,
          masks: regions.length, unreadable: unreadable.length, endToEnd: performance.now() - timestamp,
          ...diagnostics,
        })
      }
    }
    worker.terminate()
    return { backends: ready.adapters, isolated: crossOriginIsolated, sharedMemory: typeof SharedArrayBuffer !== 'undefined', results }
  }, { runs, workerPath, ocrMatrix, screenWidth })
  const pct = (values, quantile) => values[0] === undefined ? null
    : Math.round(values.sort((a, b) => a - b)[Math.ceil(values.length * quantile) - 1])
  const summary = Object.fromEntries(Object.entries(measurements.results).map(([fixture, scans]) => [fixture, {
    expected: scans[0].expected,
    localized: Math.min(...scans.map(scan => scan.localized)),
    classified: Math.min(...scans.map(scan => scan.classified)),
    consistentKinds: [...new Set(scans[0].classifiedKinds.filter(kind => scans.every(scan => scan.classifiedKinds.includes(kind))))],
    protected: Math.min(...scans.map(scan => scan.protected)),
    fullBounds: scans[0].fullBounds === undefined ? undefined : Math.min(...scans.map(scan => scan.fullBounds)),
    maxMasks: Math.max(...scans.map(scan => scan.masks)),
    endToEndP50: pct(scans.map(scan => scan.endToEnd), 0.5),
    endToEndP95: pct(scans.map(scan => scan.endToEnd), 0.95),
    detectorP50: pct(scans.map(scan => scan.detectorMs), 0.5),
    recognitionP50: pct(scans.map(scan => scan.recognitionMs), 0.5),
    riskP95: pct(scans.map(scan => scan.riskMs), 0.95),
  }]))
  const all = Object.values(measurements.results).flat()
  console.log(JSON.stringify({
    backends: measurements.backends, isolated: measurements.isolated, sharedMemory: measurements.sharedMemory, screenWidth,
    coldInference: Math.round(all[0].endToEnd), samples: all.length, overallP50: pct(all.map(scan => scan.endToEnd), 0.5),
    overallP95: pct(all.map(scan => scan.endToEnd), 0.95), fixtures: summary,
  }, null, 2))
  if (!baseline) {
    assert.equal(summary.digital.classified, 3, 'All clear digital credentials must be detected on every run')
    assert.equal(summary.printed.classified, 6, 'All printed identity fields must be detected on every run')
    if (ocrMatrix && !forceWasm) {
      assert.equal(summary['steep-card'].classified, 6, 'Deskew must recover all fields on the steep-card fixture')
      assert.ok(summary['editor-100'].fullBounds >= 4, 'At 100% editor zoom at least four complete fields must be covered')
      assert.ok(summary['editor-100'].consistentKinds.includes('ipv4'), 'Small IPv4 punctuation must survive OCR')
    }
    if (forceWasm) assert.equal(measurements.backends[0].backend, 'wasm')
  }
  assert.equal(summary.ordinary.maxMasks, 0, 'Ordinary screen text should stay clear')
}

async function assertPixel(page, selector, x, y, expected, tolerance = 0) {
  await page.waitForFunction(({ selector, x, y, expected, tolerance }) => {
    const canvas = document.querySelector(selector)
    return canvas && [...canvas.getContext('2d').getImageData(x, y, 1, 1).data].every((value, i) => Math.abs(expected[i] - value) <= tolerance)
  }, { selector, x, y, expected, tolerance }, { timeout: 8000 })
}

async function verifyStudio() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  watch(context)
  try {
    await context.addInitScript(useFallback => {
      if (!navigator.mediaDevices) return
      // Only the test browser substitutes a worker. It exercises capture,
      // snapshot ownership, rendering and release with controlled timing.
      const control = window.privacyTest = { scene: 'clean', scans: 0, behavior: 'slow', startWorker: false, finishFirst: false, finishScan: false }
      if (useFallback) {
        Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', { value: undefined })
        const playbackQuality = HTMLVideoElement.prototype.getVideoPlaybackQuality
        HTMLVideoElement.prototype.getVideoPlaybackQuality = function () {
          const quality = playbackQuality.call(this)
          control.videoClock = { mediaTime: this.currentTime, totalFrames: quality.totalVideoFrames,
            dropped: quality.droppedVideoFrames, decoded: this.webkitDecodedFrameCount, readyState: this.readyState }
          control.fallbackPolls = (control.fallbackPolls ?? 0) + 1
          return quality
        }
      }
      const capture = async () => {
        const scene = document.createElement('canvas')
        scene.width = 960
        scene.height = 540
        const ctx = scene.getContext('2d')
        const paint = () => {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, 960, 540)
          for (let x = 300; x < 430; x += 8) {
            ctx.fillStyle = '#101010'
            ctx.fillRect(x, 80, 4, 90)
          }
          if (control.scene === 'single-change') {
            ctx.fillStyle = '#fa2222'
            ctx.fillRect(178, 76, 6, 8)
          } else if (control.scene !== 'clean') {
            ctx.fillStyle = '#fa2222'
            ctx.fillRect(60, 60, 100, 75)
            ctx.fillStyle = '#ffffff'
            ctx.font = '13px monospace'
            ctx.fillText('OTP: 364851', 65, 124)
          }
        }
        paint()
        const stream = scene.captureStream(25)
        const timer = setInterval(() => {
          if (stream.getVideoTracks()[0].readyState === 'ended') clearInterval(timer)
          else paint()
        }, 35)
        return stream
      }
      navigator.mediaDevices.getUserMedia = capture
      navigator.mediaDevices.getDisplayMedia = capture
      window.Worker = class {
        stopped = false
        terminate() { this.stopped = true }
        postMessage(message) {
          const send = (data, delay, permitted) => {
            const deliver = () => {
              if (this.stopped) return
              if (!permitted()) { setTimeout(deliver, 15); return }
              this.onmessage?.({ data })
            }
            setTimeout(deliver, delay)
          }
          const adapter = { name: 'paddle', ok: true, backend: 'synthetic test' }
          if (message.type === 'INIT') {
            send({ type: 'READY', adapters: [adapter], aiActive: true }, 1200, () => control.startWorker)
          } else if (message.type === 'SCAN_FRAME') {
            const { bitmap, timestamp, frameId, revision } = message.frame
            const canvas = document.createElement('canvas')
            canvas.width = canvas.height = 1
            const ctx = canvas.getContext('2d')
            ctx.drawImage(bitmap, 70 * bitmap.width / 960, 70 * bitmap.height / 540, 1, 1, 0, 0, 1, 1)
            const marker = ctx.getImageData(0, 0, 1, 1).data[1] < 90
            bitmap.close()
            const scanNumber = ++control.scans
            if (control.behavior === 'stall') return
            if (control.behavior === 'crash') {
              setTimeout(() => { if (!this.stopped) this.onerror?.(new Event('error')) }, 300)
              return
            }
            const regions = marker ? [{ id: 'test-ocr', label: 'id-number', x: 60 / 960, y: 60 / 540, w: 101 / 960, h: 76 / 540 }] : []
            send({
              type: 'SCAN_RESULT', timestamp, frameId, revision, regions, observations: regions,
              adapters: [adapter], unreadable: [], latency: 1350,
              diagnostics: { detectorMs: 450, recognitionMs: 900, riskMs: 0, faceMs: 0, detectedText: regions.length, recognizedText: regions.length, sensitive: regions.length },
            }, 1350, () => scanNumber === 1 ? control.finishFirst : control.finishScan)
          }
        }
      }
    }, fallbackVideo)
    const page = await context.newPage()
    await page.goto(origin + '/studio')
    const popupPromise = page.waitForEvent('popup')
    await page.getByRole('button', { name: 'Broadcast Output' }).click()
    const popup = await popupPromise
    const stage = 'canvas[data-airgap-output]'
    await assertPixel(popup, stage, 100, 100, hold)
    await popup.evaluate(() => {
      const ctx = document.querySelector('canvas[data-airgap-output]').getContext('2d')
      window.exposedMarker = false
      window.projectedFrames = 0
      const inspect = () => {
        const { data } = ctx.getImageData(59, 58, 128, 80)
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] > 200 && data[i + 1] < 70) window.exposedMarker = true
        }
      }
      // Inspect every synchronous projection as well as rendered animation frames.
      const drawImage = ctx.drawImage
      ctx.drawImage = function (...args) {
        drawImage.apply(this, args)
        window.projectedFrames++
        inspect()
      }
      const watchPixel = () => {
        const [r, g] = ctx.getImageData(100, 100, 1, 1).data
        if (r > 200 && g < 70) window.exposedMarker = true
        requestAnimationFrame(watchPixel)
      }
      watchPixel()
    })
    await page.getByRole('button', { name: 'Start Webcam' }).click()
    await page.evaluate(() => { window.privacyTest.scene = 'transient' })
    await assertPixel(page, '.viewport canvas', 100, 100, [250, 34, 34, 255], 4)
    await assertPixel(popup, stage, 100, 100, hold)
    await page.evaluate(() => { window.privacyTest.scene = 'clean' })
    await assertPixel(page, '.viewport canvas', 100, 100, [255, 255, 255, 255])
    await page.evaluate(() => { window.privacyTest.startWorker = true })
    await page.waitForFunction(() => window.privacyTest.scans === 1, undefined, { polling: 50 })
    await page.evaluate(() => { window.privacyTest.scene = 'transient' })
    await assertPixel(page, '.viewport canvas', 100, 100, [250, 34, 34, 255], 4)
    await assertPixel(popup, stage, 100, 100, hold)
    await page.evaluate(() => { window.privacyTest.scene = 'clean' })
    await assertPixel(page, '.viewport canvas', 100, 100, [255, 255, 255, 255])
    await page.evaluate(() => { window.privacyTest.finishFirst = true })
    try { await assertPixel(popup, stage, 100, 100, [255, 255, 255, 255]) }
    catch (error) {
      const fixture = await page.evaluate(() => window.privacyTest)
      throw new Error(`Clean sample failed to project. ${JSON.stringify(fixture)}`, { cause: error })
    }
    try { await page.waitForFunction(() => window.privacyTest.scans === 2, undefined, { polling: 50, timeout: 5000 }) }
    catch (error) {
      const fixture = await page.evaluate(() => window.privacyTest)
      throw new Error(`Fixture did not start the second scan. ${JSON.stringify(fixture)}`, { cause: error })
    }
    const cleanScan = await page.evaluate(() => {
      window.privacyTest.scene = 'single-change'
      return window.privacyTest.scans
    })
    await assertPixel(page, '.viewport canvas', 181, 80, [250, 34, 34, 255], 4)
    await assertPixel(popup, stage, 181, 80, [255, 255, 255, 255])
    assert.equal(await page.evaluate(() => window.privacyTest.scans), cleanScan)
    await page.evaluate(() => { window.privacyTest.scene = 'sensitive'; window.privacyTest.finishScan = true })
    await assertPixel(popup, stage, 100, 100, solid)
    await page.getByRole('button', { name: 'Solid', exact: true }).click()
    await assertPixel(page, '.viewport canvas', 100, 100, solid)
    const preview = page.locator('.viewport canvas')
    const bounds = await preview.boundingBox()
    await page.mouse.click(bounds.x + bounds.width * 100 / 960, bounds.y + bounds.height * 100 / 540)
    await assertPixel(page, '.viewport canvas', 100, 100, [250, 34, 34, 255], 4)
    await assertPixel(popup, stage, 100, 100, solid)
    await page.mouse.move(bounds.x + bounds.width * 300 / 960, bounds.y + bounds.height * 80 / 540)
    await page.mouse.down()
    await page.mouse.move(bounds.x + bounds.width * 430 / 960, bounds.y + bounds.height * 170 / 540, { steps: 8 })
    await page.mouse.up()
    await assertPixel(page, '.viewport canvas', 350, 130, solid)
    const row = () => preview.evaluate(canvas => {
      const { data } = canvas.getContext('2d').getImageData(318, 130, 95, 1)
      return [...data.filter((_, index) => index % 4 === 0)]
    })
    await page.getByRole('button', { name: 'Blur', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.viewport canvas').getContext('2d').getImageData(350, 130, 1, 1).data[0] !== 32)
    const blurred = await row()
    assert.ok(blurred.some(value => value > 20 && value < 245), 'Blur should interpolate stripe pixels')
    await page.getByRole('button', { name: 'Pixelate', exact: true }).click()
    await page.waitForFunction(blurred => {
      const { data } = document.querySelector('.viewport canvas').getContext('2d').getImageData(318, 130, 95, 1)
      return blurred.some((value, i) => data[i * 4] !== value)
    }, blurred)
    assert.ok(new Set(await row()).size <= 4, 'Pixelate should paint uniform blocks')
    await assertPixel(popup, stage, 350, 130, solid)
    await page.evaluate(() => { window.privacyTest.behavior = 'stall' })
    await assertPixel(popup, stage, 100, 100, hold)
    await page.waitForFunction(() => document.querySelector('button[disabled]') && [...document.querySelectorAll('button')].some(button => button.disabled && button.textContent.includes('Copy frame')))
    await page.getByRole('switch', { name: '1-second broadcast buffer' }).click()
    await page.evaluate(() => { window.privacyTest.behavior = 'crash' })
    await page.getByRole('button', { name: 'Screen Capture' }).click()
    await assertPixel(popup, stage, 100, 100, hold)
    await page.getByLabel('Vision degraded').waitFor()
    await assertPixel(popup, stage, 100, 100, hold)
    await page.getByRole('button', { name: 'Stop capture' }).click()
    await assertPixel(popup, stage, 100, 100, hold)
    assert.equal(await popup.evaluate(() => window.exposedMarker), false)
    assert.ok(await popup.evaluate(() => window.projectedFrames > 0), 'Every projection must be inspected')
    await popup.close()
    const reattach = page.waitForEvent('popup')
    await page.getByRole('button', { name: 'Broadcast Output' }).click()
    await assertPixel(await reattach, stage, 100, 100, hold)
    console.log('Studio popup pixel checks passed (initialization, delay overrun, transient, each preview style, opaque output, reveal, expiry, source switch, crash).')
  } finally { await context.close() }
}

async function verifyRoutes(page) {
  for (const route of ['/', '/studio', '/agent', '/output']) {
    await page.goto(origin + route)
    await page.locator('main').first().waitFor()
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, route + ' overflows at ' + width)
    }
  }
}

async function verifyAgent(context, page) {
  await verifyRoutes(page)
  await page.goto(origin + '/agent')
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: {
    writeText: async text => { window.copiedText = text },
    write: async ([item]) => { window.copiedImageSize = (await item.getType('image/png')).size },
  } }))
  await page.locator('#agent-raw-text').fill('Participant Name: Robin Vale\nDB_PASSWORD="fictional only"\nPublic match score 88 - 91')
  const sanitized = await page.locator('.agent-redacted-text').innerText()
  assert.match(sanitized, /\[REDACTED_NAME\]/)
  assert.match(sanitized, /\[REDACTED_ENV_SECRET\]/)
  assert.match(sanitized, /Public match score/)
  assert.doesNotMatch(sanitized, /Robin Vale|fictional only/)
  await page.locator('.agent-text-panel').getByRole('button', { name: 'Copy', exact: true }).click()
  assert.equal(await page.evaluate(() => window.copiedText), sanitized)
  await page.getByRole('button', { name: 'Load Test Case' }).click()
  const downloadButton = page.getByRole('button', { name: 'Download Safe Image' })
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => !button.disabled && button.textContent.includes('Download Safe Image')), null, { timeout: 27_000 })
  const audit = page.getByLabel('Redaction audit log')
  assert.match(await audit.innerText(), /\[REDACTED_AADHAAR\]/)
  const payload = JSON.parse(await page.getByLabel('Sanitized outbound JSON payload').innerText())
  assert.ok(payload.redactions.length > 0)
  assert.equal(payload.image.pixelsIncluded, false)
  assert.equal(Object.hasOwn(payload, 'pageText'), false)
  assert.equal(Object.hasOwn(payload.image, 'sourceName'), false)
  const fileEvent = page.waitForEvent('download')
  await downloadButton.click()
  const file = await fileEvent
  const png = await readFile(await file.path())
  assert.equal(png.subarray(1, 4).toString(), 'PNG')
  assert.ok(await page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width; canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    let opaque = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] === 32 && data[i + 1] === 37 && data[i + 2] === 43 && data[i + 3] === 255) opaque++
    return opaque > 100
  }, [...png]), 'PNG must contain painted opaque masks')
  await page.getByRole('button', { name: 'Copy Safe Image' }).click()
  await page.waitForFunction(() => window.copiedImageSize > 0)
  const auditEvent = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Audit JSON' }).click()
  const auditExport = await readFile(await (await auditEvent).path(), 'utf8')
  assert.match(auditExport, /REDACTED_AADHAAR/)
  assert.doesNotMatch(auditExport, /2345\s*6789\s*0124/)

  await page.getByRole('button', { name: 'Validate Payload Locally' }).click()
  await page.getByText(/Network requests issued: 0/).waitFor()
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  const cached = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async key => (await (await caches.open(key)).keys()).map(request => new URL(request.url).pathname)))).flat())
  assert.ok(cached.includes('/models/mediapipe/vision_wasm_internal.wasm'))
  assert.ok(cached.includes('/models/paddle/det.onnx'))
  assert.equal(cached.filter(path => /ort.*\.wasm$/.test(path)).length, 1)
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('button', { name: 'Load Test Case' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => !button.disabled && button.textContent.includes('Download Safe Image')), null, { timeout: 27_000 })
  assert.match(await page.getByLabel('Redaction audit log').innerText(), /\[REDACTED_AADHAAR\]/)
  const portrait = await readFile(new URL('./fixtures/fictional-portrait.jpg', import.meta.url))
  await page.getByLabel('Upload screenshot').setInputFiles({ name: 'fictional-portrait.jpg', mimeType: 'image/jpeg', buffer: portrait })
  await audit.getByText('[REDACTED_FACE]', { exact: false }).waitFor({ timeout: 27_000 })
  for (const type of ['paste', 'drop']) {
    await page.locator('.agent-dropzone').evaluate((node, { bytes, type }) => {
      const files = new DataTransfer()
      files.items.add(new File([new Uint8Array(bytes)], 'test-private-filename.jpg', { type: 'image/jpeg' }))
      const event = type === 'paste' ? new ClipboardEvent(type, { clipboardData: files, bubbles: true, cancelable: true })
        : new DragEvent(type, { dataTransfer: files, bubbles: true, cancelable: true })
      node.dispatchEvent(event)
    }, { bytes: [...portrait], type })
    await audit.getByText('[REDACTED_FACE]', { exact: false }).waitFor({ timeout: 27_000 })
    assert.equal((await page.getByLabel('Sanitized outbound JSON payload').innerText()).includes('test-private-filename'), false)
  }
  await page.goto(origin + '/output')
  await assertPixel(page, 'canvas[data-airgap-output]', 100, 100, hold)
  console.log('Routes, Agent Guard copy/download and audit, service worker, offline OCR and offline portrait upload/paste/drop checks passed.')
}

async function verifyOfflineCapture(context, page) {
  await context.addInitScript(() => {
    if (!navigator.mediaDevices) return
    window.syntheticTracks = []
    const capture = async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 960
      canvas.height = 540
      const ctx = canvas.getContext('2d', { alpha: false })
      const paint = () => {
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.fillStyle = '#15171b'
        ctx.font = '32px Arial'
        ctx.fillText('qa-bot@example.test', 170, 168)
        ctx.fillText('OTP: 364851', 170, 220)
      }
      paint()
      const stream = canvas.captureStream(24)
      const [track] = stream.getVideoTracks()
      window.syntheticTracks.push(track)
      const timer = setInterval(() => {
        if (track.readyState === 'ended') clearInterval(timer)
        else paint()
      }, 40)
      return stream
    }
    navigator.mediaDevices.getDisplayMedia = capture
    navigator.mediaDevices.getUserMedia = capture
  })
  await page.goto(origin + '/studio')
  const popupEvent = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Broadcast Output' }).click()
  const popup = await popupEvent
  const stage = 'canvas[data-airgap-output]'
  await page.getByRole('button', { name: 'Share Screen' }).click()
  await assertPixel(popup, stage, 285, 157, solid)
  await page.getByRole('button', { name: 'Webcam' }).click()
  assert.equal(await page.evaluate(() => window.syntheticTracks[0].readyState), 'ended')
  await assertPixel(popup, stage, 285, 157, hold)
  await assertPixel(popup, stage, 285, 157, solid)
  await page.getByRole('button', { name: 'Stop capture' }).click()
  await assertPixel(popup, stage, 285, 157, hold)
  console.log('Offline real-model synthetic screen and webcam capture, track cleanup and popup pixel checks passed.')
}

try {
  const context = await browser.newContext({ serviceWorkers: profileOnly || devWorker ? 'block' : 'allow' })
  watch(context)
  try {
    const page = await context.newPage()
    const url = devWorker ? '/__privacy_worker_test__' : '/agent'
    if (devWorker) await page.route(origin + url, route => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><link rel="icon" href="/shield-192.png">',
    }))
    await page.goto(origin + url)
    if (routesOnly) await verifyRoutes(page)
    else if (!profileOnly && !devWorker && !studioOnly) {
      await verifyAgent(context, page)
      await verifyOfflineCapture(context, page)
    }
    if (!studioOnly && !routesOnly) await profile(page)
  } finally { await context.close() }
  if (!profileOnly && !devWorker && !routesOnly) await verifyStudio()
  assert.deepEqual(external, [], 'Unexpected external HTTP requests')
  assert.deepEqual(faults, [], 'Unexpected browser errors')
} finally {
  await browser.close()
}
