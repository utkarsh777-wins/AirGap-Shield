import { useEffect, useRef, type RefObject } from 'react'
import type { Region } from '../../core/boxTracker'
import type { Style } from '../../store/session'
import { paintMask } from '../masks'

interface Props {
  src: string
  regions: readonly Region[]
  revealed: ReadonlySet<string>
  style: Style
  intensity: number
  canvasRef: RefObject<HTMLCanvasElement | null>
}

/** Draws the local screenshot and paints masks on detected credential boxes. */
export function RedactedImage({ src, regions, revealed, style, intensity, canvasRef }: Props) {
  const scratch = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    let active = true
    const image = new Image()
    image.onload = () => {
      if (!active) return
      const canvas = canvasRef.current
      if (!canvas) return
      const max = 1400
      const scale = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight))
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      const c = canvas.getContext('2d')!
      c.clearRect(0, 0, canvas.width, canvas.height)
      c.drawImage(image, 0, 0, canvas.width, canvas.height)
      if (!scratch.current) scratch.current = document.createElement('canvas')
      for (const region of regions) {
        if (!revealed.has(region.id)) paintMask(c, scratch.current, region, style, intensity, false)
      }
    }
    image.src = src
    return () => { active = false }
  }, [src, regions, revealed, style, intensity, canvasRef])

  return <canvas ref={canvasRef} className="agent-image-canvas" aria-label="Local screenshot with detected secrets masked"/>
}
