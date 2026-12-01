export type Delay = number
export interface OwnedFrame { close(): void }
interface Entry<T> { timestamp: number; frame: T }

/** Ownership transfers on successful push. A consumer borrows a frame only during its callback. */
export class FrameRing<T extends OwnedFrame> {
  private readonly slots: (Entry<T> | undefined)[]
  private head = 0
  private count = 0
  private last = -Infinity

  constructor(readonly capacity: number, private delay: Delay) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('Positive capacity required')
    this.slots = new Array(capacity)
  }

  get size() { return this.count }
  get nextRelease() {
    const next = this.slots[this.head]
    return next ? next.timestamp + this.delay : undefined
  }

  push(timestamp: number, frame: T) {
    if (!Number.isFinite(timestamp) || timestamp < this.last) throw new RangeError('Timestamps must be monotonic')
    if (this.count === this.capacity) this.shift().frame.close()
    this.slots[(this.head + this.count) % this.capacity] = { timestamp, frame }
    this.last = timestamp
    this.count++
  }

  consume(now: number, draw: (frame: T, timestamp: number) => void): boolean {
    const next = this.slots[this.head]
    if (!next || now - next.timestamp < this.delay) return false
    const { frame, timestamp } = this.shift()
    try { draw(frame, timestamp) } finally { frame.close() }
    return true
  }

  consumeLatest(now: number, draw: (frame: T, timestamp: number) => void) {
    let skipped = 0
    while (this.count > 1) {
      const next = this.slots[(this.head + 1) % this.capacity]!
      if (now < next.timestamp + this.delay) break
      this.shift().frame.close()
      skipped++
    }
    this.consume(now, draw)
    return skipped
  }

  setDelay(delay: Delay) {
    if (this.delay !== delay) {
      this.clear()
      this.delay = delay
    }
  }

  clear() {
    while (this.count) this.shift().frame.close()
    this.last = -Infinity
  }

  private shift() {
    const entry = this.slots[this.head]!
    this.slots[this.head] = undefined
    this.head = (this.head + 1) % this.capacity
    this.count--
    return entry
  }
}
