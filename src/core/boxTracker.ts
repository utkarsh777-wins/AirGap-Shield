export interface Rect { x: number; y: number; w: number; h: number }
export interface Region extends Rect { id: string; label: string; confidence?: number; source?: string }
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
  private sequence = 0
  constructor(private readonly hold = 400, private readonly spatial = false) {}

  update(timestamp: number, regions: readonly Region[], hold = this.hold) {
    if (!this.spatial) this.active(timestamp)
    const matched = new Set<string>()
    for (const next of regions) {
      let id = next.id
      if (this.spatial) {
        let best = 0.2
        id = ''
        for (const [candidate, track] of this.tracks) {
          if (matched.has(candidate) || track.region.label !== next.label) continue
          const old = track.region
          const area = Math.max(0, Math.min(old.x + old.w, next.x + next.w) - Math.max(old.x, next.x))
            * Math.max(0, Math.min(old.y + old.h, next.y + next.h) - Math.max(old.y, next.y))
          const overlap = area / Math.max(0.000001, old.w * old.h + next.w * next.h - area)
          if (overlap > best) { best = overlap; id = candidate }
        }
        if (!id) id = 'track-' + ++this.sequence
      }
      matched.add(id)
      const prev = this.tracks.get(id)
      const region = { ...next, id }
      this.tracks.set(id, { seen: timestamp, region: prev ? smooth(prev.region, region) : region })
    }
    this.active(timestamp, hold)
  }

  active(timestamp: number, hold = this.hold): Region[] {
    for (const [id, track] of this.tracks) {
      if (timestamp - track.seen > hold) this.tracks.delete(id)
    }
    return [...this.tracks.values()].map(track => ({ ...track.region }))
  }

  oldestAge(timestamp: number): number {
    let age = 0
    for (const track of this.tracks.values()) age = Math.max(age, timestamp - track.seen)
    return age
  }
}
