import type { Region } from '../core/boxTracker'
import type { AuditEntry } from '../core/audit'
import { labels } from '../store/session'
import { icons as I } from './icons'

interface Props {
  regions: readonly Region[]
  revealed: ReadonlySet<string>
  audit: readonly AuditEntry[]
  toggle: (region: Region) => void
  download: () => void
}

const time = (value: string) => new Date(value).toLocaleTimeString([], { hour12: false })

export function RegionDrawer({ regions, revealed, audit, toggle, download }: Props) {
  const masked = regions.filter(region => !revealed.has(region.id)).length
  return <details className="rail-card drawer" open>
    <summary>
      <h2><I.Scan/>Detected regions &amp; audit log</h2>
      <span className="drawer-count">{masked} masked</span>
      <I.ChevronDown className="chevron"/>
    </summary>
    <div className="drawer-body">
      <div className="drawer-block">
        <h3>In view</h3>
        <div className="region-list">{regions.length ? regions.map(region =>
          <button key={region.id} className={'region' + (revealed.has(region.id) ? ' revealed' : '')}
            aria-pressed={revealed.has(region.id)} onClick={() => toggle(region)}>
            {revealed.has(region.id) ? <I.Unlock/> : <I.Lock/>}<span>{labels[region.label] ?? region.label}<small>{region.source ?? 'Manual'}{region.confidence !== undefined ? ' · ' + Math.round(region.confidence * 100) + '%' : ''}</small></span>
            <span>{revealed.has(region.id) ? 'Lock' : 'Reveal'}</span>
          </button>) : <span className="empty">Waiting for detections…</span>}
        </div>
      </div>
      <div className="drawer-block">
        <h3>Audit trail</h3>
        <div className="audit-log" aria-live="polite">{audit.length ? audit.slice(-40).reverse().map((entry, index) =>
          <div className="audit-entry" key={entry.time + index}>
            <time dateTime={entry.time}>{time(entry.time)}</time>
            <span><strong>{entry.action}</strong> · {labels[entry.category] ?? entry.category} · {entry.mode}</span>
          </div>) : <span className="empty">No activity yet. Detections are recorded without their raw values.</span>}
        </div>
        <div className="drawer-actions">
          <button className="ghost-btn" onClick={download} disabled={!audit.length}><I.Download/>Download audit log (JSON)</button>
        </div>
      </div>
    </div>
  </details>
}
