import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import Ajv2020 from 'ajv/dist/2020.js'
import { chromium } from 'playwright-core'
import { captureScanResults, scanEditorFixture } from './benchmark-agent-ocr.mjs'

const origin = new URL(process.env.XCRYPT_ORIGIN || 'http://127.0.0.1:4173').origin
const channels = process.env.XCRYPT_BROWSER ? [process.env.XCRYPT_BROWSER] : ['chrome', 'msedge']
const timeout = 30_000
const validateAudit = new Ajv2020({ validateFormats: false }).compile(
  JSON.parse(await readFile(new URL('../spec/audit.schema.json', import.meta.url), 'utf8')),
)
const portrait = await readFile(new URL('./fixtures/fictional-portrait.jpg', import.meta.url))

async function assertLayout(page, route) {
  const response = await page.goto(origin + route)
  assert.equal(response.status(), 200)
  assert.equal(response.headers()['cross-origin-opener-policy'], 'same-origin')
  assert.equal(response.headers()['cross-origin-embedder-policy'], 'credentialless')
  assert.equal(await page.title(), 'XCrypt Agent')
  await page.getByRole('heading', { name: 'Redact screenshots and page text' }).waitFor()
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false,
    route + ' overflows at ' + page.viewportSize().width)
  return response
}

async function download(page, name) {
  const fileEvent = page.waitForEvent('download')
  await page.getByRole('button', { name }).click()
  return readFile(await (await fileEvent).path())
}

async function verifyThemes(page) {
  for (const theme of ['light', 'dark']) {
    await page.getByRole('button', { name: 'Switch to ' + theme + ' mode' }).click()
    await assertLayout(page, '/')
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
    assert.equal(await page.evaluate(() => localStorage.getItem('xcrypt-ui-theme')), theme)
    const colors = await page.getByRole('button', { name: 'Evaluate action' }).evaluate(button => {
      const style = getComputedStyle(button)
      const card = getComputedStyle(button.closest('.rail-card'))
      return [style.color, style.backgroundColor, card.backgroundColor]
    })
    const luminance = color => {
      const rgb = color.match(/\d+/g).slice(0, 3).map(Number).map(value => {
        const channel = value / 255
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      })
      return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
    }
    const contrast = (one, two) => (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05)
    const [fg, bg, card] = colors.map(luminance)
    assert.ok(contrast(fg, bg) >= 4.5, theme + ' action text contrast')
    assert.ok(contrast(bg, card) >= 3, theme + ' action boundary contrast')
  }
}

async function regionAppears(page, category) {
  await page.waitForFunction(category => {
    const { audit } = JSON.parse(document.querySelector('.agent-json').textContent)
    return audit.some(entry => entry.surface === 'image' && entry.category === category)
  }, category, { timeout })
}

async function verifyPolicy(page) {
  const mode = page.getByLabel('Redaction mode')
  assert.equal(await mode.inputValue(), 'ghost')
  await mode.selectOption('strip')
  const rawText = page.getByLabel('Raw DOM / page text')
  const output = page.locator('.agent-redacted-text')
  await rawText.fill('lab@example.test on 127.0.0.1')
  assert.equal(await output.innerText(), '[REDACTED_EMAIL] on 127.0.0.1')
  await page.getByRole('checkbox', { name: 'Emails', exact: true }).uncheck()
  assert.equal(await output.innerText(), 'lab@example.test on 127.0.0.1')
  await page.getByRole('button', { name: 'Remove allowlist rule 127.0.0.1' }).click()
  assert.equal(await output.innerText(), 'lab@example.test on [REDACTED_IPV4]')

  await page.getByLabel('Blocklist rule', { exact: true }).fill('lab@example.test')
  await page.getByRole('button', { name: 'Add blocklist rule', exact: true }).click()
  assert.match(await output.innerText(), /REDACTED_CUSTOM/)
  await page.getByLabel('Allowlist rule', { exact: true }).fill('LAB@EXAMPLE.TEST')
  await page.getByRole('button', { name: 'Add allowlist rule', exact: true }).click()
  assert.match(await output.innerText(), /lab@example\.test/)

  const policy = JSON.parse(await download(page, 'Export policy'))
  assert.equal(policy.version, 1)
  assert.equal(policy.blurFaces, true)
  assert.equal(policy.redactionMode, 'strip')
  assert.equal(policy.enabled.includes('email'), false)
  await page.getByRole('button', { name: 'Reset policy' }).click()
  assert.equal(await mode.inputValue(), 'ghost')
  await mode.selectOption('strip')
  assert.equal(await output.innerText(), '[REDACTED_EMAIL] on 127.0.0.1')
  await page.getByLabel('Import policy JSON').setInputFiles({
    name: 'policy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...policy, maskStyle: 'solid' })),
  })
  await page.getByText('Policy imported.', { exact: true }).waitFor()
  assert.equal(await output.innerText(), 'lab@example.test on [REDACTED_IPV4]')
  assert.equal(await page.getByRole('button', { name: 'Solid', exact: true }).getAttribute('aria-pressed'), 'true')
  await page.getByRole('button', { name: 'Reset policy' }).click()
}

async function verifyGhostFlow(page) {
  const mode = page.getByLabel('Redaction mode')
  const source = 'https://checkout.example.test'
  const secret = 'ghost-fixture@example.test'
  const raw = page.getByLabel('Raw DOM / page text')
  const output = page.locator('.agent-redacted-text')
  const action = page.getByLabel('Agent action payload')
  const target = page.getByLabel('Target URL or origin')
  const evaluate = page.getByRole('button', { name: 'Evaluate action' })
  await mode.selectOption('ghost')
  await page.getByLabel('Page text source origin').fill(source)
  await page.getByRole('button', { name: 'Set source origin' }).click()
  await raw.fill(secret + ' / ' + secret)
  await page.waitForFunction(() => document.querySelector('.agent-redacted-text')?.textContent.startsWith('XCRYPT_EMAIL_'))
  const handle = (await output.innerText()).split(' / ')[0]
  assert.match(handle, /^XCRYPT_EMAIL_[0-9a-f]{8}$/)
  assert.equal(await output.innerText(), handle + ' / ' + handle)
  await page.locator('.ghost-vault summary').click()
  await page.getByRole('button', { name: 'Revoke ' + handle }).waitFor()

  await action.fill(handle)
  await target.fill('https://evil-exfil.test/')
  await evaluate.click()
  await page.getByText('Release blocked.', { exact: false }).waitFor()
  await target.fill(source + '/form')
  await evaluate.click()
  await page.getByText('Action paused for approval.').waitFor()
  await page.getByText('First-time unpinned origin — approve once or pin for this session.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Deny (Send Decoy)' }).click()
  await page.getByText('Denied. The action retains its decoy handles.').waitFor()
  await evaluate.click()
  await page.getByRole('button', { name: 'Pin Origin for Session' }).click()
  await page.getByText('Release simulated for 1 handle. No request sent.').waitFor()
  await evaluate.click()
  assert.equal(await page.getByRole('button', { name: 'Approve Once' }).count(), 0)
  assert.doesNotMatch(await page.locator('.ghost-vault').innerText(), /ghost-fixture@/)
  assert.doesNotMatch(await page.getByLabel('Redaction audit log').innerText(), /ghost-fixture@/)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'Ghost controls overflow')

  const audit = JSON.parse(await download(page, 'Download Audit JSON'))
  assert.ok(validateAudit(audit), JSON.stringify(validateAudit.errors))
  for (const kind of ['pending_approval', 'approved', 'denied', 'released', 'blocked_exfiltration']) {
    assert.ok(audit.entries.some(entry => entry.action === kind))
  }
  assert.ok(!JSON.stringify(audit).includes(secret) && !JSON.stringify(audit).includes(handle))
  await page.getByRole('button', { name: 'Revoke ' + handle }).click()
  await evaluate.click()
  await page.getByText('Release blocked.', { exact: false }).waitFor()
  await raw.fill('sk-fixture42Xk1UKF9tC27v0b')
  await page.waitForFunction(() => document.querySelector('.agent-redacted-text')?.textContent.startsWith('XCRYPT_API_KEY_'))
  await action.fill(await output.innerText())
  await evaluate.click()
  await page.getByText('High-risk credential — requires approval on every action.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Approve Once' }).click()
  await evaluate.click()
  await page.getByText('High-risk credential — requires approval on every action.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Deny (Send Decoy)' }).click()
  await mode.selectOption('strip')
}

async function verifyOfflineScan(context, page, width) {
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout })
  const cached = await page.evaluate(async () => (await Promise.all(
    (await caches.keys()).map(async key => (await (await caches.open(key)).keys()).map(request => new URL(request.url).pathname)),
  )).flat())
  for (const path of ['/models/mediapipe/vision_wasm_internal.wasm', '/models/mediapipe/blaze_face_short_range.tflite',
    '/models/paddle/det.onnx', '/models/paddle/rec.onnx', '/models/paddle/keys.txt']) {
    assert.ok(cached.includes(path), path + ' must be available offline')
  }
  assert.deepEqual(cached.filter(path => /ort.*\.wasm$/.test(path)), ['/ort/ort-wasm-simd-threaded.asyncify.wasm'])

  await context.setOffline(true)
  const response = await assertLayout(page, '/')
  assert.equal(response.fromServiceWorker(), true)
  assert.equal(await page.evaluate(() => navigator.onLine), false)
  assert.equal(await page.evaluate(() => crossOriginIsolated), true)
  await verifyThemes(page)
  await verifyGhostFlow(page)

  const raw = page.getByLabel('Raw DOM / page text')
  const output = page.locator('.agent-redacted-text')
  await raw.fill('Student Name:\nRobin Vale\nDB_PASSWORD="fictional only"\nPublic match score 88 - 91')
  const sanitized = await output.innerText()
  assert.equal(sanitized, 'Student Name:\n[REDACTED_NAME]\nDB_PASSWORD="[REDACTED_ENV_SECRET]"\nPublic match score 88 - 91')
  await page.locator('.agent-text-panel').getByRole('button', { name: 'Copy', exact: true }).click()
  assert.equal(await page.evaluate(() => window.copiedText), sanitized)

  // Clear the built-in text fixture so model assertions cannot pass on DOM findings.
  await page.getByRole('button', { name: 'Load Test Case' }).click()
  await page.getByRole('button', { name: 'Clear text' }).click()
  await regionAppears(page, 'aadhaar')
  await regionAppears(page, 'credit-card')
  await raw.fill('Owner lab@example.test')
  const auditFile = JSON.parse(await download(page, 'Download Audit JSON'))
  assert.ok(validateAudit(auditFile), JSON.stringify(validateAudit.errors))
  assert.ok(auditFile.entries.some(entry => entry.category === 'email' && entry.surface === 'text'))
  assert.ok(auditFile.entries.some(entry => entry.category === 'aadhaar' && entry.surface === 'image'))
  const leaked = /2345\s*6789\s*0124|4111\s*1111\s*1111\s*1111|sk-test4f8a2c9e|lab@example\.test|pilot@example\.test|98765\s*43210|ABCDE1234F|048216|sample-id-credentials/i
  const payloadText = await page.getByLabel('Sanitized outbound JSON payload').innerText()
  assert.doesNotMatch(JSON.stringify(auditFile), leaked)
  assert.doesNotMatch(payloadText, leaked)
  assert.equal(JSON.parse(payloadText).image.pixelsIncluded, false)

  // Revealing a region in the local preview must never change the exported pixels.
  const masked = await download(page, 'Download Safe Image')
  await page.getByRole('button', { name: 'Masked · Aadhaar', exact: true }).first().click()
  const afterReveal = await download(page, 'Download Safe Image')
  assert.deepEqual(afterReveal, masked)
  assert.equal(masked.subarray(1, 4).toString(), 'PNG')
  assert.ok(await page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    const { data } = ctx.getImageData(100, 160, 1, 1)
    return Array.from(data).join(',') === '32,37,43,255'
  }, [...masked]), 'The Aadhaar value area in the downloaded raster must be opaque')
  await page.getByRole('button', { name: 'Copy Safe Image' }).click()
  await page.waitForFunction(() => window.copiedImageSize > 0)

  await page.getByLabel('Upload screenshot').setInputFiles({ name: 'private-filename.jpg', mimeType: 'image/jpeg', buffer: portrait })
  await regionAppears(page, 'face')
  assert.doesNotMatch(await page.getByLabel('Sanitized outbound JSON payload').innerText(), /private-filename/)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'Results overflow')
  if (width === 1440) {
    for (const type of ['paste', 'drop']) {
      await page.locator('.agent-dropzone').evaluate((node, { bytes, type }) => {
        const files = new DataTransfer()
        files.items.add(new File([new Uint8Array(bytes)], type + '-fixture.jpg', { type: 'image/jpeg' }))
        const event = type === 'paste' ? new ClipboardEvent(type, { clipboardData: files, bubbles: true, cancelable: true })
          : new DragEvent(type, { dataTransfer: files, bubbles: true, cancelable: true })
        node.dispatchEvent(event)
      }, { bytes: [...portrait], type })
      await page.getByText(type + '-fixture.jpg', { exact: true }).waitFor()
      await regionAppears(page, 'face')
    }
    await page.getByRole('checkbox', { name: 'Blur faces' }).uncheck()
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(
      button => button.textContent === 'Download Safe Image' && !button.disabled), null, { timeout })
    assert.doesNotMatch(await page.getByLabel('Redaction audit log').innerText(), /REDACTED_FACE/)
    await page.getByRole('checkbox', { name: 'Blur faces' }).check()
    await regionAppears(page, 'face')
  }
  await page.getByRole('button', { name: 'Validate Payload Locally' }).click()
  await page.getByText(/Network requests issued: 0/).waitFor()

  if (width === 1440) {
    await page.getByRole('button', { name: 'Clear text' }).click()
    for (const [imageWidth, imageHeight] of [[1920, 1080], [2560, 1440]]) {
      for (const theme of ['dark', 'light']) {
        if (await page.locator('html').getAttribute('data-theme') !== theme) {
          await page.getByRole('button', { name: 'Switch to ' + theme + ' mode' }).click()
        }
        const result = await scanEditorFixture(page, imageWidth, imageHeight, theme)
        console.log('Offline editor ' + imageHeight + 'p ' + theme + ' ' + JSON.stringify(result))
        assert.deepEqual(result.recall, ['OpenAI-style key', 'GitHub-style key', 'JWT', '.env', 'IPv4', 'IPv6', 'Email'])
        assert.deepEqual(result.falsePositives, [])
        assert.deepEqual(result.status, [{ name: 'paddle', ok: true }, { name: 'face', ok: true }])
        const audit = JSON.parse(await download(page, 'Download Audit JSON'))
        assert.ok(validateAudit(audit), JSON.stringify(validateAudit.errors))
        const payload = JSON.parse(await page.getByLabel('Sanitized outbound JSON payload').innerText())
        assert.deepEqual(audit.entries, payload.audit)
      }
    }
  }
}

for (const channel of channels) {
  const browser = await chromium.launch({ channel, headless: true })
  try {
    for (const width of [1440, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } })
      try {
        const faults = []
        const external = []
        context.on('console', message => { if (message.type() === 'error') faults.push(message.text()) })
        context.on('weberror', event => faults.push(event.error().message))
        context.on('requestfailed', request => faults.push(request.url() + ' ' + request.failure()?.errorText))
        context.on('request', request => {
          if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== origin) external.push(request.url())
        })
        await context.addInitScript(expectedOrigin => {
          if (location.origin !== expectedOrigin || !navigator.clipboard) return
          navigator.clipboard.writeText = async text => { window.copiedText = text }
          navigator.clipboard.write = async ([item]) => { window.copiedImageSize = (await item.getType('image/png')).size }
        }, origin)
        await captureScanResults(context)

        const page = await context.newPage()
        await assertLayout(page, '/agent')
        await assertLayout(page, '/')
        await verifyThemes(page)
        await verifyPolicy(page)
        await verifyOfflineScan(context, page, width)
        assert.deepEqual(faults, [], 'Unexpected browser errors or failed requests')
        assert.deepEqual(external, [], 'External requests')
        console.log(channel + ' ' + width + 'px: both themes, no overflow, offline ghost actions and OCR/BlazeFace, opaque PNG, schema-valid audit, no errors or external HTTP requests')
      } finally {
        await context.close()
      }
    }
  } finally {
    await browser.close()
  }
}
