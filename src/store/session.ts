import type { Region } from '../core/boxTracker'
import type { Preset, Policy } from '../core/policy'
import type { Delay } from '../core/ringBuffer'

export type Source = 'idle' | 'webcam' | 'screen'
export type Style = 'blur' | 'pixelate' | 'solid'
export interface Settings {
  policy: Policy
  interval: number
  intensity: number
  preset: Preset
  delay: Delay
  style: Style
  zones: Region[]
  revealed: ReadonlySet<string>
  overlay: boolean
}
export interface Telemetry {
  fps: number
  latency: number
  regions: Region[]
  elapsed: number
  scanning: boolean
}
export const initialTelemetry: Telemetry = { fps: 0, latency: 0, regions: [], elapsed: 0, scanning: false }
export const labels: Record<string, string> = {
  'discord-token': 'Discord token', 'credit-card': 'Cards (Luhn)', 'call-banner': 'Call banners', face: 'Faces', 'nsfw-sensitive': 'Sensitive content', custom: 'Custom rule', entropy: 'High entropy', phone: 'Phone numbers', upi: 'UPI ID',
  ipv4: 'IPv4', ipv6: 'IPv6', email: 'Emails', discord: 'Discord', otp: 'OTPs', name: 'Names', 'id-number': 'ID numbers', address: 'Addresses',
  'api-key': 'API key', jwt: 'JWT', env: 'Env secret', aadhaar: 'Aadhaar (Verhoeff)', pan: 'PAN', dob: 'Birth date', manual: 'Manual zone',
}
