import { scanImage } from './scanner'
import type { ImageScanRequest } from './protocol'

self.onmessage = async ({ data }: MessageEvent<ImageScanRequest>) => {
  self.postMessage(await scanImage(data))
}
