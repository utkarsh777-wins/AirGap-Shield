import { useRef, useState, type FormEvent } from 'react'
import { kinds, parseCustomPolicy, type Policy, type Preset, type RiskKind, type RuleList } from '../core/policy'
import type { Region } from '../core/boxTracker'
import { labels } from '../store/session'
import { icons as I } from './icons'

export function downloadJson(filename: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const categories: [string, RiskKind[]][] = [
  ['OTPs', ['otp']], ['IP addresses', ['ipv4', 'ipv6']], ['API keys & secrets', ['api-key', 'jwt', 'env', 'entropy']],
  ['IDs & cards', ['aadhaar', 'pan', 'upi', 'credit-card', 'dob', 'expiry-date', 'name', 'id-number', 'address']], ['Phone & call banners', ['phone', 'call-banner']],
  ['Faces', ['face']], ['NSFW / sensitive', ['nsfw-sensitive']], ['Email & Discord', ['email', 'discord', 'discord-token']],
]

function RuleEditor({ side, studio, policy, change, revealed = [], lock }: { side: 'blacklist' | 'whitelist'; studio: boolean; policy: Policy; change: (p: Policy) => void; revealed?: Region[]; lock?: (region: Region) => void }) {
  const [value, setValue] = useState('')
  const [regex, setRegex] = useState(false)
  const [error, setError] = useState('')
  const auto = side === 'blacklist'
  const title = auto ? 'Blacklist' : 'Whitelist'
  const regexKey = (side + 'Regex') as RuleList
  const add = (event: FormEvent) => {
    event.preventDefault()
    const keyword = value.trim()
    const list = regex && studio ? regexKey : side
    if (!keyword) return
    const items = policy[list] ?? []
    if (items.some(item => regex ? item === keyword : item.toLowerCase() === keyword.toLowerCase())) {
      setError('This rule already exists.'); return
    }
    try {
      change(parseCustomPolicy(JSON.stringify({ ...policy, [list]: [...items, keyword] })))
      setValue(''); setError('')
    } catch (err) { setError(err instanceof Error ? err.message : 'Invalid rule.') }
  }
  return <section className="rule-editor">
    <div className="rule-title"><h3>{auto ? <I.EyeOff/> : <I.Eye/>}{title}</h3><span className={auto ? 'rule-type redact' : 'rule-type allow'}>{auto ? 'Auto-blur' : 'Never blur'}</span></div>
    <div className="chips">
      {auto && kinds.map(kind => <button className="chip category-chip" key={kind} aria-pressed={policy.enabled.includes(kind)} onClick={() => change({ ...policy, enabled: policy.enabled.includes(kind) ? policy.enabled.filter(k => k !== kind) : [...policy.enabled, kind] })}>{labels[kind] ?? kind}</button>)}
      {!auto && revealed.map(region => <button className="chip" key={region.id} onClick={() => lock?.(region)} aria-label={'Lock revealed ' + (labels[region.label] ?? region.label)}>{labels[region.label] ?? region.label} · revealed<I.X/></button>)}
      {([side, regexKey] as RuleList[]).flatMap(list => (policy[list] ?? []).map(value =>
      <span className="chip" key={list + value}><code>{list === regexKey ? '/' + value + '/' : value}</code>
        <button aria-label={'Remove ' + value + ' from ' + title} onClick={() => change({ ...policy, [list]: policy[list]?.filter(v => v !== value) })}><I.X/></button></span>))}</div>
    <form onSubmit={add}><div className="rule-input">
      <input aria-label={title + ' rule'} value={value} maxLength={256} onChange={e => { setValue(e.target.value); setError('') }} placeholder={regex ? 'Add regex pattern' : 'Add keyword or phrase'}/>
      <button type="submit" aria-label={'Add ' + title.toLowerCase() + ' rule'}><I.Plus/></button></div>
      {studio && <label className="regex-check"><input type="checkbox" checked={regex} onChange={e => setRegex(e.target.checked)}/> Regular expression</label>}
    </form>
    {error && <small role="alert">{error}</small>}
  </section>
}

export function Slider({ label, value, unit = '', min, max, step, change }: { label: string; value: number; unit?: string; min: number; max: number; step: number; change: (n: number) => void }) {
  return <label className="slider"><span>{label}<output>{value}{unit}</output></span>
    <input type="range" min={min} max={max} step={step} value={value} onChange={e => change(Number(e.target.value))}/></label>
}

interface Props {
  preset: Preset; policy: Policy; change: (policy: Policy) => void
  intensity: number; setIntensity: (value: number) => void
  interval: number; setInterval: (value: number) => void
  delay: number; setDelay: (value: number) => void
  revealed?: Region[]; lock?: (region: Region) => void
}
export function PolicyControls({ preset, policy, change, intensity, setIntensity, interval, setInterval, delay, setDelay, revealed, lock }: Props) {
  const file = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState('')
  const studio = preset === 'studio'
  const toggle = (group: RiskKind[]) => {
    const remove = group.every(k => policy.enabled.includes(k))
    change({ ...policy, enabled: remove ? policy.enabled.filter(k => !group.includes(k)) : [...new Set([...policy.enabled, ...group])] })
  }
  return <>
    {studio && <div className="rail-section advanced">
      <h3><I.SlidersHorizontal/>Processing</h3>
      <Slider label="Blur intensity" value={intensity} unit="%" min={1} max={100} step={1} change={setIntensity}/>
      <Slider label="Scan interval" value={interval} unit=" ms" min={100} max={1500} step={50} change={setInterval}/>
      <Slider label="Broadcast delay" value={delay} unit=" ms" min={0} max={1500} step={50} change={setDelay}/>
      <Slider label="Entropy threshold" value={policy.entropyThreshold ?? 3.7} min={0} max={8} step={0.1} change={n => change({ ...policy, entropyThreshold: n })}/>
      <Slider label="Minimum confidence" value={Math.round((policy.confidenceThreshold ?? 0) * 100)} unit="%" min={0} max={100} step={1} change={n => change({ ...policy, confidenceThreshold: n / 100 })}/>
      <details><summary>Detection categories<I.ChevronDown/></summary>{categories.map(([title, group]) =>
        <div className="category" key={title}><label><input type="checkbox" checked={group.every(k => policy.enabled.includes(k))} onChange={() => toggle(group)}/>{title}</label>
          {group.length > 1 && <div>{group.map(k => <label key={k}><input type="checkbox" checked={policy.enabled.includes(k)} onChange={() => toggle([k])}/>{labels[k] ?? k}</label>)}</div>}
        </div>)}</details>
    </div>}
    <div className="rail-section rules"><RuleEditor side="blacklist" studio={studio} policy={policy} change={change}/>
      <RuleEditor side="whitelist" studio={studio} policy={policy} change={change} revealed={revealed} lock={lock}/></div>
    {studio && <div className="rail-section"><h3><I.ListFilter/>Policy JSON</h3><div className="file-actions">
      <button onClick={() => file.current?.click()}><I.Upload/>Import</button><button onClick={() => downloadJson('airgap-policy.json', policy)}><I.Download/>Export</button></div>
      <input ref={file} hidden aria-label="Import policy JSON" type="file" accept=".json,application/json" onChange={async e => {
        const selected = e.target.files?.[0]; e.target.value = ''
        if (!selected) return
        try {
          if (selected.size > 256 * 1024) throw new Error('Choose a policy smaller than 256 KiB.')
          const next = parseCustomPolicy(await selected.text())
          change(next); setMessage('Policy imported.')
        } catch (err) { setMessage(err instanceof Error ? err.message : 'Invalid policy file.') }
      }}/>{message && <small role="status">{message}</small>}</div>}
  </>
}
