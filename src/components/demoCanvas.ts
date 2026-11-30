import { WIDTH as W, HEIGHT as H, demoFields } from '../adapters/mockScene'
import type { DemoState } from '../adapters/PerceptionAdapter'

type Ctx = CanvasRenderingContext2D
const mono = '"IBM Plex Mono", monospace'
function type(c: Ctx, text: string, x: number, y: number, size: number, color: string, font = mono) {
  c.font = size + 'px ' + font
  c.fillStyle = color
  c.fillText(text, x, y)
}

function makeTerrain() {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const c = canvas.getContext('2d')!
  c.fillStyle = '#111a1c'
  c.fillRect(0, 0, W, H)
  // An isometric wireframe height field makes movement easy to see behind the masks.
  const altitude = (x: number, y: number) => {
    const peak = (a: number, b: number, scale: number, h: number) =>
      h * Math.exp(-((x-a)**2 + (y-b)**2) / scale)
    const ridge = peak(-3, 0, 30, 124) + peak(5, -5, 18, 87) + peak(-9, 5, 16, 60)
    return ridge * (0.85 + 0.13 * Math.sin(x * 0.9 + y * 0.6) + 0.09 * Math.cos(y * 1.25 - x))
  }
  const project = (x: number, y: number) => [292 + (x-y)*13, 320 + (x+y)*6 - altitude(x,y)]
  c.save()
  c.beginPath()
  c.rect(0, 95, 594, 372)
  c.clip()
  for (let j = -16; j < 16; j += 0.5) {
    for (let i = -16; i < 16; i += 0.5) {
      const corners = [[i,j],[i+0.5,j],[i+0.5,j+0.5],[i,j+0.5]].map(([x,y]) => project(x,y))
      const height = Math.min(1, altitude(i,j)/105)
      c.beginPath()
      corners.forEach(([x,y], n) => n ? c.lineTo(x,y) : c.moveTo(x,y))
      c.closePath()
      c.fillStyle = 'rgb(' + [24+height*37,35+height*31,33+height*16].map(Math.round).join(',') + ')'
      c.fill()
      c.strokeStyle = 'rgba(' + Math.round(95+height*133) + ',' + Math.round(131+height*64) + ',112,' + (0.35+height*0.5) + ')'
      c.lineWidth = 0.75
      c.stroke()
    }
  }
  c.restore()
  return canvas
}

let terrain: HTMLCanvasElement | undefined
export function drawDemo(c: Ctx, state: DemoState, timestamp: number) {
  terrain ??= makeTerrain()
  c.drawImage(terrain, 0, 0)
  c.fillStyle = '#0e1516'
  c.fillRect(0, 0, W, 55)
  c.fillStyle = '#242f30'
  c.fillRect(0, 54, W, 1)
  for (let i = 0; i < 3; i++) {
    c.fillStyle = ['#ce9f5f','#687774','#414f4c'][i]
    c.beginPath(); c.arc(27 + i*15, 28, 4.2, 0, Math.PI*2); c.fill()
  }
  type(c, 'relay.local / session', 86, 33, 15, '#a7b4ad')
  type(c, 'PRIVATE LINK', 815, 33, 14, '#92a69c')
  type(c, 'TACTICAL OVERVIEW', 28, 101, 14, '#a9b5aa')
  type(c, 'Relay terrain', 26, 145, 37, '#ecede0', 'Barlow, sans-serif')
  type(c, 'N', 551, 126, 14, '#cdb180')
  c.fillStyle = '#cdb180'
  c.beginPath(); c.moveTo(556, 133); c.lineTo(551, 150); c.lineTo(561, 150); c.fill()
  const sweep = 40 + (timestamp * 0.045) % 507
  const light = c.createLinearGradient(sweep-33,0,sweep,0)
  light.addColorStop(0, 'rgba(173,216,157,0)')
  light.addColorStop(1, 'rgba(173,216,157,0.07)')
  c.fillStyle = light; c.fillRect(sweep-33,160,33,278)
  c.fillStyle = '#455851'; c.fillRect(sweep,160,1,278)
  type(c, 'GRID 07   /   28.61 N   77.21 E', 27, 464, 13, '#b0beb0')
  c.fillStyle = '#1b2425'; c.fillRect(594,55,366,435)
  c.fillStyle = '#42504c'; c.fillRect(594,55,1,435)
  type(c, { gaming: 'Session details', work: 'Environment', 'studio': 'Identity record' }[state.preset], 620, 112, 29, '#ecede4', 'Barlow, sans-serif')
  for (const f of demoFields(state)) {
    const x = f.x * W, y = f.y * H
    if (f.id === 'popup') {
      c.fillStyle = '#29312f'; c.fillRect(x-18,y-50,285,101)
      c.strokeStyle = '#ba9a69'; c.strokeRect(x-18,y-50,285,101)
    }
    type(c, f.caption, x, y-13, 14, '#9eaea5')
    type(c, f.text, x+6, y+23, 21, '#e8eae0')
    if (f.id !== 'popup') { c.fillStyle = '#39433f'; c.fillRect(x,y+54,302,1) }
  }
  c.fillStyle = '#101819'; c.fillRect(0,490,W,50)
  c.fillStyle = '#33403c'; c.fillRect(0,490,W,1)
  c.fillStyle = '#64d5a9'; c.beginPath(); c.arc(30, 514, 3, 0, Math.PI*2); c.fill()
  type(c, 'RELAY CONNECTED', 41, 519, 13, '#a6bc9f')
  type(c, 'SYNTHETIC FEED', 785, 519, 13, '#92a39a')
}
