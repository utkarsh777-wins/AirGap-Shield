import { Activity, Gauge, ScanLine, ShieldCheck } from 'lucide-react'
import type { Telemetry, Source } from '../store/session'

export function TelemetryPanel({ stats, revealed, source }: { stats: Telemetry; revealed: ReadonlySet<string>; source: Source }) {
  const active = stats.regions.filter(r => !revealed.has(r.id)).length
  return <section className="panel telemetry"><div className="panel-head"><h2><Activity/>Live telemetry</h2><span className="mono secondary">HUD</span></div>
    <div className="metric-grid">
      <div><span><Gauge/>Frame rate</span><strong>{stats.fps}<small>fps</small></strong></div>
      <div><span><ScanLine/>Scan latency</span><strong>{source === 'mock' && stats.fps ? stats.latency.toFixed(2) : '—'}<small>ms</small></strong></div>
      <div><span><ShieldCheck/>Redactions</span><strong>{String(active).padStart(2,'0')}<small>active</small></strong></div>
    </div>
  </section>
}
