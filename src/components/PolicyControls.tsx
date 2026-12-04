import { useRef, useState, type FormEvent } from 'react'
import { defaultAgentPolicy, kinds, parseAgentPolicy, type AgentPolicy, type RiskKind } from '../core/policy'
import { icons as I } from './icons'

export function downloadJson(filename: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const categories = [
  ['API keys & secrets', ['api-key', 'jwt', 'env', 'entropy', 'discord-token', 'private-key']],
  ['Credit & debit cards', ['credit-card']],
  ['Indian IDs (Aadhaar, PAN, UPI)', ['aadhaar', 'pan', 'upi']],
  ['Emails', ['email']],
  ['IP addresses (IPv4, IPv6)', ['ipv4', 'ipv6']],
  ['OTPs', ['otp']],
  ['Phone numbers & calls', ['phone', 'call-banner']],
  ['Labeled PII fields', ['name', 'id-number', 'dob', 'expiry-date', 'address']],
  ['Discord identifiers', ['discord']],
] as const satisfies ReadonlyArray<readonly [string, readonly RiskKind[]]>

interface Props {
  policy: AgentPolicy
  change: (policy: AgentPolicy) => void
}

function RuleEditor({ policy, change, list }: Props & { list: 'blocklist' | 'allowlist' }) {
  const [draft, setDraft] = useState('')
  const [regex, setRegex] = useState(false)
  const [error, setError] = useState('')
  const title = list === 'blocklist' ? 'Blocklist' : 'Allowlist'
  const regexList = list === 'blocklist' ? 'blocklistRegex' : 'allowlistRegex'
  const activeList = regex ? regexList : list

  function add(event: FormEvent) {
    event.preventDefault()
    const value = draft.trim()
    if (!value) return
    const rules = policy[activeList] ?? []
    if (!rules.includes(value)) {
      try {
        const next = parseAgentPolicy(JSON.stringify({ ...policy, [activeList]: [...rules, value] }))
        change(next)
      } catch (error) {
        setError(error instanceof Error ? error.message : 'Invalid rule.')
        return
      }
    }
    setDraft('')
    setError('')
  }

  return <div className="rule-editor">
    <div className="rule-title"><h3>{title}</h3></div>
    <div className="chips">
      {([list, regexList] as const).map(key => policy[key]?.map((value, index) =>
        <span className="chip" key={key + index}>
          <code title={value}>{key === list ? value : '/' + value + '/'}</code>
          <button type="button" aria-label={'Remove ' + title.toLowerCase() + ' rule ' + value}
            onClick={() => change({ ...policy, [key]: policy[key]?.filter((_, i) => i !== index) })}><I.X/></button>
        </span>))}
    </div>
    <form onSubmit={add}>
      <div className="rule-input">
        <input aria-label={title + ' rule'} placeholder={regex ? 'Regular expression' : 'Keyword or phrase'} value={draft}
          onChange={event => { setDraft(event.target.value); setError('') }}/>
        <button type="submit" aria-label={'Add ' + title.toLowerCase() + ' rule'}><I.Plus/></button>
      </div>
      <label className="regex-check">
        <input type="checkbox" checked={regex} onChange={event => { setRegex(event.target.checked); setError('') }}/>
        Regular expression
      </label>
      {error && <p role="alert" className="policy-error">{error}</p>}
    </form>
  </div>
}

export function PolicyControls({ policy, change }: Props) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [importStatus, setImportStatus] = useState('')
  const importSequence = useRef(0)

  async function importPolicy(file: File) {
    const sequence = ++importSequence.current
    try {
      const next = parseAgentPolicy(await file.text())
      if (sequence !== importSequence.current) return
      change(next)
      setImportStatus('Policy imported.')
    } catch (error) {
      if (sequence !== importSequence.current) return
      setImportStatus(error instanceof SyntaxError ? 'Choose a valid JSON file.' : (error as Error).message)
    }
  }

  return <section className="rail-card" aria-label="Redaction policy">
    <div className="rail-section">
      <div className="rail-title"><h2><I.ListFilter/>Redaction policy</h2></div>
      <label className="ghost-field">
        Redaction mode
        <select value={policy.redactionMode ?? 'strip'}
          onChange={event => change({ ...policy, redactionMode: event.target.value === 'ghost' ? 'ghost' : 'strip' })}>
          <option value="ghost">Ghost Handles</option>
          <option value="strip">Strict Strip</option>
        </select>
      </label>
      <div className="policy-toggles">
        <label><input type="checkbox" checked={policy.blurFaces}
          onChange={event => change({ ...policy, blurFaces: event.target.checked })}/>Blur faces</label>
        {categories.map(([title, group]) => {
          const detectors: readonly RiskKind[] = group
          const active = detectors.every(kind => policy.enabled.includes(kind))
          const partial = !active && detectors.some(kind => policy.enabled.includes(kind))
          return <label key={title}>
            <input type="checkbox" checked={active} ref={node => { if (node) node.indeterminate = partial }}
              onChange={event => change({ ...policy, enabled: kinds.filter(kind =>
                detectors.includes(kind) ? event.target.checked : policy.enabled.includes(kind)) })}/>
            {title}
          </label>
        })}
      </div>
    </div>
    <div className="rail-section rules">
      <RuleEditor policy={policy} change={change} list="blocklist"/>
      <RuleEditor policy={policy} change={change} list="allowlist"/>
      <p className="agent-note">Allowlist matches take precedence over every text redaction rule.</p>
    </div>
    <div className="rail-section">
      <div className="file-actions">
        <button type="button" onClick={() => fileInput.current?.click()}><I.Upload/>Import policy</button>
        <button type="button" onClick={() => downloadJson('xcrypt-agent-policy.json', policy)}><I.Download/>Export policy</button>
        <button type="button" onClick={() => {
          importSequence.current++
          change(defaultAgentPolicy)
          setImportStatus('Default policy restored.')
        }}>Reset policy</button>
      </div>
      <input ref={fileInput} type="file" hidden accept=".json,application/json" aria-label="Import policy JSON"
        onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void importPolicy(file)
        }}/>
      {importStatus && <p role="status" className="policy-status">{importStatus}</p>}
    </div>
  </section>
}
