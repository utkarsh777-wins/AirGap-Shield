import type { Rect } from '../core/imageRegion'
import type { MaskStyle } from '../core/policy'

// Fast mask painting: downsample only the mask rectangle into a reusable offscreen
// canvas, then upscale it with smoothing (blur) or nearest-neighbour (pixelate).
// This avoids the expensive `ctx.filter = blur()` path on low-end devices.
export function paintMask(c: CanvasRenderingContext2D, scratch: HTMLCanvasElement, r: Rect, style: MaskStyle) {
  const x = Math.max(0, Math.floor(r.x * c.canvas.width))
  const y = Math.max(0, Math.floor(r.y * c.canvas.height))
  const w = Math.min(c.canvas.width, Math.ceil((r.x + r.w) * c.canvas.width)) - x
  const h = Math.min(c.canvas.height, Math.ceil((r.y + r.h) * c.canvas.height)) - y
  if (w <= 0 || h <= 0) return
  c.save()
  if (style === 'solid') {
    c.fillStyle = '#20252b'
    c.fillRect(x, y, w, h)
  } else {
    const block = style === 'pixelate' ? 17 : 15
    const sw = Math.max(1, Math.ceil(w / block)), sh = Math.max(1, Math.ceil(h / block))
    // Reuse the largest allocated backing store. Only sample the current mask rectangle.
    if (scratch.width < sw) scratch.width = sw
    if (scratch.height < sh) scratch.height = sh
    const s = scratch.getContext('2d')!
    s.imageSmoothingEnabled = style === 'blur'
    s.drawImage(c.canvas, x, y, w, h, 0, 0, sw, sh)
    c.imageSmoothingEnabled = style === 'blur'
    c.drawImage(scratch, 0, 0, sw, sh, x, y, w, h)
  }
  c.restore()
}
