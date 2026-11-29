import type { Region } from '../core/boxTracker'
import type { Style } from '../store/session'

export function paintMask(c: CanvasRenderingContext2D, scratch: HTMLCanvasElement, r: Region, style: Style) {
  const x = Math.floor(r.x*c.canvas.width), y = Math.floor(r.y*c.canvas.height)
  const w = Math.max(1, Math.ceil((r.x+r.w)*c.canvas.width)-x)
  const h = Math.max(1, Math.ceil((r.y+r.h)*c.canvas.height)-y)
  c.save()
  c.beginPath(); c.rect(x,y,w,h); c.clip()
  if (style === 'solid') {
    c.fillStyle = '#232622'; c.fillRect(x,y,w,h)
  } else {
    // Downsample first for a pixelated fallback on browsers without canvas filters.
    scratch.width = Math.max(1, Math.ceil(w / 13))
    scratch.height = Math.max(1, Math.ceil(h / 13))
    const s = scratch.getContext('2d')!
    s.drawImage(c.canvas,x,y,w,h,0,0,scratch.width,scratch.height)
    c.imageSmoothingEnabled = style === 'blur'
    c.fillStyle = '#363930'; c.fillRect(x,y,w,h)
    if (style === 'blur') c.filter = 'blur(5px)'
    c.drawImage(scratch,x-2,y-2,w+4,h+4)
  }
  c.restore()
  c.strokeStyle = '#cca66a'; c.lineWidth = 1.6; c.setLineDash([6,4])
  c.strokeRect(x+0.8,y+0.8,w-1.6,h-1.6); c.setLineDash([])
}
