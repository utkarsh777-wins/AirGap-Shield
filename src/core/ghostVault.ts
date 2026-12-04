import { tokenNames, type RedactionCategory } from './audit'

const defaultTtlMs = 15 * 60 * 1000
const handleCategories = { ...tokenNames, 'credit-card': 'CREDIT_CARD' }
const byToken = new Map(Object.entries(handleCategories).map(([category, token]) => [token, category as RedactionCategory]))
const handlePattern = /\bXCRYPT_([A-Z0-9_]{1,32})_[0-9a-fA-F]{8}\b/g

export function ghostHandles(text: string): string[] {
  return [...new Set(Array.from(text.matchAll(handlePattern), match => match[0]))]
}

export function isGhostHandle(text: string): boolean {
  return ghostHandles(text).includes(text)
}

export function ghostCategory(handle: string): RedactionCategory {
  const match = [...handle.matchAll(handlePattern)][0]
  return byToken.get(match?.[1] ?? '') ?? 'custom'
}

/** Compare the scheme, hostname and effective port of HTTP(S) URLs. */
export function webOrigin(value: string | undefined): string | undefined {
  if (!value) return
  try {
    const url = new URL(value)
    if ((url.protocol === 'https:' || url.protocol === 'http:')
      && !url.username && !url.password && !url.hostname.includes('*')) return url.origin
  } catch { /* Invalid destinations are ineligible for release. */ }
}

export interface GhostLease {
  sourceOrigin?: string
  allowedOrigins?: readonly string[]
  ttlMs?: number
  maxUses?: number
}

export interface GhostMetadata {
  handle: string
  category: RedactionCategory
  sourceOrigin?: string
  allowedOrigins: readonly string[]
  pinnedOrigins: readonly string[]
  expiresAt: number
  maxUses?: number
  usesRemaining?: number
}

interface VaultEntry {
  metadata: GhostMetadata
  value: string
  ttlMs: number
}

function copyMetadata(metadata: GhostMetadata): GhostMetadata {
  return { ...metadata, allowedOrigins: [...metadata.allowedOrigins], pinnedOrigins: [...metadata.pinnedOrigins] }
}

function encodedForms(value: string) {
  let binary = ''
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte)
  const base64 = btoa(binary)
  const url = encodeURIComponent(new TextDecoder().decode(new TextEncoder().encode(value)))
  return [value, base64, base64.replace(/=+$/, ''), base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
    url, url.replace(/%[A-F0-9]{2}/g, escape => escape.toLowerCase()), new URLSearchParams({ x: value }).toString().slice(2)]
}

/** Session memory only. Use a separate instance for each independent capture scope. */
export class GhostVault {
  #salt = crypto.getRandomValues(new Uint32Array(1))[0]
  #entries = new Map<string, VaultEntry>()
  #issued = new Set<string>()

  constructor(private readonly clock = Date.now) {}

  mint(value: string, category: RedactionCategory, lease: GhostLease = {}): string | undefined {
    const ttlMs = lease.ttlMs ?? defaultTtlMs
    const { maxUses } = lease
    if (!value || isGhostHandle(value) || !Number.isSafeInteger(ttlMs) || ttlMs <= 0
      || (maxUses !== undefined && (!Number.isSafeInteger(maxUses) || maxUses <= 0))) return
    const now = this.clock()
    const sourceOrigin = webOrigin(lease.sourceOrigin)
    // An explicit allowlist can narrow eligibility, including excluding the source.
    const allowedOrigins = [...new Set((lease.allowedOrigins ?? (sourceOrigin ? [sourceOrigin] : []))
      .map(webOrigin).filter((origin): origin is string => origin !== undefined))].sort()
    this.sweep()
    for (const entry of this.#entries.values()) {
      const metadata = entry.metadata
      if (entry.value === value && metadata.category === category && metadata.sourceOrigin === sourceOrigin
        && entry.ttlMs === ttlMs && metadata.maxUses === maxUses && metadata.allowedOrigins.length === allowedOrigins.length
        && metadata.allowedOrigins.every((origin, index) => origin === allowedOrigins[index])) {
        return metadata.handle
      }
    }
    // Under heavy input, callers fall back to irreversible strip tokens.
    if (this.#entries.size >= 1024 || this.#issued.size >= 32768) return
    let handle: string
    do {
      const nonce = (crypto.getRandomValues(new Uint32Array(1))[0] ^ this.#salt) >>> 0
      handle = 'XCRYPT_' + handleCategories[category] + '_' + nonce.toString(16).padStart(8, '0')
    } while (this.#issued.has(handle))
    this.#issued.add(handle)
    this.#entries.set(handle, {
      metadata: { handle, category, sourceOrigin, allowedOrigins, pinnedOrigins: [], expiresAt: now + ttlMs, maxUses, usesRemaining: maxUses },
      value,
      ttlMs,
    })
    return handle
  }

  sweep() {
    const now = this.clock()
    for (const [handle, { metadata }] of this.#entries) {
      if (metadata.expiresAt <= now) this.revoke(handle)
    }
  }

  list(): GhostMetadata[] {
    this.sweep()
    return Array.from(this.#entries.values(), ({ metadata }) => copyMetadata(metadata))
  }

  metadata(handle: string): GhostMetadata | undefined {
    const entry = this.#get(handle)
    if (entry) return copyMetadata(entry.metadata)
  }

  revoke(handle: string): boolean {
    const entry = this.#entries.get(handle)
    if (!entry) return false
    entry.value = ''
    return this.#entries.delete(handle)
  }

  revokeAll() {
    for (const handle of this.#entries.keys()) this.revoke(handle)
  }

  #get(handle: string): VaultEntry | undefined {
    const entry = this.#entries.get(handle)
    if (entry && entry.metadata.expiresAt <= this.clock()) {
      this.revoke(handle)
      return
    }
    return entry
  }

  /** Called by the trusted action boundary after it checks the approval policy. */
  release(handles: readonly string[], targetOrigin: string, pin: boolean): ReadonlyMap<string, string> | undefined {
    const entries: VaultEntry[] = []
    for (const handle of new Set(handles)) {
      const entry = this.#get(handle)
      if (!entry || entry.metadata.usesRemaining === 0 || !entry.metadata.allowedOrigins.includes(targetOrigin)) return
      entries.push(entry)
    }
    const values = new Map<string, string>()
    for (const { metadata, value } of entries) {
      if (metadata.usesRemaining !== undefined) metadata.usesRemaining--
      if (pin && !metadata.pinnedOrigins.includes(targetOrigin)) metadata.pinnedOrigins = [...metadata.pinnedOrigins, targetOrigin]
      values.set(metadata.handle, value)
    }
    return values
  }

  scrubResponse(text: string): string {
    this.sweep()
    const variants = new Map<string, string>()
    // Exhausted leases still scrub echoes until expiry or revocation.
    for (const { metadata, value } of this.#entries.values()) {
      for (const variant of encodedForms(value)) variants.set(variant, metadata.handle)
    }
    if (!variants.size) return text
    const alternatives = [...variants.keys()].sort((a, b) => b.length - a.length)
      .map(value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const pattern = new RegExp(handlePattern.source + '|' + alternatives.join('|'), 'g')
    return text.replace(pattern, (value, handleCategory) => handleCategory ? value : variants.get(value)!)
  }
}

export function substituteGhostHandles(payload: string, values: ReadonlyMap<string, string>): string {
  return payload.replace(handlePattern, handle => values.get(handle) ?? handle)
}
