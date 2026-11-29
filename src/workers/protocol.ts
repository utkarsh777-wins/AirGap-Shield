import type { ScanFrame } from '../adapters/PerceptionAdapter'
import type { Policy } from '../core/policy'
import type { Region } from '../core/boxTracker'

export type AdapterName = 'mock' | 'paddle' | 'face'
export type Request =
  | { type: 'INIT'; adapter: AdapterName; policy: Policy }
  | { type: 'UPDATE_POLICY'; policy: Policy }
  | { type: 'SCAN_FRAME'; frame: ScanFrame }

export type Response =
  | { type: 'READY' }
  | { type: 'SCAN_RESULT'; timestamp: number; regions: Region[]; latency: number }
  | { type: 'ERROR'; message: string }
