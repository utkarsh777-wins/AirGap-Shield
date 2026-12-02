import { describe, expect, it } from 'vitest'
import { detect, entropy, luhn, verhoeff } from './riskEngine'
import { defaultAgentPolicy, parseAgentPolicy, type AgentPolicy } from './policy'

const all = defaultAgentPolicy
const limited: AgentPolicy = { ...all, enabled: ['otp', 'ipv4', 'ipv6', 'email', 'discord', 'discord-token'] }

it.each([
  ['Student Name: Anika Sharma', 'name', 'Anika Sharma'],
  ['Name Arjun Mehta', 'name', 'Arjun Mehta'],
  ['Registration number: STU-17', 'id-number', 'STU-17'],
  ['Reg. No. G2026', 'id-number', 'G2026'],
  ['Roll No: 045', 'id-number', '045'],
  ['ID No. R-42', 'id-number', 'R-42'],
  ['D.O.B.: 12 Mar 2001', 'dob', '12 Mar 2001'],
  ['Address: 12 Park Road, Unit B', 'address', '12 Park Road, Unit B'],
  ['Phone: (202) 555-0107', 'phone', '(202) 555-0107'],
  ['Guardian Name: Rowan Brook', 'name', 'Rowan Brook'],
  ['Participant Name: Robin Vale', 'name', 'Robin Vale'],
  ['Father Name: Rowan Brook', 'name', 'Rowan Brook'],
  ['S/o: Rowan Brook', 'name', 'Rowan Brook'],
  ['D/o: Rowan Brook', 'name', 'Rowan Brook'],
  ['C/o: 84 Paper Lane', 'address', '84 Paper Lane'],
  ['Roll Number: QA-2R71', 'id-number', 'QA-2R71'],
  ['Student ID: QA-8E52', 'id-number', 'QA-8E52'],
  ['Valid Upto: 08/2030', 'expiry-date', '08/2030'],
])('detects only the form value in %s', (text, kind, value) => {
  const start = text.indexOf(value)
  expect(detect(text, all)).toEqual([{ kind, value, start, end: start + value.length }])
  expect(detect(text, limited)).toEqual([])
})

it('includes aligned address continuations with textual cues and stops at the next field', () => {
  const text = 'Address: 84 Paper Lane\nUnit 9, North Ward\nExample City 123456\nName: Rowan Brook'
  expect(detect(text, all).map(({ kind, value }) => [kind, value])).toEqual([
    ['address', '84 Paper Lane\nUnit 9, North Ward\nExample City 123456'], ['name', 'Rowan Brook'],
  ])
})

describe('OCR region detectors', () => {
  it.each([
    ['aadhaar', 'ID 2345 6789 0124', '2345 6789 0124'], ['aadhaar', '234567890124', '234567890124'],
    ['pan', 'PAN ABCDE1234F', 'ABCDE1234F'], ['upi', 'pay demo.42@okaxis', 'demo.42@okaxis'],
    ['otp', 'OTP: 0042', '0042'], ['otp', 'Your code is 129945', '129945'],
    ['otp', 'verify with 54321', '54321'], ['otp', '129945 is your OTP', '129945'],
    ['ipv4', 'server 192.168.0.1', '192.168.0.1'], ['ipv6', '[2001:db8::12]', '2001:db8::12'],
    ['ipv6', 'host ::1', '::1'], ['ipv6', 'host 2001:db8:0:0:0:0:0:1', '2001:db8:0:0:0:0:0:1'],
    ['discord', 'Lobby#1234', 'Lobby#1234'], ['email', 'mail player@example.test', 'player@example.test'],
    ['jwt', 'eyJdemo.eyJpayload.signed', 'eyJdemo.eyJpayload.signed'],
    ['api-key', 'sk-demo12345678', 'sk-demo12345678'], ['api-key', 'ghp_demo12345678', 'ghp_demo12345678'],
    ['api-key', 'AIzaDemo12345678', 'AIzaDemo12345678'], ['api-key', 'AKIA0000000000000000', 'AKIA0000000000000000'],
    ['discord-token', 'mfa.abcdefghijklmnopqrstuvwxyz123456', 'mfa.abcdefghijklmnopqrstuvwxyz123456'],
    ['credit-card', 'pay 4111 1111 1111 1111', '4111 1111 1111 1111'],
    ['call-banner', 'Incoming call from Mom', 'Incoming call'],
    ['env', 'DB_PASSWORD="demo-value"', 'demo-value'], ['entropy', 'a1B2c3D4e5F6g7H8', 'a1B2c3D4e5F6g7H8'],
    ['entropy', 'qAzWsXeDcRfVtGbY', 'qAzWsXeDcRfVtGbY'],
    ['phone', '+91 98765 43210', '+91 98765 43210'], ['dob', 'DOB: 31/07/2000', '31/07/2000'],
  ])('classifies %s in %s', (kind, text, value) => {
    const found = detect(text, all)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ kind, value })
    expect(text.slice(found[0].start, found[0].end)).toBe(value)
  })
  it.each(['score 12345', 'at 12:34:56', 'OTP 1234567', 'code 2024-09-01', 'score 1234 vs 5678',
    'net 300.1.2.3', '00:11:22', 'aaaaaaaaaaaaaaaaaa', 'short42', '1234567890123',
    'ordinarylongenglishword', 'build 2025/10/01', 'timer 04:32 · score 98765 · K/D 12/4',
    'player 4111111111112', 'ID 2345 6789 0123', 'ID 1111 1111 1111'])('ignores %s', text => expect(detect(text, all)).toEqual([]))
  it('validates payment cards with Luhn and Aadhaar with Verhoeff', () => {
    expect(luhn('4111 1111 1111 1111')).toBe(true)
    expect(luhn('4111 1111 1111 1112')).toBe(false)
    expect(luhn('1234')).toBe(false)
    expect(verhoeff('2345 6789 0124')).toBe(true)
    expect(verhoeff('234567890124')).toBe(true)
    expect(verhoeff('2345 6789 0123')).toBe(false)
    expect(verhoeff('111111111116')).toBe(false)
    expect(verhoeff('23456789012')).toBe(false)
  })
  it('applies category settings, match precedence and exact value overrides', () => {
    const text = 'OTP 1234 OTP 1235 API_KEY=sk-demo12345678'
    expect(detect(text, { ...limited, allowlist: ['1234'] }).map(f => f.value)).toEqual(['1235'])
    expect(detect(text, all).map(f => f.kind)).toEqual(['otp', 'otp', 'api-key'])
    expect(detect(text, { ...all, allowlist: ['sk-demo12345678'] }).map(f => f.kind)).toEqual(['otp', 'otp'])
    expect(detect(text, limited).map(f => f.kind)).toEqual(['otp', 'otp'])
  })
  it('applies case-insensitive custom blocklists and allowlists', () => {
    const policy = {
      ...limited,
      blocklist: ['dragon'],
      blocklistRegex: ['\\bsecret-\\d+\\b'],
      allowlist: ['player@example.test'],
    }
    const found = detect('Dragon appears player@example.test secret-42 OTP 1234', policy)
    expect(found.map(f => [f.kind, f.value])).toEqual([
      ['custom', 'Dragon'], ['custom', 'secret-42'], ['otp', '1234'],
    ])
  })
  it('lets allowlist keywords override built-in and custom detections', () => {
    const policy = { ...limited, blocklist: ['dragon'], allowlist: ['DRAGON', '1234'] }
    expect(detect('Dragon OTP 1234', policy)).toEqual([])
    expect(detect('player@example.test', { ...limited, allowlistRegex: ['@example\\.test$'] })).toEqual([])
  })
  it('respects a custom entropy threshold', () => {
    const text = 'token a1B2c3D4e5F6g7H8'
    expect(detect(text, { ...all, enabled: ['entropy'], entropyThreshold: 4.5 })).toEqual([])
    expect(detect(text, { ...all, enabled: ['entropy'], entropyThreshold: 3.7 })).toHaveLength(1)
  })
  it('calculates Shannon entropy in bits per symbol', () => {
    expect(entropy('aabb')).toBe(1)
    expect(entropy('')).toBe(0)
  })
  it('stays below 5ms per representative OCR region at the 95th percentile', () => {
    const sample = 'Server 192.168.0.1, OTP 123456, owner demo@example.test. '.repeat(4)
    detect(sample, all)
    const times = Array.from({ length: 200 }, () => {
      const start = performance.now()
      detect(sample, all)
      return performance.now() - start
    }).sort((a, b) => a - b)
    expect(times[189]).toBeLessThan(5)
  })
})
it('loads an agent policy with custom detectors and thresholds', () => {
  const policy = parseAgentPolicy(JSON.stringify({
    version: 1, enabled: ['otp'], blurFaces: false, maskStyle: 'pixelate',
    blocklist: ['project codename'], entropyThreshold: 4.2,
  }))
  expect(policy).toEqual({
    version: 1, enabled: ['otp'], blurFaces: false, maskStyle: 'pixelate',
    blocklist: ['project codename'], entropyThreshold: 4.2,
  })
})

it.each([
  { enabled: ['typo'] }, { enabled: ['otp', 'otp'] }, { allowlist: [1] },
  { extra: true }, { blocklistRegex: ['['] }, { blocklist: ['   '] },
  { confidenceThreshold: 2 }, { blurFaces: 'yes' }, { maskStyle: 'outline' }, { version: 2 },
])('rejects an invalid policy field %o', fields => {
  expect(() => parseAgentPolicy(JSON.stringify({ ...all, ...fields }))).toThrow()
})

it.each(['null', '{}', '[]'])('rejects incomplete policy %s', json => expect(() => parseAgentPolicy(json)).toThrow())
