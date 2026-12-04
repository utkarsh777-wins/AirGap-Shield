import { createImageScanner } from './scanner'
import type { ImageScanRequest } from './protocol'

const scanner = createImageScanner()

self.onmessage = async ({ data }: MessageEvent<ImageScanRequest>) => {
  self.postMessage(await scanner.scan(data))
}
