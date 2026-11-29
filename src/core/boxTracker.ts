export interface Rect { x: number; y: number; w: number; h: number }
export interface Region extends Rect { id: string; label: string }
interface Track { region: Region; seen: number }

// Ease inward edges while immediately expanding to cover the entire observed region.
function smooth(previous: Rect, next: Region): Region {
  const x = Math.min(next.x, (next.x + previous.x) / 2)
  const y = Math.min(next.y, (next.y + previous.y) / 2)
  const right = next.x + next.w
  const bottom = next.y + next.h
  return { ...next, x, y,
    w: Math.max(right, (right + previous.x + previous.w) / 2) - x,
    h: Math.max(bottom, (bottom + previous.y + previous.h) / 2) - y }
}

export class BoxTracker {
  private tracks = new Map<string, Track>()
  constructor(private readonly hold = 400) {}

  update(timestamp: number, regions: readonly Region[]) {
    this.active(timestamp)
    for (const next of regions) {
      const prev = this.tracks.get(next.id)
      this.tracks.set(next.id, { seen: timestamp, region: prev ? smooth(prev.region, next) : { ...next } })
    }
  }

  active(timestamp: number): Region[] {
    for (const [id, track] of this.tracks) {
      if (timestamp - track.seen > this.hold) this.tracks.delete(id)
    }
    return [...this.tracks.values()].map(track => ({ ...track.region }))
  }
}
