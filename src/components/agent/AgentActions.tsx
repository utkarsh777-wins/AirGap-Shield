import { useEffect, useState, type FormEvent } from 'react'
import type { ActionAuditEntry } from '../../core/audit'
import { type ActionKind, type ActionResult, type ApprovalDecision, type ApprovalRequest, type Detokenizer } from '../../core/detokenizer'
import type { GhostVault } from '../../core/ghostVault'
import type { TextDetection } from '../../core/sanitizer'
import { labels } from '../categoryLabels'
import { icons as I } from '../icons'

interface Props {
  vault: GhostVault
  detokenizer: Detokenizer
  detections: TextDetection[]
  onAudit: (entries: ActionAuditEntry[]) => void
}

export function AgentActions({ vault, detokenizer, detections, onAudit }: Props) {
  const [entries, setEntries] = useState(() => vault.list())
  const [now, setNow] = useState(Date.now)
  const [payload, setPayload] = useState('')
  const [target, setTarget] = useState('')
  const [kind, setKind] = useState<ActionKind>('fill')
  const [pending, setPending] = useState<ApprovalRequest>()
  const [status, setStatus] = useState('')

  useEffect(() => {
    const refresh = () => {
      detokenizer.sweep()
      setEntries(vault.list())
      setNow(Date.now())
    }
    refresh()
    const interval = window.setInterval(refresh, 1000)
    return () => window.clearInterval(interval)
  }, [vault, detokenizer, detections])

  function showResult(result: ActionResult) {
    onAudit(result.auditEntries)
    setEntries(vault.list())
    setPending(result.status === 'pending_approval' ? result.request : undefined)
    switch (result.status) {
      case 'pending_approval': setStatus('Action paused for approval.'); break
      case 'blocked_exfiltration': setStatus('Release blocked. The action retains its decoy handles.'); break
      case 'denied': setStatus('Denied. The action retains its decoy handles.'); break
      case 'stale_approval': setStatus('Approval expired. Evaluate the action again.'); break
      case 'ready': setStatus(result.releasedCount
        ? `Release simulated for ${result.releasedCount} handle${result.releasedCount === 1 ? '' : 's'}. No request sent.`
        : 'No ghost handles found in the action.'); break
    }
  }

  function evaluate(event: FormEvent) {
    event.preventDefault()
    showResult(detokenizer.evaluateAction({ payload, targetOrigin: target, actionKind: kind }))
  }

  function decide(decision: ApprovalDecision) {
    if (pending) showResult(detokenizer.resolveApproval(pending.id, decision))
  }

  return <>
    <details className="rail-card ghost-vault">
      <summary>Active Session Vault <span>{entries.length} handles</span></summary>
      <div className="rail-section">
        {entries.length === 0 && <p className="agent-note">Sanitize page text in Ghost Handles mode to start a vault.</p>}
        {entries.length > 0 && <ul className="vault-list">
          {entries.map(({ handle, category, allowedOrigins, pinnedOrigins, expiresAt, usesRemaining }) =>
            <li key={handle}>
              <div>
                <code>{handle}</code>
                <span>{labels[category]} · {Math.max(0, Math.ceil((expiresAt - now) / 1000))}s left · {usesRemaining ?? 'Unlimited'} uses</span>
                <span>Eligible origins {allowedOrigins.join(', ') || 'none'}</span>
                <span>Session pins {pinnedOrigins.join(', ') || 'none'}</span>
              </div>
              <button type="button" aria-label={'Revoke ' + handle}
                onClick={() => { vault.revoke(handle); setEntries(vault.list()) }}>Revoke</button>
            </li>)}
        </ul>}
        <div className="file-actions">
          <button type="button" disabled={!entries.length} onClick={() => {
            vault.revokeAll()
            detokenizer.cancelPending()
            setEntries([])
            setPending(undefined)
            setStatus('Session vault wiped.')
          }}><I.Trash2/>Wipe Vault</button>
        </div>
      </div>
    </details>
    <section className="rail-card agent-card">
      <div className="rail-section">
        <div className="rail-title"><h2><I.Lock/>Agent Action Sandbox</h2></div>
        <p className="agent-note">Test a proposed action locally. The sandbox shows the decision and keeps resolved values out of the page.</p>
        <form className="ghost-form" onSubmit={evaluate}>
          <label className="ghost-field">Agent action payload
            <textarea required value={payload} maxLength={100_000} disabled={!!pending} spellCheck={false}
              placeholder="Paste an agent response containing ghost handles"
              onChange={event => setPayload(event.target.value)}/>
          </label>
          <label className="ghost-field">Target URL or origin
            <input required value={target} disabled={!!pending} placeholder="https://checkout.example.test"
              onChange={event => setTarget(event.target.value)}/>
          </label>
          <label className="ghost-field">Action kind
            <select value={kind} disabled={!!pending} onChange={event => setKind(event.target.value as ActionKind)}>
              <option value="fill">Fill input</option><option value="tool_call">Call tool</option><option value="send_payload">Send payload</option>
            </select>
          </label>
          <div className="file-actions"><button type="submit" disabled={!!pending}>Evaluate action</button></div>
        </form>
        {status && <p role="status" className="policy-status">{status}</p>}
        {pending && <div className="ghost-approval">
          <strong>Approve {pending.actionKind.replace('_', ' ')} at {pending.targetOrigin}</strong>
          <ul className="vault-list">{pending.handles.map(({ handle, category }) =>
            <li key={handle}><code>{handle}</code><span>{labels[category]}</span></li>)}</ul>
          <p className="agent-note">{pending.expiresAt > now
            ? 'High-risk handles require approval on every action.'
            : 'This approval has expired.'}</p>
          <div className="file-actions">
            <button type="button" disabled={pending.expiresAt <= now} onClick={() => decide('approve_once')}>Approve Once</button>
            <button type="button" disabled={pending.expiresAt <= now} onClick={() => decide('pin_origin')}>Pin Origin for Session</button>
            <button type="button" onClick={() => decide('deny')}>{pending.expiresAt <= now ? 'Dismiss' : 'Deny (Send Decoy)'}</button>
          </div>
        </div>}
      </div>
    </section>
  </>
}
