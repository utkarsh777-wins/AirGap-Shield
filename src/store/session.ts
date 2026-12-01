import type { Region } from '../core/boxTracker'
import type { Preset, Policy } from '../core/policy'
import type { Delay } from '../core/ringBuffer'
import type { ScanDiagnostics } from '../workers/protocol'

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
  fps: number | null
  renderFps: number
  inferenceHz: number
  latency: number
  samplingMs: number
  maskAge: number
  maskHold: number
  diagnostics?: ScanDiagnostics
  released: number
  skipped: number
  rejected: number
  output: 'held' | 'protected'
  regions: Region[]
  elapsed: number
  scanning: boolean
}
export const initialTelemetry: Telemetry = {
  fps: null, renderFps: 0, inferenceHz: 0, latency: 0, samplingMs: 0, maskAge: 0, maskHold: 0,
  released: 0, skipped: 0, rejected: 0, output: 'held', regions: [], elapsed: 0, scanning: false,
}
export const labels: Record<string, string> = {
  'discord-token': 'Discord token', 'credit-card': 'Cards (Luhn)', 'call-banner': 'Call banners', face: 'Faces', 'nsfw-sensitive': 'Sensitive content', custom: 'Custom rule', entropy: 'High entropy', phone: 'Phone numbers', upi: 'UPI ID',
  ipv4: 'IPv4', ipv6: 'IPv6', email: 'Emails', discord: 'Discord', otp: 'OTPs', name: 'Names', 'id-number': 'ID numbers', address: 'Addresses',
  'api-key': 'API key', jwt: 'JWT', env: 'Env secret', aadhaar: 'Aadhaar (Verhoeff)', pan: 'PAN', dob: 'Birth date', 'expiry-date': 'Expiry date', manual: 'Manual zone',
}
