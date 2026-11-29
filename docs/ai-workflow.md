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

## M5 · Interactive studio

The renderer caps acquisition at 15 frames per second. Mock snapshots store scene descriptors. Real capture uses bounded, aspect-preserving canvas snapshots and releases backing stores on close. Timestamped scan history matches delayed frames to the observed scene. A new mock scene waits for its first matching scan before display. Session-local overrides and manual zones stay in memory. User gestures initiate video-only capture, and source switches stop existing tracks.

The first shell check assumed the product name was a single HTML text node. It now verifies rendered text and the mock startup state. Browser review prompted a full-width mobile source selector and an on-canvas reveal indicator. Added coverage for alphabetic high-entropy tokens.

Verification passed. TypeScript, 61 Vitest tests, and the production PWA build. An isolated headless Chrome session exercised canvas reveal/re-lock, a dragged manual zone, three presets, three mask styles, the delay toggle, the OTP trigger, and expanded view. Synthetic webcam and display streams rendered with zero mock detections. Offline reload restored the mock worker and masks. Desktop and 390 px mobile screenshots were inspected. Physical capture devices and native sharing dialogs require human review.

## M6 · Final verification and handoff

The final sequential gate passed on Node 24.20.0. TypeScript reported no errors, all 61 tests passed across four files, and Vite generated the production worker and service worker with a 364.28 KiB precache. The morning report includes commit references, repeatable launch commands, acceptance steps and the remaining human integration decisions.
