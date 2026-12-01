import { expect, it, vi } from 'vitest'
import { CanvasPool } from './canvasPool'
import { FrameRing } from './ringBuffer'

it('reuses a fixed number of canvas slots across long sessions, pressure and clears', () => {
  const createElement = vi.fn(() => ({ width: 0, height: 0 }))
  vi.stubGlobal('document', { createElement })
  try {
    const pool = new CanvasPool(4, 960, 540)
    const ring = new FrameRing<{ close(): void; canvas: HTMLCanvasElement }>(4, 1500)
    const leased = new Set<HTMLCanvasElement>()
    for (let scan = 0; scan < 20_000; scan++) {
      const time = scan * 110
      const canvas = pool.acquire()
      if (canvas) {
        expect(leased.has(canvas)).toBe(false)
        leased.add(canvas)
        ring.push(time, { canvas, close: () => { leased.delete(canvas); pool.release(canvas) } })
      }
      ring.consume(time, frame => expect(leased.has(frame.canvas)).toBe(true))
      if (scan % 113 === 0) ring.clear()
    }
    ring.clear()
    expect(leased.size).toBe(0)
    expect(createElement).toHaveBeenCalledTimes(4)
    pool.dispose()
    for (const { value } of createElement.mock.results) expect([value.width, value.height]).toEqual([0, 0])
    expect(pool.acquire()).toBeUndefined()
  } finally { vi.unstubAllGlobals() }
})
