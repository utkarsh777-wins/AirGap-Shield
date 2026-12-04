export interface OcrBox {
  x: number; y: number; w: number; h: number; score: number
  crop: { centerX: number; centerY: number; width: number; height: number; angle: number }
}

export interface Tile {
  x: number; y: number; w: number; h: number
}

interface TiledBox {
  box: OcrBox
  tile: Tile
}

const tileWidth = 1088
const tileHeight = 832
const overlap = 160

function offsets(length: number, size: number): number[] {
  if (length <= size) return [0]
  const distance = length - size
  const intervals = Math.ceil(distance / (size - overlap))
  return Array.from({ length: intervals + 1 }, (_, index) => Math.round(index * distance / intervals))
}

/** A null plan keeps the small-image detector path unchanged. */
export function ocrTiles(width: number, height: number): Tile[] | null {
  if (width <= 1280 && height <= 960) return null
  return offsets(height, tileHeight).flatMap(y => offsets(width, tileWidth)
    .map(x => ({ x, y, w: Math.min(tileWidth, width), h: Math.min(tileHeight, height) })))
}

export function mapTileBox(box: OcrBox, tile: Tile): TiledBox {
  return { tile, box: { ...box, x: box.x + tile.x, y: box.y + tile.y,
    crop: { ...box.crop, centerX: box.crop.centerX + tile.x, centerY: box.crop.centerY + tile.y } } }
}

function sameDetection(a: TiledBox, b: TiledBox): boolean {
  if (a.tile === b.tile) return false
  const left = a.box, right = b.box
  const overlapX = Math.min(left.x + left.w, right.x + right.w) - Math.max(left.x, right.x)
  const overlapY = Math.min(left.y + left.h, right.y + right.h) - Math.max(left.y, right.y)
  if (overlapX > 0 && overlapY > 0) {
    const intersection = overlapX * overlapY
    if (intersection / (left.w * left.h + right.w * right.h - intersection) >= 0.55) return true
  }
  if (a.tile.x === b.tile.x || overlapY < Math.min(left.h, right.h) * 0.7
    || Math.abs(left.y + left.h / 2 - right.y - right.h / 2) > Math.min(left.h, right.h) * 0.35) return false

  // Require an internal tile edge on the same baseline before stitching fragments.
  const [earlier, later] = a.tile.x < b.tile.x ? [a, b] : [b, a]
  const seam = earlier.tile.x + earlier.tile.w
  const tolerance = Math.max(3, Math.min(left.h, right.h) * 0.55)
  const clipped = (seam - (earlier.box.x + earlier.box.w) <= tolerance && later.box.x + later.box.w > seam)
    || (later.box.x - later.tile.x <= tolerance && earlier.box.x < later.tile.x)
  return clipped && overlapX >= -tolerance
}

/** Merge in source pixels before recognition so CTC sees the original, uninterrupted line. */
export function mergeTileBoxes(detections: TiledBox[]): OcrBox[] {
  const groups: TiledBox[][] = []
  for (const detection of [...detections].sort((a, b) => b.box.score - a.box.score)) {
    const matches = groups.filter(group => group.some(member => sameDetection(detection, member)))
    if (matches.length === 0) {
      groups.push([detection])
      continue
    }
    matches[0].push(detection)
    for (const group of matches.slice(1)) {
      matches[0].push(...group)
      groups.splice(groups.indexOf(group), 1)
    }
  }
  return groups.map(group => {
    const anchor = group[0].box
    const boxes = group.map(({ box }) => box)
    const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y))
    const w = Math.max(...boxes.map(box => box.x + box.w)) - x
    const h = Math.max(...boxes.map(box => box.y + box.h)) - y
    if (w - anchor.w <= anchor.h * 0.35 && h - anchor.h <= anchor.h * 0.35) return { ...anchor, x, y, w, h }
    return { x, y, w, h, score: anchor.score, crop: { centerX: x + w / 2, centerY: y + h / 2, width: w, height: h, angle: 0 } }
  }).sort((a, b) => a.y - b.y || a.x - b.x)
}
