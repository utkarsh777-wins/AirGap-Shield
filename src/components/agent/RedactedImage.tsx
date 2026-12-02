import { useEffect, useRef } from 'react'
import type { ImageRegion } from '../../core/imageRegion'
import type { MaskStyle } from '../../core/policy'
import { paintMask } from '../masks'

interface Props {
  raster: HTMLCanvasElement
  regions: readonly ImageRegion[]
  revealed: ReadonlySet<string>
  style: MaskStyle
}

export function RedactedImage({ raster, regions, revealed, style }: Props) {
  const preview = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = preview.current!
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    canvas.width = raster.width
    canvas.height = raster.height
    ctx.drawImage(raster, 0, 0)
    const scratch = document.createElement('canvas')
    for (const region of regions) {
      if (region.label === 'unreadable') paintMask(ctx, scratch, region, 'solid')
      else if (!revealed.has(region.id)) paintMask(ctx, scratch, region, style)
    }
  }, [raster, regions, revealed, style])

  return <canvas ref={preview} className="agent-image-canvas" aria-label="Local screenshot with detected secrets masked"/>
}
