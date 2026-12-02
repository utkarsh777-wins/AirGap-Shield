// Diagnostics cross the worker boundary. Use fixed messages rather than raw
// exception text, which may include model inputs, URLs or browser paths.
export const visionFaults = {
  'adapter-import': ['Adapter import', 'Local asset', 'The local adapter module could not load.'],
  'adapter-init': ['Adapter setup', 'Runtime initialization', 'The adapter could not initialize its local model and runtime.'],
  'ocr-fetch': ['PaddleOCR asset load', 'Local asset', 'A local OCR model or dictionary could not be read.'],
  'ocr-runtime': ['PaddleOCR session creation', 'Runtime initialization', 'ONNX Runtime could not initialize the local OCR models.'],
  'ocr-preprocess': ['OCR input preparation', 'Canvas', 'The OCR worker could not prepare pixels for inference.'],
  'ocr-detect': ['DBNet inference', 'Inference', 'The text detector could not finish its inference operation.'],
  'ocr-recognize': ['CRNN inference', 'Inference', 'The text recognizer could not finish its inference operation.'],
  'adapter-scan': ['Adapter inference', 'Inference', 'An adapter could not complete inference for this image.'],
  'scan-result': ['Scan result processing', 'Perception', 'The worker could not process the scan result.'],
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
