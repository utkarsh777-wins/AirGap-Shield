// Diagnostics cross the worker boundary. Use fixed messages rather than raw
// exception text, which may include model inputs, URLs or browser paths.
export const visionFaults = {
  'worker-start': ['Worker startup', 'Worker module', 'The local worker could not start. The app cache may be from a different release.'],
  'worker-init-timeout': ['Worker startup', 'Timeout', 'The worker did not finish loading its adapters.'],
  'worker-crash': ['Worker execution', 'Worker error', 'The local worker stopped during capture.'],
  'worker-message': ['Worker messaging', 'Protocol', 'The worker message could not be read or matched to the active request.'],
  'adapter-import': ['Adapter import', 'Local asset', 'The local adapter module could not load.'],
  'adapter-init': ['Adapter setup', 'Runtime initialization', 'The adapter could not initialize its local model and runtime.'],
  'ocr-fetch': ['PaddleOCR asset load', 'Local asset', 'A local OCR model or dictionary could not be read.'],
  'ocr-runtime': ['PaddleOCR session creation', 'Runtime initialization', 'ONNX Runtime could not initialize the local OCR models.'],
  'ocr-preprocess': ['OCR input preparation', 'Canvas', 'The OCR worker could not prepare pixels for inference.'],
  'ocr-detect': ['DBNet inference', 'Inference', 'The text detector could not finish its inference operation.'],
  'ocr-recognize': ['CRNN inference', 'Inference', 'The text recognizer could not finish its inference operation.'],
  'adapter-scan': ['Adapter inference', 'Inference', 'An adapter could not complete inference for this frame.'],
  'scan-result': ['Scan result processing', 'Perception', 'The worker could not process the scan result.'],
  'scan-timeout': ['Frame scan', 'Timeout', 'The local worker did not return a result before the scan deadline.'],
  'snapshot-draw': ['Capture snapshot', 'Canvas', 'The source frame could not be drawn into the snapshot canvas.'],
  'snapshot-bitmap': ['Snapshot conversion', 'ImageBitmap', 'The browser could not create a bitmap for the worker.'],
  'snapshot-transfer': ['Snapshot transfer', 'Worker messaging', 'The bitmap could not be transferred to the worker.'],
  'preview-render': ['Preview rendering', 'Canvas', 'The browser could not draw the local preview.'],
  'output-render': ['Protected output rendering', 'Canvas', 'The analyzed frame could not be rendered with opaque masks.'],
} as const

export type VisionFault = keyof typeof visionFaults

export class VisionError extends Error {
  constructor(readonly fault: VisionFault, cause?: unknown) {
    super(visionFaults[fault][2], { cause })
  }
}

export function faultFrom(error: unknown, fallback: VisionFault): VisionFault {
  return error instanceof VisionError ? error.fault : fallback
}
