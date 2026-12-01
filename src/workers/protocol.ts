import type { OcrTimings, ScanFrame } from '../adapters/PerceptionAdapter'
import type { Policy } from '../core/policy'
import type { Region } from '../core/boxTracker'
import type { VisionFault } from './visionFault'

export type AdapterName = 'mock' | 'paddle' | 'face'
export interface AdapterStatus { name: AdapterName; ok: boolean; fault?: VisionFault; backend?: string }
export interface VisionRegion extends Region { stage?: 'recognized' | 'unreadable' | 'classified' }
export interface ScanDiagnostics extends OcrTimings {
  faceMs: number
  riskMs: number
  detectedText: number
  recognizedText: number
  sensitive: number
}
export type Request =
  | { type: 'INIT'; adapter?: AdapterName; adapters?: AdapterName[]; policy: Policy; forceWasm?: boolean }
  | { type: 'UPDATE_POLICY'; policy: Policy }
  | { type: 'SCAN_FRAME'; frame: ScanFrame }

export interface ScanResult {
  type: 'SCAN_RESULT'
  timestamp: number
  frameId?: number
  revision?: number
  regions: Region[]
  observations: VisionRegion[]
  unreadable: Region[]
  adapters: AdapterStatus[]
  latency: number
  diagnostics: ScanDiagnostics
}

export type Response =
  | { type: 'READY'; adapters: AdapterStatus[]; aiActive: boolean }
  | ScanResult
  | { type: 'ERROR'; fault: VisionFault }
