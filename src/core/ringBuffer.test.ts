import { expect, it, vi } from 'vitest'
import { FrameRing } from './ringBuffer'
import { BoxTracker } from './boxTracker'
const frame = () => ({ close: vi.fn() })

it('releases at exactly the requested delay', () => {
  const ring = new FrameRing(2, 1000)
  const a = frame()
  ring.push(125, a)
  const draw = vi.fn()
  expect(ring.consume(1124.99, draw)).toBe(false)
  expect(ring.consume(1125, draw)).toBe(true)
  expect(draw).toHaveBeenCalledWith(a, 125)
  expect(a.close).toHaveBeenCalledTimes(1)
  expect(ring.consume(1200, draw)).toBe(false)
})
it('preserves FIFO through wraps and closes evictions, consumed frames and queued frames exactly once', () => {
  const ring = new FrameRing(3, 0)
  const frames = Array.from({ length: 9 }, frame)
  const times: number[] = []
  frames.forEach((f, i) => {
    ring.push(i, f)
    if (i % 3 === 2) ring.consume(i, (_, t) => times.push(t))
  })
  expect(times).toEqual([0, 3, 6])
  ring.clear()
  ring.clear()
  expect(ring.size).toBe(0)
  frames.forEach(f => expect(f.close).toHaveBeenCalledTimes(1))
})
it('closes a borrowed frame even if drawing fails', () => {
  const ring = new FrameRing(1, 0)
  const f = frame()
  ring.push(0, f)
  expect(() => ring.consume(0, () => { throw Error('draw') })).toThrow()
  expect(f.close).toHaveBeenCalledTimes(1)
  expect(ring.size).toBe(0)
})

it('skips superseded releases without drawing them after a scheduling pause', () => {
  const ring = new FrameRing(4, 1000)
  const frames = Array.from({ length: 4 }, frame)
  frames.forEach((value, index) => ring.push(index * 400, value))
  const draw = vi.fn()
  expect(ring.nextRelease).toBe(1000)
  expect(ring.consumeLatest(1875, draw)).toBe(2)
  expect(draw).toHaveBeenCalledExactlyOnceWith(frames[2], 800)
  expect(ring.nextRelease).toBe(2200)
  expect(frames[3].close).not.toHaveBeenCalled()
  ring.clear()
  frames.forEach(value => expect(value.close).toHaveBeenCalledTimes(1))
})
it('flushes on delay change and accepts a new time origin', () => {
  const ring = new FrameRing(2, 0)
  const old = frame()
  ring.push(99, old)
  ring.setDelay(0)
  expect(ring.size).toBe(1)
  ring.setDelay(1000)
  expect(old.close).toHaveBeenCalledTimes(1)
  ring.push(0, frame())
  expect(ring.consume(0, vi.fn())).toBe(false)
  ring.clear()
})
it('rejects invalid capacity or timestamp before accepting ownership', () => {
  expect(() => new FrameRing(0, 0)).toThrow()
  const ring = new FrameRing(1, 0)
  ring.push(2, frame())
  const f = frame()
  expect(() => ring.push(1, f)).toThrow()
  expect(f.close).not.toHaveBeenCalled()
  ring.clear()
})
it('holds missed boxes for 400 ms and expires each track independently', () => {
  const tracker = new BoxTracker()
  const box = { x: 0.1, y: 0.1, w: 0.2, h: 0.2, id: 'otp', label: 'OTP' }
  tracker.update(0, [box, { ...box, id: 'mail' }])
  tracker.update(200, [box])
  expect(tracker.active(400)).toHaveLength(2)
  expect(tracker.active(401).map(b => b.id)).toEqual(['otp'])
  expect(tracker.active(601)).toEqual([])
})
it('smooths movement and covers the latest observation', () => {
  const tracker = new BoxTracker()
  const box = { x: 10, y: 10, w: 10, h: 10, id: 'a', label: 'Email' }
  tracker.update(0, [box])
  tracker.update(100, [{ ...box, x: 14, y: 8 }])
  expect(tracker.active(100)[0]).toMatchObject({ x: 12, y: 8, w: 12, h: 11 })
})
