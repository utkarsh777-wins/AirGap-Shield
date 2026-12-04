import { describe, expect, it, vi } from 'vitest'
import { defaultAgentPolicy } from '../core/policy'
import { scanImage } from '../workers/scanner'
import { mapTileBox, mergeTileBoxes, ocrTiles, type OcrBox } from './ocrTiles'

function box(x: number, y: number, w: number, h: number): OcrBox {
  return { x, y, w, h, score: 0.95, crop: { centerX: x + w / 2, centerY: y + h / 2, width: w, height: h, angle: 0 } }
}

const jwt = 'eyJfixture.eyJpayload.fixtureSignature'
const sizes = [[1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]]

describe('full-resolution screenshot OCR', () => {
  it.each(sizes)('covers a complete credential at %i×%i', async (width, height) => {
    const tiles = ocrTiles(width, height)
    expect(Boolean(tiles)).toBe(width > 1280 || height > 960)
    const firstRow = tiles?.filter(tile => tile.y === 0)
    const seam = firstRow?.[0].w ?? width / 2
    const left = seam - 430
    const right = seam + 206
    const top = 100
    const lineHeight = 16
    const original = box(left, top, right - left, lineHeight)
    const geometry = tiles ? mergeTileBoxes(tiles.flatMap(tile => {
      const start = Math.max(tile.x, left)
      const end = Math.min(tile.x + tile.w, right)
      if (tile.y > top || end <= start) return []
      const mapped = mapTileBox(box(start - tile.x, top - tile.y, end - start, lineHeight), tile)
      expect(mapped.box.x).toBe(start)
      expect(mapped.box.crop.centerX).toBe((start + end) / 2)
      return [mapped]
    })) : [original]

    expect(geometry).toEqual([original])
    const recognize = vi.fn((crop: OcrBox) => crop.x === left && crop.x + crop.w === right ? jwt : 'eyJfixture')
    const close = vi.fn()
    const result = await scanImage({
      bitmap: { width, height, close } as unknown as ImageBitmap,
      policy: { ...defaultAgentPolicy, blurFaces: false },
    }, {
      paddle: async () => ({
        init: async () => {}, dispose: () => {},
        scan: async () => geometry.map((crop, index) => ({
          id: 'recognized-' + index, text: recognize(crop), type: 'text',
          x: crop.x / width, y: crop.y / height, w: crop.w / width, h: crop.h / height,
        })),
      }),
      face: async () => { throw new Error('Face detection is disabled for this test') },
    })
    expect(recognize).toHaveBeenCalledExactlyOnceWith(original)
    expect(result.regions).toHaveLength(1)
    const [mask] = result.regions
    expect(mask.label).toBe('jwt')
    expect(mask.x * width).toBeLessThan(left)
    expect((mask.x + mask.w) * width).toBeGreaterThan(right)
    expect(mask.y * height).toBeLessThan(top)
    expect((mask.y + mask.h) * height).toBeGreaterThan(top + lineHeight)
    expect(close).toHaveBeenCalledOnce()
  })

  it('maps both axes and suppresses duplicates without joining nearby lines', () => {
    const tiles = ocrTiles(1920, 1080)!
    const lowerRight = tiles.at(-1)!
    const target = box(990, 401, 33, 14)
    const duplicate = mapTileBox(box(target.x - lowerRight.x, target.y - lowerRight.y, target.w, target.h), lowerRight)
    expect(duplicate.box).toEqual(target)
    const nextLine = box(990, 419, 34, 14)
    expect(mergeTileBoxes([duplicate, mapTileBox(target, tiles[0]), mapTileBox(nextLine, tiles[0])]))
      .toEqual([target, nextLine])
  })
})
