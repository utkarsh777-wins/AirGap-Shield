import { Scanner } from './scanner'
import type { Request } from './protocol'

// ONNX Runtime writes model-graph diagnostics straight to console.error. They
// are harmless and would otherwise look like application failures in the page
// console, so drop only ONNX-tagged lines and keep every other message.
for (const level of ['error', 'warn'] as const) {
  const original = console[level].bind(console)
  console[level] = (...args: unknown[]) => {
    if (args.some(value => typeof value === 'string' && value.includes('onnxruntime'))) return
    original(...args)
  }
}

const scanner = new Scanner()
let pending = Promise.resolve()
// Keep initialization, policy changes and scans ordered across async adapters.
self.onmessage = (event: MessageEvent<Request>) => {
  pending = pending.then(async () => {
    const response = await scanner.handle(event.data)
    if (response) self.postMessage(response)
  })
}
