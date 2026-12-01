import type { Region } from '../core/boxTracker'
import type { Style } from '../store/session'

export function paintPrivacyScreen(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas
  ctx.fillStyle = '#090b0e'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#e9edf2'
  ctx.font = '600 24px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('Privacy hold', width / 2, height / 2)
}

// Fast mask painting: downsample only the mask rectangle into a reusable offscreen
// canvas, then upscale it with smoothing (blur) or nearest-neighbour (pixelate).
// This avoids the expensive per-frame `ctx.filter = blur()` path on low-end devices.
export function paintMask(c: CanvasRenderingContext2D, scratch: HTMLCanvasElement, r: Region, style: Style, intensity: number, outline = false) {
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
    // 1% intensity ≈ a soft 9px block; 100% ≈ a heavy 20px blur or 24px pixelate.
    const block = style === 'pixelate' ? 8 + intensity * 0.16 : 8 + intensity * 0.12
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
  if (outline) {
    c.strokeStyle = '#d4a359'
    c.lineWidth = 1.5
    c.strokeRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5)
  }
  c.restore()
}
