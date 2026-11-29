import type { DemoState, Observation } from './PerceptionAdapter'

export const WIDTH = 960
export const HEIGHT = 540
export interface DemoField extends Observation { caption: string }

function field(id: string, caption: string, text: string, y: number, x = 622, w = 306): DemoField {
  return { id, caption, text, type: 'text', x: x / WIDTH, y: y / HEIGHT, w: w / WIDTH, h: 32 / HEIGHT }
}

// The synthetic feed and mock OCR share the same normalized geometry.
export function demoFields(state: DemoState): DemoField[] {
  let fields: DemoField[]
  switch (state.preset) {
    case 'developer':
      fields = [field('dev-key', 'API KEY', 'sk-demo19x4t2a8d', 180),
        field('dev-env', 'ENVIRONMENT', 'DB_PASSWORD=demo-local', 281),
        field('dev-jwt', 'SESSION TOKEN', 'eyJdemo.eyJuser.demo', 382)]
      break
    case 'id-card':
      fields = [field('id-number', 'AADHAAR NUMBER', '2345 6789 0123', 180),
        field('id-pan', 'PAN NUMBER', 'ABCDE1234F', 281),
        field('id-dob', 'DATE OF BIRTH', 'DOB 14/06/2000', 382)]
      break
    default:
      fields = [field('net-ip', 'SERVER ADDRESS', '192.0.2.42', 180),
        field('net-email', 'PLAYER EMAIL', 'pilot@example.test', 281),
        field('net-handle', 'DISCORD HANDLE', 'RelayPilot#2048', 382)]
  }
  if (state.popup) fields.push(field('popup', 'VERIFICATION', 'OTP 048216', 367, 105, 248))
  return fields
}
