import { describe, expect, it } from 'vitest'
import { auditEntry } from './audit'

describe('sanitized audit log', () => {
  it('stores only allowlisted metadata', () => {
    const entry = auditEntry('detected', 'otp', 'gaming', 'webcam')
    expect(entry).toEqual({
      time: expect.any(String), action: 'detected', category: 'otp', mode: 'gaming', source: 'webcam',
    })
    expect(Object.keys(entry).sort()).toEqual(['action', 'category', 'mode', 'source', 'time'])
  })
  it('never serializes raw OCR text or custom rule values', () => {
    const secret = 'DB_PASSWORD=sk-live-123456789'
    const serialized = JSON.stringify(auditEntry('unblurred', secret, 'work', 'webcam'))
    expect(serialized).not.toContain('sk-live')
    expect(serialized).not.toContain('DB_PASSWORD')
    expect(JSON.parse(serialized).category).toBe('session')
  })
  it('preserves safe manual and custom categories', () => {
    expect(auditEntry('locked', 'manual', 'studio', 'screen').category).toBe('manual')
    expect(auditEntry('detected', 'custom', 'studio', 'screen').category).toBe('custom')
    expect(auditEntry('cleared', 'face', 'work', 'webcam').category).toBe('face')
  })
})
