import type { Observation, PerceptionAdapter } from '../adapters/PerceptionAdapter'
import type { RedactionCategory } from '../core/audit'
import type { ImageRegion } from '../core/imageRegion'
import type { AgentPolicy } from '../core/policy'
import { allowlistSpans, detect, formFieldKind, looksLikeAddressLine, startsWithFormField } from '../core/riskEngine'
import type { AdapterName, AdapterStatus, ImageScanRequest, ImageScanResponse } from './protocol'
import { faultFrom, type VisionFault } from './visionFault'

type AdapterLoader = () => Promise<PerceptionAdapter>
const loadAdapters: Record<AdapterName, AdapterLoader> = {
  paddle: async () => new (await import('../adapters/OnnxPaddleAdapter')).OnnxPaddleAdapter(),
  face: async () => new (await import('../adapters/MediaPipeFaceAdapter')).MediaPipeFaceAdapter(),
}

function alignTextRows(boxes: Observation[], aspect: number): Observation[] {
  const angles = boxes.flatMap(({ line }) => line ? [line.angle] : []).sort((a, b) => a - b)
  const angle = angles[Math.floor(angles.length / 2)]
  if (angles.length < 3 || Math.abs(angle) < 0.035) return boxes
  const cos = Math.cos(angle), sin = Math.sin(angle)
  return boxes.map(box => {
    if (!box.line) return box
    const { centerX, centerY, w, h } = box.line
    return { ...box, x: centerX * cos + centerY * sin / aspect - w / 2,
      y: centerY * cos - centerX * sin * aspect - h / 2, w, h }
  })
}

function adjacentFieldValue(label: Observation, boxes: Observation[]): Observation | undefined {
  let right: Observation | undefined, below: Observation | undefined
  let rightGap = Infinity, belowGap = Infinity
  for (const box of boxes) {
    if (box === label || !box.text.trim() || startsWithFormField(box.text)) continue
    const dx = box.x - label.x - label.w
    const dy = box.y - label.y - label.h
    const rowOffset = Math.abs(box.y + box.h / 2 - label.y - label.h / 2)
    if (box.x > label.x && dx >= -label.w * 0.2 && dx <= Math.max(0.075, label.w * 1.6)
      && rowOffset <= Math.max(label.h, box.h) * 0.5 && dx < rightGap) {
      right = box
      rightGap = dx
    }
    const leftOffset = Math.abs(box.x - label.x)
    if (box.y > label.y && dy >= -label.h * 0.2 && dy <= label.h * 1.5
      && leftOffset <= Math.max(0.025, label.w * 0.35) && dy < belowGap) {
      below = box
      belowGap = dy
    }
  }
  return right ?? below
}

function includeAddressLines(anchor: Observation, boxes: Observation[], fields: Map<string, RedactionCategory>, policy: AgentPolicy) {
  let previous = anchor
  for (let line = 0; line < 3; line++) {
    const candidates = boxes.filter(box => box.y > previous.y + previous.h * 0.5
      && box.y - previous.y - previous.h <= previous.h * 1.5
      && Math.abs(box.x - anchor.x) <= Math.max(0.025, anchor.h)
    ).sort((a, b) => a.y - b.y)
    const next = candidates[0]
    if (!next || startsWithFormField(next.text) || !looksLikeAddressLine(next.text)
      || fields.has(next.id) || allowlistSpans(next.text.trim(), policy).length
      || !detect('Address: ' + next.text.trim(), policy).some(f => f.kind === 'address')) break
    fields.set(next.id, 'address')
    previous = next
  }
}

const splitTokens = new Set<RedactionCategory>(['ipv4', 'ipv6', 'email', 'api-key', 'jwt', 'discord-token', 'env'])

function includeSplitTokens(boxes: Observation[], labels: Map<string, RedactionCategory>, policy: AgentPolicy, aspect: number) {
  // DBNet can split tokens at dots, hyphens and equal signs. Only consult a
  // tight, same-baseline run, and require the normal risk rule to accept it.
  const ordered = boxes.filter(box => box.text.trim()).sort((a, b) => a.x - b.x)
  const candidatePolicy = { ...policy, allowlist: [], allowlistRegex: [] }
  for (const [start, first] of ordered.entries()) {
    let joined = first.text.trim(), last = first
    const parts = [{ box: first, begin: 0, end: joined.length }]
    for (let index = start + 1; index < ordered.length && parts.length < 4; index++) {
      const next = ordered[index]
      const h = Math.min(last.h, next.h)
      const gap = next.x - last.x - last.w
      if (gap > last.h / aspect * 0.8) break
      if (!h || Math.abs(next.y + next.h / 2 - last.y - last.h / 2) > h * 0.28
        || gap < -h / aspect * 0.7 || gap > h / aspect * 0.8) continue
      const begin = joined.length
      joined += next.text.trim()
      parts.push({ box: next, begin, end: joined.length })
      last = next
      const allowed = allowlistSpans(joined, policy)
      for (const finding of detect(joined, candidatePolicy)) {
        if (!splitTokens.has(finding.kind) || finding.end <= begin || (finding.start >= begin && finding.kind !== 'env')) continue
        const suppressed = allowed.some(span => span.start < finding.end && span.end > finding.start)
        for (const part of parts) {
          if (finding.start >= part.end || finding.end <= part.begin) continue
          if (suppressed) {
            if (finding.start <= part.begin && part.end <= finding.end && labels.get(part.box.id) === finding.kind) {
              labels.delete(part.box.id)
            }
          } else if (!labels.has(part.box.id)) labels.set(part.box.id, finding.kind)
        }
      }
    }
  }
}

function classifyText(boxes: Observation[], policy: AgentPolicy, aspect: number) {
  const aligned = alignTextRows(boxes, aspect)
  const inline = new Map(aligned.map(box => [box.id, detect(box.text, policy)[0]?.kind]))
  const fields = new Map<string, RedactionCategory>()
  for (const box of aligned) {
    const kind = formFieldKind(box.text)
    if (!kind || !policy.enabled.includes(kind)) continue
    const value = adjacentFieldValue(box, aligned)
    if (!value || fields.has(value.id) || allowlistSpans(value.text.trim(), policy).length) continue
    const prefix = box.text.trim().replace(/[：:=. –-]+$/, '') + ': '
    const finding = detect(prefix + value.text.trim(), policy).find(f => f.start >= prefix.length)
    if (finding) fields.set(value.id, finding.kind)
  }
  if (policy.enabled.includes('address')) {
    for (const box of aligned) {
      if (fields.get(box.id) === 'address' || inline.get(box.id) === 'address') {
        includeAddressLines(box, aligned, fields, policy)
      }
    }
  }
  for (const [id, label] of inline) {
    if (label && !fields.has(id)) fields.set(id, label)
  }
  includeSplitTokens(aligned, fields, policy, aspect)
  return fields
}

function maskRegions(boxes: Observation[], policy: AgentPolicy, bitmap: ImageBitmap): ImageRegion[] {
  const threshold = policy.confidenceThreshold ?? 0
  const aspect = bitmap.width / bitmap.height
  const fields = classifyText(boxes.filter(box => box.type === 'text' && (box.confidence ?? 1) >= threshold), policy, aspect)
  const regions: ImageRegion[] = []
  for (const { id, type, text, x, y, w, h, confidence = 1 } of boxes) {
    const label = confidence < threshold || (type === 'text' && !text.trim()) ? 'unreadable'
      : type === 'face' ? 'face' : fields.get(id)
    if (!label) continue
    // Pad past detector geometry to cover letter edges and face contours.
    const padY = h * (type === 'text' ? 0.28 : 0.05)
    const padX = type === 'text' ? Math.max(3 / bitmap.width, h * 0.48 / aspect) : padY / aspect
    const left = Math.max(0, x - padX), top = Math.max(0, y - padY)
    regions.push({ id, label, x: left, y: top,
      w: Math.min(1, x + w + padX) - left, h: Math.min(1, y + h + padY) - top })
  }
  return regions
}

export function createImageScanner(loaders = loadAdapters) {
  const adapters = new Map<AdapterName, PerceptionAdapter>()

  function disposeAdapter(name: AdapterName) {
    const adapter = adapters.get(name)
    adapters.delete(name)
    try { adapter?.dispose() } catch { /* The worker also releases resources on termination. */ }
  }

  async function scanAdapter(name: AdapterName, bitmap: ImageBitmap, policy: AgentPolicy) {
    let fallback: VisionFault = 'adapter-import'
    try {
      let adapter = adapters.get(name)
      if (!adapter) {
        adapter = await loaders[name]()
        adapters.set(name, adapter)
        fallback = 'adapter-init'
        await adapter.init()
      }
      fallback = 'adapter-scan'
      const observations = await adapter.scan(bitmap)
      fallback = 'scan-result'
      return { status: { name, ok: true } satisfies AdapterStatus, regions: maskRegions(observations, policy, bitmap) }
    } catch (error) {
      disposeAdapter(name)
      return { status: { name, ok: false, fault: faultFrom(error, fallback) } satisfies AdapterStatus, regions: [] }
    }
  }

  return {
    async scan({ bitmap, policy }: ImageScanRequest): Promise<ImageScanResponse> {
      const start = performance.now()
      const names: AdapterName[] = policy.blurFaces ? ['paddle', 'face'] : ['paddle']
      try {
        const results = await Promise.all(names.map(name => scanAdapter(name, bitmap, policy)))
        return {
          regions: results.flatMap(result => result.regions),
          adapters: results.map(result => result.status),
          latency: performance.now() - start,
        }
      } finally {
        bitmap.close()
      }
    },
    dispose() { for (const name of adapters.keys()) disposeAdapter(name) },
  }
}

export async function scanImage(request: ImageScanRequest, loaders = loadAdapters): Promise<ImageScanResponse> {
  const scanner = createImageScanner(loaders)
  try {
    return await scanner.scan(request)
  } finally {
    scanner.dispose()
  }
}
