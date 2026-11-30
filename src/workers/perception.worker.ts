import { Scanner } from './scanner'
import type { Request } from './protocol'

const scanner = new Scanner()
let pending = Promise.resolve()
// Keep initialization, policy changes and scans ordered across async adapters.
self.onmessage = (event: MessageEvent<Request>) => {
  pending = pending.then(async () => {
    const response = await scanner.handle(event.data)
    if (response) self.postMessage(response)
  })
}
