import { kinds, type RiskKind, type Preset } from './policy'
import type { Source } from '../store/session'

export type AuditAction = 'detected' | 'locked' | 'unblurred' | 'cleared' | 'policy changed' | 'source changed'
export interface AuditEntry {
  time: string
  action: AuditAction
  category: RiskKind | 'custom' | 'manual' | 'session'
  mode: Preset
  source: Source
}

// Allowlist the serialized fields. Adapter IDs, OCR text, and user rules may contain secrets.
export function auditEntry(action: AuditAction, label: string, mode: Preset, source: Source): AuditEntry {
  const category = label === 'manual' || label === 'custom' ? label :
    kinds.find(kind => kind === label) ?? 'session'
  return { time: new Date().toISOString(), action, category, mode, source }
}
