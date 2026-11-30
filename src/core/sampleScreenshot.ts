import type { Region } from './boxTracker'

export interface SampleScreenshot {
  dataUrl: string
  regions: Region[]
  text: string
}

interface Field {
  id: string
  label: string
  value: string
  x: number
  y: number
}

const fields: Field[] = [
  { id: 'sample-aadhaar', label: 'AADHAAR NUMBER', value: '2345 6789 0124', x: 76, y: 176 },
  { id: 'sample-pan', label: 'PAN NUMBER', value: 'ABCDE1234F', x: 76, y: 272 },
  { id: 'sample-phone', label: 'PHONE', value: '+91 98765 43210', x: 76, y: 368 },
  { id: 'sample-card', label: 'PAYMENT CARD', value: '4111 1111 1111 1111', x: 540, y: 176 },
  { id: 'sample-api', label: 'API KEY', value: 'sk-demo4f8a2c9e', x: 540, y: 272 },
  { id: 'sample-email', label: 'ACCOUNT EMAIL', value: 'pilot@example.test', x: 540, y: 368 },
]

/**
 * A deterministic, dependency-free credential screenshot used by the Agent
 * Guard sample button. Its boxes are the same normalized rectangles the mock
 * scene uses, so the redactor preview is accurate even before OCR weights load.
 */
export function createSampleScreenshot(): SampleScreenshot {
  const canvas = document.createElement('canvas')
  canvas.width = 960
  canvas.height = 540
  const c = canvas.getContext('2d')!
  c.fillStyle = '#090b0e'
  c.fillRect(0, 0, 960, 540)

  const card = (x: number) => {
    c.fillStyle = '#12161c'
    c.strokeStyle = '#222935'
    c.lineWidth = 1
    c.beginPath()
    c.roundRect(x, 102, 360, 330, 12)
    c.fill()
    c.stroke()
  }
  card(56)
  card(520)

  c.fillStyle = '#d4a359'
  c.font = '600 13px ui-monospace, monospace'
  c.fillText('CLOUD AGENT MEMORY · ACCOUNT SNAPSHOT', 56, 62)
  c.fillStyle = '#8b95a3'
  c.font = '12px ui-monospace, monospace'
  c.fillText('browser://agent-memory / profile / credentials', 56, 84)
  c.fillStyle = '#34d399'
  c.beginPath()
  c.arc(866, 56, 4, 0, Math.PI * 2)
  c.fill()
  c.fillStyle = '#8b95a3'
  c.fillText('live page', 882, 60)

  const regions: Region[] = []
  for (const field of fields) {
    c.fillStyle = '#8b95a3'
    c.font = '600 11px ui-monospace, monospace'
    c.fillText(field.label, field.x, field.y - 24)
    c.fillStyle = '#e9edf2'
    c.font = '26px ui-monospace, monospace'
    c.fillText(field.value, field.x, field.y)

    const width = Math.min(c.measureText(field.value).width + 20, 330)
    regions.push({
      id: field.id,
      label: field.id.replace('sample-', '').replace('api', 'api-key'),
      x: (field.x - 8) / 960,
      y: (field.y - 30) / 540,
      w: width / 960,
      h: 40 / 540,
    })
  }

  c.fillStyle = '#8b95a3'
  c.font = '11px ui-monospace, monospace'
  c.fillText('Screenshot captured by the local agent runtime. No upload has occurred.', 56, 476)

  const text = [
    'Cloud agent memory snapshot',
    'Aadhaar: 2345 6789 0124',
    'PAN: ABCDE1234F',
    'Phone: +91 98765 43210',
    'Payment card: 4111 1111 1111 1111',
    'API_KEY=sk-demo4f8a2c9e',
    'Account email: pilot@example.test',
    'Verification OTP 048216',
  ].join('\n')

  return { dataUrl: canvas.toDataURL('image/png'), regions, text }
}
