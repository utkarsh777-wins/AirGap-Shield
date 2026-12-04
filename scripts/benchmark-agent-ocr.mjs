import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { parse } from 'yaml'

const browsers = process.env.XCRYPT_BROWSER ? [process.env.XCRYPT_BROWSER] : ['chrome', 'msedge']
const origin = new URL(process.env.XCRYPT_ORIGIN || 'http://127.0.0.1:4173').origin

const rows = [
  { name: 'OpenAI-style key', kind: 'api-key', value: 'sk-fixture42Xk1UKF9tC27v0b', x: 884, y: 170 },
  { name: 'GitHub-style key', kind: 'api-key', value: 'ghp_fixture2N8Sp6xJKq4u7DFj', x: 120, y: 210 },
  { name: 'JWT', kind: 'jwt', value: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmaWN0aW9uYWwtZml4dHVyZSIsIm5hbWUiOiJUZXN0In0.FixtureSignature8PvrTW6wN4aKq2', x: 508, y: 250 },
  { name: '.env', kind: 'env', value: 'DB_PASSWORD="fixture-local-78"', x: 884, y: 290 },
  { name: 'IPv4', kind: 'ipv4', value: '203.0.113.42', x: 120, y: 330 },
  { name: 'IPv6', kind: 'ipv6', value: '2001:db8:85a3::8a2e:370:7334', x: 884, y: 370 },
  { name: 'Email', kind: 'email', value: 'fixture.operator@example.test', x: 120, y: 410 },
  { name: 'Public version', value: 'version 3.11.4', x: 120, y: 490 },
  { name: 'Public label', value: 'public build passed', x: 884, y: 530 },
]

const cardRows = [
  { name: 'Payment card', kind: 'credit-card', value: '5555 5555 5555 4444', x: 120, y: 175 },
  { name: 'Aadhaar', kind: 'aadhaar', value: '2345 6789 0124', x: 120, y: 290 },
  { name: 'PAN', kind: 'pan', value: 'ABCDE1234F', x: 470, y: 290 },
  { name: 'Public card title', value: 'SPECIMEN ONLY', x: 120, y: 110 },
]

async function screenshotFixture(page, width, height, theme, card = false) {
  const fixture = await page.evaluate(({ width, height, theme, rows, card }) => {
    const dark = theme === 'dark'
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    const fill = (color, x, y, w, h) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h) }
    fill(dark ? '#1e1e1e' : '#fff', 0, 0, width, height)
    if (card) {
      fill('#eaeefa', 84, 65, 690, 290)
      ctx.font = '24px Consolas, monospace'
      ctx.fillStyle = '#272d44'
      ctx.fillText('PAYMENT CARD', 120, 145)
      ctx.fillText('AADHAAR NUMBER', 120, 257)
      ctx.fillText('PAN NUMBER', 470, 257)
      ctx.font = '30px Consolas, monospace'
    } else {
      fill(dark ? '#252526' : '#f0f0f0', 0, 0, width, 85)
      fill(dark ? '#252526' : '#f0f0f0', 0, 85, 83, height - 85)
      fill(dark ? '#007acc' : '#e7edf5', 0, height - 23, width, 23)
      ctx.font = '13px Consolas, monospace'
      ctx.fillStyle = dark ? '#e6e6e6' : '#333333'
      ctx.fillText('File   Edit   Selection   View   Terminal   Help', 16, 23)
      ctx.fillText('workspace / examples / local-terminal', 96, 67)
      ctx.fillText('100%  |  UTF-8', width - 130, height - 7)
      ctx.font = (height === 1080 ? 13 : 14) + 'px Consolas, monospace'
    }
    const spans = rows.map(row => {
      if (!card) {
        ctx.fillStyle = dark ? '#808080' : '#6a6a6a'
        ctx.fillText(String((row.y - 130) / 40), 92, row.y)
      }
      ctx.fillStyle = dark ? '#e6e6e6' : '#242424'
      ctx.fillText(row.value, row.x, row.y)
      const m = ctx.measureText(row.value)
      return { ...row, left: (row.x - m.actualBoundingBoxLeft + 1) / width,
        right: (row.x + m.actualBoundingBoxRight - 1) / width,
        top: (row.y - m.actualBoundingBoxAscent) / height, bottom: (row.y + m.actualBoundingBoxDescent) / height }
    })
    return { bytes: canvas.toDataURL('image/png').split(',')[1], spans }
  }, { width, height, theme, rows: card ? cardRows : rows, card })
  return { bytes: Buffer.from(fixture.bytes, 'base64'), spans: fixture.spans }
}

export async function captureScanResults(context) {
  await context.addInitScript(() => {
    window.lastImageScan = null
    let nextWorkerId = 0
    window.Worker = class extends window.Worker {
      constructor(...args) {
        super(...args)
        const workerId = ++nextWorkerId
        this.addEventListener('message', ({ data }) => {
          if (data?.adapters && Array.isArray(data.regions)) window.lastImageScan = { ...data, workerId }
        })
      }
    }
  })
}

function covers(regions, span, category) {
  const y = (span.top + span.bottom) / 2
  let covered = span.left
  const masks = regions.filter(region => (!category || region.label === category) && region.y <= y && region.y + region.h >= y)
    .sort((a, b) => a.x - b.x)
  for (const { x, w } of masks) {
    if (x > covered + 1e-6) break
    covered = Math.max(covered, x + w)
  }
  return covered >= span.right - 1e-6
}

export async function scanEditorFixture(page, width, height, theme) {
  return scanFixture(page, await screenshotFixture(page, width, height, theme))
}

function uploadFixture(page, bytes) {
  return page.getByLabel('Upload screenshot').setInputFiles({
    name: 'synthetic-screenshot.png', mimeType: 'image/png', buffer: bytes,
  })
}

function scanFixture(page, { bytes, spans }) {
  return measureScan(page, spans, () => uploadFixture(page, bytes))
}

async function measureScan(page, spans, run) {
  await page.evaluate(() => { window.lastImageScan = null })
  const start = performance.now()
  await run()
  await page.waitForFunction(() => {
    const ui = document.querySelector('.ai-pill')?.textContent
    return (window.lastImageScan && ui === 'Image analyzed') || ui === 'Image export held'
  }, null, { timeout: 32_000 })
  const elapsedMs = Math.round(performance.now() - start)
  const result = await page.evaluate(() => window.lastImageScan)
  assert.ok(result?.adapters.every(({ ok }) => ok), await page.locator('.ai-pill').getAttribute('title'))
  const payload = JSON.parse(await page.getByLabel('Sanitized outbound JSON payload').innerText())
  assert.equal(payload.image.state, 'analyzed')
  const audit = JSON.stringify(payload.audit)
  for (const { value } of spans) assert.ok(!audit.includes(value), 'Raw fixture text reached the audit')
  const regions = result.regions
  return {
    recall: spans.filter(span => span.kind && covers(regions, span, span.kind)).map(span => span.name),
    masked: spans.filter(span => span.kind && covers(regions, span)).map(span => span.name),
    falsePositives: spans.filter(span => !span.kind && covers(regions, span)).map(span => span.name),
    workerMs: Math.round(result.latency), elapsedMs, workerId: result.workerId, status: result.adapters,
  }
}

async function verifyAssets(upstreamDictionary) {
  const models = new URL('../public/models/paddle/', import.meta.url)
  const hashes = {
    'det.onnx': 'd73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e',
    'rec.onnx': '5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634',
    'keys.txt': 'f733b39128ec1a6e8cde89b0463663950b693600295bcbeaf79df96ec0057e0e',
  }
  for (const [name, hash] of Object.entries(hashes)) {
    const buffer = await readFile(new URL(name, models))
    assert.equal(createHash('sha256').update(buffer).digest('hex'), hash, 'Production asset checksum for ' + name)
  }
  if (upstreamDictionary) {
    const bytes = await readFile(upstreamDictionary)
    assert.equal(createHash('sha256').update(bytes).digest('hex'),
      'ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1')
    const { PostProcess } = parse(bytes.toString('utf8'))
    const dictionary = ['# PP-OCRv6_small_rec', ...PostProcess.character_dict, ' ', ''].join('\n')
    assert.equal(await readFile(new URL('keys.txt', models), 'utf8'), dictionary)
  }
  console.log('Verified the production PP-OCRv6 Small weights and dictionary.')
}

async function benchmarkPair(browser, channel, fixture, setup) {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  try {
    const errors = [], external = new Set()
    context.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    context.on('weberror', event => errors.push(event.error().message))
    context.on('request', request => {
      if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== origin) external.add(request.url())
    })
    await captureScanResults(context)
    const page = await context.newPage()
    await page.goto(origin)
    const { spans, start } = await setup(page)
    const cold = await measureScan(page, spans, start)
    const warm = await measureScan(page, spans, () => page.getByRole('button', { name: 'Rescan' }).click())
    assert.equal(warm.workerId, cold.workerId, 'Warm scan must reuse the initialized worker')
    const expected = spans.filter(span => span.kind).map(span => span.name)
    for (const result of [cold, warm]) {
      assert.deepEqual(result.recall, expected)
      assert.deepEqual(result.falsePositives, [])
      assert.deepEqual(result.status, [{ name: 'paddle', ok: true }, { name: 'face', ok: true }])
    }
    assert.deepEqual([...external], [])
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ channel, fixture, recall: cold.recall.length + '/' + expected.length,
      coldWorkerMs: cold.workerMs, warmWorkerMs: warm.workerMs, coldElapsedMs: cold.elapsedMs, warmElapsedMs: warm.elapsedMs }))
  } finally { await context.close() }
}

async function benchmark() {
  for (const channel of browsers) {
    const browser = await chromium.launch({ channel, headless: true })
    try {
      await benchmarkPair(browser, channel, 'sample-id-credentials', async page => ({
        spans: await page.evaluate(() => {
          const sample = [
            { kind: 'aadhaar', value: '2345 6789 0124', x: 76, y: 176 },
            { kind: 'pan', value: 'ABCDE1234F', x: 76, y: 272 },
            { kind: 'phone', value: '+91 98765 43210', x: 76, y: 368 },
            { kind: 'credit-card', value: '4111 1111 1111 1111', x: 540, y: 176 },
            { kind: 'api-key', value: 'sk-test4f8a2c9e', x: 540, y: 272 },
            { kind: 'email', value: 'pilot@example.test', x: 540, y: 368 },
          ]
          const ctx = document.createElement('canvas').getContext('2d')
          ctx.font = '26px ui-monospace, monospace'
          return sample.map(({ kind, value, x, y }) => {
            const m = ctx.measureText(value)
            return { kind, name: kind, value, left: (x - m.actualBoundingBoxLeft + 1) / 960,
              right: (x + m.actualBoundingBoxRight - 1) / 960,
              top: (y - m.actualBoundingBoxAscent) / 540, bottom: (y + m.actualBoundingBoxDescent) / 540 }
          })
        }),
        start: async () => {
          await page.getByRole('button', { name: 'Load Test Case' }).click()
          await page.getByRole('button', { name: 'Clear text' }).click()
        },
      }))
      const fixtures = [
        ['synthetic payment and ID card', 864, 432, 'light', true],
        ...[1080, 1440].flatMap(height => ['dark', 'light'].map(theme =>
          [height + 'p ' + theme, height === 1080 ? 1920 : 2560, height, theme, false])),
      ]
      for (const [name, width, height, theme, card] of fixtures) {
        await benchmarkPair(browser, channel, name, async page => {
          const { bytes, spans } = await screenshotFixture(page, width, height, theme, card)
          return { spans, start: () => uploadFixture(page, bytes) }
        })
      }
    } finally { await browser.close() }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--verify-assets') await verifyAssets(process.argv[3])
  else await benchmark()
}
