import type { Region } from '../core/boxTracker'
import type { Preset } from '../core/policy'
import type { Delay } from '../core/ringBuffer'

export type Source = 'mock' | 'webcam' | 'screen'
export type Style = 'blur' | 'pixelate' | 'solid'
export interface Settings {
  preset: Preset
  delay: Delay
  style: Style
  zones: Region[]
  revealed: ReadonlySet<string>
  popupUntil: number
}
export interface Telemetry {
  fps: number
  latency: number
  regions: Region[]
  elapsed: number
}
export const initialTelemetry: Telemetry = { fps: 0, latency: 0, regions: [], elapsed: 0 }
export const labels: Record<string, string> = {
  ipv4: 'IP address', ipv6: 'IP address', email: 'Email', discord: 'Discord', otp: 'OTP',
  'api-key': 'API key', jwt: 'JWT', env: 'Env secret', aadhaar: 'Aadhaar', pan: 'PAN', dob: 'Birth date', manual: 'Manual zone',
}
