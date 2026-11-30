import { chromium } from 'playwright-core'

const base = 'http://localhost:4173'
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
  args: ['--no-sandbox'],
})
const results = []
const failures = []

async function open(path, width = 390, height = 844) {
  const page = await browser.newPage({ viewport: { width, height } })
  const errors = []
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('pageerror', error => errors.push('pageerror: ' + error.message))
  await page.goto(base + path, { waitUntil: 'networkidle', timeout: 120_000 })
  const overflow = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
    body: document.body.scrollWidth,
  }))
  results.push({ path, width, overflow, errors })
  if (overflow.scroll > overflow.inner + 1 || overflow.body > overflow.inner + 1) failures.push(path + ' horizontal overflow')
  if (errors.length) failures.push(path + ' console errors: ' + errors.join(' | '))
  return { page, errors }
}

for (const path of ['/', '/studio', '/agent', '/output']) {
  const { page } = await open(path)
  await page.close()
}

// Agent Guard: sample screenshot + sanitized text + zero-secret payload.
{
  const { page, errors } = await open('/agent')
  await page.getByRole('button', { name: /Sample ID screenshot/i }).click()
  await page.waitForTimeout(500)
  const state = await page.evaluate(() => ({
    redacted: document.querySelector('.agent-redacted-text')?.textContent ?? '',
    payload: document.querySelector('.agent-json')?.textContent ?? '',
    masks: document.querySelectorAll('.region').length,
    status: document.querySelector('.ai-pill')?.textContent ?? '',
  }))
  results.push({ agentSample: { masks: state.masks, status: state.status, tokens: (state.redacted.match(/\[REDACTED_/g) ?? []).length } })
  if (!state.redacted.includes('[REDACTED_AADHAAR]')) failures.push('Agent Guard did not redact Aadhaar')
  if (!state.redacted.includes('[REDACTED_CARD]')) failures.push('Agent Guard did not redact card')
  if (state.payload.includes('2345 6789 0124') || state.payload.includes('4111 1111 1111 1111')) failures.push('Agent Guard payload leaked a raw secret')
  if (state.masks < 5) failures.push('Agent Guard sample masks missing')
  if (errors.length) failures.push('/agent interaction console errors: ' + errors.join(' | '))
  await page.close()
}

// Agent Guard: upload a synthetic screenshot and exercise the on-device worker.
{
  const { page, errors } = await open('/agent')
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 900
    canvas.height = 360
    const c = canvas.getContext('2d')
    c.fillStyle = '#ffffff'
    c.fillRect(0, 0, 900, 360)
    c.fillStyle = '#111111'
    c.font = '42px monospace'
    c.fillText('Aadhaar: 2345 6789 0124', 40, 100)
    c.fillText('Card: 4111 1111 1111 1111', 40, 180)
    c.fillText('API_KEY=sk-demo4f8a2c9e', 40, 260)
    return canvas.toDataURL('image/png')
  })
  const buffer = Buffer.from(dataUrl.split(',')[1], 'base64')
  await page.setInputFiles('input[type=file]', { name: 'ocr-check.png', mimeType: 'image/png', buffer })
  let status = ''
  try {
    await page.waitForFunction(() => {
      const text = document.querySelector('.ai-pill')?.textContent ?? ''
      return !text.includes('Loading') && !document.querySelector('.agent-scanning')
    }, { timeout: 90_000 })
    status = await page.locator('.ai-pill').innerText()
  } catch {
    status = 'timeout: ' + await page.locator('.ai-pill').innerText().catch(() => 'missing')
  }
  const masks = await page.locator('.region').count()
  results.push({ agentOcr: { status, masks } })
  if (errors.length) failures.push('/agent OCR console errors: ' + errors.join(' | '))
  await page.close()
}

// Broadcast Output popup from the studio.
{
  const { page, errors } = await open('/studio', 1280, 800)
  const [popup] = await Promise.all([
    page.waitForEvent('popup', { timeout: 15_000 }),
    page.getByRole('button', { name: /Broadcast Output/i }).click(),
  ])
  await popup.waitForLoadState('networkidle')
  await popup.waitForTimeout(1200)
  const popupState = await popup.evaluate(() => ({
    url: window.location.pathname,
    canvas: !!document.querySelector('canvas[data-airgap-output]'),
    standby: !!document.querySelector('.output-standby'),
  }))
  results.push({ outputPopup: popupState })
  if (popupState.url !== '/output' || !popupState.canvas) failures.push('Broadcast Output popup failed')
  if (errors.length) failures.push('/studio interaction console errors: ' + errors.join(' | '))
  await popup.close()
  await page.close()
}

console.log(JSON.stringify({ results, failures }, null, 2))
await browser.close()
if (failures.length) process.exitCode = 1
