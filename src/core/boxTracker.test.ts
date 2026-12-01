import { expect, it } from 'vitest'
import { BoxTracker } from './boxTracker'

it('keeps local masks visible through slow rescans and expires missed tracks', () => {
  const tracker = new BoxTracker(1200, true)
  const box = { id: 'ocr-0', label: 'name', x: 0.1, y: 0.1, w: 0.2, h: 0.1 }
  tracker.update(1200, [box])
  expect(tracker.active(2450, 3200)).toHaveLength(1)
  expect(tracker.oldestAge(2450)).toBe(1250)
  tracker.update(2600, [])
  expect(tracker.active(2600, 3200)).toHaveLength(0)
})

it('keeps spatial identity when OCR ordering changes and inference exceeds the hold time', () => {
  const tracker = new BoxTracker(1200, true)
  const left = { id: 'ocr-0', label: 'email', x: 0.1, y: 0.1, w: 0.2, h: 0.1 }
  const right = { ...left, id: 'ocr-1', x: 0.6 }
  tracker.update(0, [left, right])
  const initial = tracker.active(0)
  tracker.update(2500, [{ ...right, id: 'ocr-0' }, { ...left, id: 'ocr-1', x: 0.11 }])
  expect(tracker.active(2500).map(box => box.id)).toEqual(initial.map(box => box.id))
  expect(tracker.active(3700)).toHaveLength(2)
  expect(tracker.active(3701)).toHaveLength(0)
})

it('never reuses an expired reveal identity for a new secret at another location', () => {
  const tracker = new BoxTracker(1200, true)
  const box = { id: 'ocr-0', label: 'otp', x: 0.1, y: 0.1, w: 0.2, h: 0.1 }
  tracker.update(0, [box])
  const first = tracker.active(0)[0].id
  tracker.update(1300, [{ ...box, x: 0.7 }])
  expect(tracker.active(1300)).toHaveLength(1)
  expect(tracker.active(1300)[0].id).not.toBe(first)
})
