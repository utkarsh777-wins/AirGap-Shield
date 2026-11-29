# AirGap Shield development log

## M1 · Offline shell

Vite builds a static React application. Workbox precaches the shell, local fonts, icons and JavaScript, including worker chunks. The shell requests no capture permissions on startup. Separate core, adapter, worker, component and store directories establish the runtime boundaries.

Verification passed. TypeScript, 1 Vitest test, and production build with generated service worker.

## M2 · Risk and policy

Each OCR region runs through enabled detectors in a stable order. Specific credential matches take priority over overlapping entropy results. Exact whitelist entries apply after overlap resolution. Custom policies select built-in rules through a validated JSON schema. The 5 ms budget is measured at p95 on a 228-character OCR sample, not as a bound for arbitrary documents.

Verification passed. TypeScript, 46 Vitest tests, and the production PWA build.

## M3 · Frame ownership and box tracking

The circular queue takes ownership on push and lends a frame for one synchronous draw. Consuming, evicting, switching delay, and teardown release owned resources. A tracker retains missed regions through 400 ms and eases only the trailing edges so smoothing still covers the newest observation.

Verification passed. TypeScript, 53 Vitest tests, and the production PWA build.

## M4 · Worker and adapters

The worker serializes typed requests and returns normalized regions, labels, capture time, and scan latency. OCR text stays inside the scan path. The synthetic renderer and adapter share fixtures. Live sources receive no synthetic observations. Optional PaddleOCR and face adapters report explicit initialization errors until local models are integrated.

Verification passed. TypeScript, 60 Vitest tests, and the production PWA build.
