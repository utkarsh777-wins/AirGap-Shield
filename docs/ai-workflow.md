# XCrypt Agent development log

## Phase 2B · Themes and full-resolution OCR

The header theme toggle saves only the preferred appearance. The document reads the setting before loading the stylesheet. The sandbox and extension popup use the detokenizer's category rule to show whether approval is needed for an unpinned origin or on every use.

Large screenshots reach the image worker at source resolution. A reused detector canvas scans overlapping tiles through one model session. The worker maps detections back to source pixels, suppresses duplicates, and joins fragments clipped by a shared edge. Recognition reads the merged crops from the original raster and sends only geometry and category labels back to the page. Small images still use the single-pass detector path.

PP-OCRv6 Small now ships by default with the official ONNX exports and the ordered character list from its recognition configuration. It uses native dark-screen polarity and 48 px recognition batches. A successful scan leaves the model sessions ready for a second scan. Cancellation or failure terminates that worker before another image can use it. [OCR benchmark report](ocr-upgrade-report.md)

TypeScript, all 184 Vitest tests, the production web build, and the MV3 build passed. Chrome and Edge passed both app themes at 1440 and 390 px. The production build achieved 7/7 exact recall for 1080p and 1440p editor screenshots offline, with zero external requests and zero raw secrets in audit exports.

## Phase 2A · Ghost handles and extension

Text sanitization now supports Ghost Handles and Strict Strip. The web app keeps a session vault and shows handle metadata through the Active Session Vault drawer. The Agent Action Sandbox tests an outbound payload against the capture origin, freezes eligible actions that need approval and reports the release decision. Screenshot OCR still returns mask geometry and classifications, and image exports use opaque masks.

The detokenizer checks the entire batch before consuming a lease. First use at an eligible origin requires approval. A session pin is scoped to the handles in that action, and high-risk categories continue to prompt. Approvals expire after at most 60 seconds and are consumed once. An exhausted handle stays in the echo scrubber until expiry or explicit revocation. The shared vectors exercise release and block decisions, forged handles and echo scrubbing. Audit exports include action events using the same fixed tokens as redaction events.

The MV3 extension injects a content script on demand through active-tab permission. Its background worker sanitizes the rendered-text and form snapshot and owns vault leases and approval state. A confirmed fill is addressed to the captured top-level document and field, and the content script rechecks the origin and form destination before writing. Navigation and worker suspension end the extension session. The extension has its own Vite build and ships no inference assets.

TypeScript, 175 Vitest tests across nine files, the PWA build and the extension build passed. Workbox precaches 23 entries totaling 49,281.06 KiB (48.13 MiB). Headless Chrome and Edge passed at 1440 and 390 px with zero console errors and horizontal overflow. The offline checks exercised ghost approval and revocation, real PaddleOCR and BlazeFace masks, and schema-valid audit exports free of raw fixture values. An unpacked Chromium smoke test verified the extension's snapshot payload, approval freeze, denied decoy fill and approved local fill.

## Agent-only split · 2026-12-03

`/` now opens XCrypt Agent and `/agent` serves the same workspace. The streaming routes, capture loop, broadcast buffer and benchmark were removed. Their development history and reproduction commands below refer to the archived unified build at `v0.2-unified-baseline` and `archive/web-live-studio`.

The version 1 `AgentPolicy` controls text categories, face analysis, preview mask style, and literal or regex blocklist and allowlist rules. Face masking is enabled by default. Each screenshot is analyzed in a dedicated worker. The preview and export are derived from the analyzed raster, and copy/download always use opaque masks. Image output is held on incomplete analysis. Image and DOM audit entries both serialize through the same constrained, value-free format.

The policy schema, audit schema, and 45 risk vectors under `spec/` define the shared XCrypt-Creator contract. Vitest runs the corpus against the risk engine and sanitizer and checks the included adjacent-box layouts through image classification. The audit checks reject unknown fields, arbitrary tokens and category/token mismatches.

`npx tsc --noEmit`, all 153 Vitest tests across seven files, and `npm run build` passed. Workbox precaches 23 unique entries totaling 49,266.05 KiB (48.11 MiB), with one ONNX Runtime WASM set. The Vite preview and Vercel use matching COOP/COEP headers. ONNX Runtime keeps its single-threaded WASM path.

`node scripts/verify-privacy.mjs` passed in headless Chrome and Edge at 1440 and 390 px. Both routes loaded without horizontal overflow or console errors. With networking disabled, the service worker served the app and actual PaddleOCR and BlazeFace scans produced image masks. The checks also exercised DOM redaction, policy import and export, clipboard and drop inputs, opaque PNG export after a local reveal, and a schema-valid audit free of the fixture secrets. The browser observed zero failed or external HTTP requests.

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

## M7 · Broadcast-studio redesign

The interface now uses the deep-obsidian `#090b0e` / charcoal `#12161c` broadcast palette with ochre `#d4a359` actions, a compact 52 px header, a centred source switcher, monospace FPS/scan/mask telemetry, and a floating stage dock. The right rail starts with Gaming / Work / Content Studio cards, then either the distraction-free black/white rule chips or the full Content Studio controls. A collapsible drawer lists live regions with Lock/Unblur actions and a sanitized audit trail that records only action, category, mode, source and time; raw OCR text and custom rule values never enter the log. `src/components/icons.ts` centralises every Lucide icon, and no raw emoji remain in the UI.

The risk presets are now `gaming`, `work` and `studio`. `work` adds payment cards, call banners, faces and an NSFW/sensitive hook; `studio` enables every category and exposes entropy/confidence thresholds, regex rules and JSON import/export. Custom blacklist keywords match case-insensitively and whitelist keywords override both built-in and custom findings. Mock fixtures, worker tests and policy tests were updated for the new modes, with added coverage for custom overrides and audit sanitisation.

Performance fixes include a 1280×720/30 fps `getUserMedia` cap, a real-time local preview that never consumes the safety buffer, a downscale/upscale mask blur that only samples masked rectangles, pooled capture canvases with explicit cleanup, and a 50 MiB Workbox precache ceiling for future local model weights. The browser pass confirmed zero horizontal overflow at a true 390 px viewport and no console errors while switching modes, revealing a region and downloading the audit trail. Verification passed with TypeScript, 75 Vitest tests across five files, and the production PWA build.

## M8 · Checksum validation and text sanitizer

`luhn()` and `verhoeff()` now validate payment cards and Aadhaar before a region is labelled, so plausible digit strings are no longer masked blindly. `sanitizeTextPayload(rawText, policy)` returns sanitized text, detections and audit entries; it replaces every finding with a `[REDACTED_<CATEGORY>]` token and records only the category, token, surface and timestamp. The mock scene uses a Verhoeff-valid Aadhaar (`2345 6789 0124`). Added checksum acceptance/rejection, sanitizer token stability, redaction-category and audit-leak coverage. Verification passed with TypeScript, 82 Vitest tests across six files, and the production PWA build.

## M9 · Agent Guard workspace and output route

`react-router-dom` now serves `/` and `/studio` as the Live Studio, `/agent` as Agent Guard, and `/output` as a borderless broadcast stage. The shared header gained a compact `Live Studio | Agent Guard` switcher. Agent Guard accepts dropped, pasted or selected screenshots, offers a deterministic sample credential screenshot, pastes DOM text, previews masks with Blur / Pixelate / Solid, copies sanitized text and safe images, shows one-click Lock/Unblur regions, downloads a token-only audit log, and exposes the exact outbound JSON a cloud agent would receive. An Airplane Mode simulated check reports zero network requests; an optional Gemini call sends only the sanitized text. Broadcast Output opens `/output` and attaches the same-origin child canvas to the existing projector loop. Verification passed with TypeScript, 84 Vitest tests across seven files, the production PWA build, and headless Chrome at desktop and 390 px with zero console errors and zero horizontal overflow on all four routes.

## M10 · Real on-device vision adapters

`MediaPipeFaceAdapter` runs BlazeFace short-range through MediaPipe Tasks on CPU, and `OnnxPaddleAdapter` runs a DB text detector plus CRNN recognizer through `onnxruntime-web`, preferring WebGPU and falling back to local WASM. Weights live under `public/models/mediapipe` and `public/models/paddle`; the WebGPU bundle's asyncify WASM pair lives under `public/ort`. Adapters load through dynamic imports inside the perception worker, so the mock path stays instant and one missing model cannot stop manual zones or the studio. The worker reports per-adapter status, exposes `On-Device AI Active` or a specific `Fallback: Rules/Demo` reason, disposes every adapter on re-init, skips face inference when faces are disabled, and always closes transferred `ImageBitmap`s. DB connected components are cropped with height-relative padding, which brought the sample screenshot from one noisy region to exact `Aadhaar: 234567890124` recognition plus a card match. ONNX Runtime uses error-level runtime and session logging. The worker preserves console errors without filtering ONNX messages. Workbox now precaches `mjs`, `tflite` and `txt` assets with the 50 MiB per-file ceiling. Verification passed with TypeScript, 84 Vitest tests across seven files, and the production PWA build (28 precache entries); headless Chrome loaded `/`, `/studio`, `/agent` and `/output` at 390 px with no overflow or console errors, exercised the sample screenshot and a synthetic OCR upload with `On-Device AI Active`, and confirmed the Broadcast Output popup on `/output`.

## Milestones 2 and 3 · Cleanup gate

Milestone 2 corresponds to M9 (2f52f4a), and Milestone 3 corresponds to M10 (6397d34). Their route, model and 84-test verification summaries appear above. Cleanup removes the temporary scripts/verify.mjs and the worker console filter, retaining error-level ONNX diagnostics and ImageBitmap cleanup. The pre-existing deletion of MORNING_REPORT.md is excluded from these commits.

## Offline verification and Vercel production configuration · 2026-11-30

The cleanup gate passed TypeScript, all 84 Vitest tests across seven files, and the production build. Temporary verification scripts were removed. The pre-existing MORNING_REPORT.md deletion remains unstaged.

Real offline testing exposed a MediaPipe module-worker initialization failure hidden by the combined AI status. The local runtime now uses the installed @mediapipe/tasks-vision ES-module JavaScript/WASM pair, served at the existing local URLs. The adapter restores ModuleFactory for repeated initialization and routes INFO messages to console.info while preserving errors. Scanner inference errors remain visible. The studio now transfers bounded 640-pixel video snapshots to the worker, closes late or failed transfers, and allows the same 25-second scan timeout as Agent Guard. Fresh mask lifetimes begin when inference results arrive, avoiding immediate expiry after a slow scan. Mobile source and output buttons have explicit accessible labels.

Headless Chrome exercised /, /studio, /agent and /output at 1440 and 390 pixels with no horizontal overflow or console errors. After service-worker activation, browser network access was disabled and /agent and /studio were reloaded. Both paddle and face reported successful initialization. Uploaded synthetic credentials produced three OCR regions, and synthetic webcam frames completed actual inference. Both viewport runs recorded zero failed requests and zero external HTTP requests. The same checks were repeated through a local proxy applying the exact vercel.json headers, including crossOriginIsolated and the attached /output popup. Physical webcam quality, OBS capture and deployed Vercel edge behavior require the physical/deployment acceptance pass. Headless inference took roughly 2–3 seconds per frame, so the 1-second buffer alone cannot guarantee that new secrets are detected before broadcast.

Vercel rewrites extensionless routes to /index.html while excluding assets/, models/, ort/ and file paths. All responses receive Cross-Origin-Opener-Policy same-origin and Cross-Origin-Embedder-Policy credentialless. Routing follows the Vercel rewrites schema documented at https://vercel.com/docs/project-configuration/vercel-json.

The final Workbox build has 28 manifest entries covering 25 unique files. All six files under public/models and both files under public/ort are present. The 50 MiB per-file cache ceiling remains enabled. Models total 20,658,259 bytes, the ORT pair totals 28,801,195 bytes, and Vite also emits a 28,747,738-byte copy of the ORT WASM under assets. Shell, fonts and application chunks occupy approximately 1.03 MB. Workbox reports approximately 77,378 KiB including repeated icon/manifest entries. The duplicate emitted WASM accounts for 27.42 MiB of the offline cache.

For physical acceptance, run `npm run build` then `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort`. Open http://127.0.0.1:4173/studio in Chrome, choose Work and Webcam, grant camera permission, and wait for both adapters. Open Broadcast Output from the studio and select that Chrome pop-out in OBS Window Capture. Keep the studio open. Verify live preview responsiveness, output buffering, a manual solid mask, face detection and a disposable printed credential. After the service worker is ready, disconnect networking and reload /studio and /agent. Confirm local inference and an uploaded screenshot still work. The output canvas is 960×540. A separately opened /output page waits for its studio opener.

## Live capture and form redaction · 2026-12-01

Live Studio starts in Work with an idle 16:9 launch stage and explicit webcam and screen controls. Both sources pass unmirrored, aspect-preserving frames to the worker and renderer. Work and Gaming start with face masking disabled in the studio. Agent Guard's initial Work policy includes faces. Agent Guard starts with empty inputs. Its optional test case submits a generated image to the same OCR path as uploads.

OCR now scans from larger source snapshots, uses lower DBNet thresholds and padded recognition crops, and releases ONNX tensors after inference. The worker detects labeled form values within text lines and associates standalone labels with nearby OCR boxes on the right or below. Masks extend beyond detector geometry to cover letter edges. Vision Overlay shows the raw box geometry and can run face observations with face masking disabled. Recognized text stays in the worker.

The studio tracks geometry per category, expands masks immediately and eases inward edges. Tracks hold for 1.2 seconds and can bridge an in-flight scan. New regions update the mask counter, toast and audit drawer. The delayed output can apply a later scan to a queued frame when inference finishes within the buffer. The local preview follows the current source. OCR latency can exceed the one-second buffer, so use manual solid zones for areas that require continuous coverage.

`npx tsc --noEmit`, 97 Vitest tests across eight files, and the production build passed. Workbox precaches 24 entries totaling 49,307.39 KiB (48.15 MiB, down from 75.56 MiB). Chrome's Cache Storage contained just the canonical `/ort/` WASM file and its loader.

Headless Chrome checked `/`, `/studio`, `/agent` and `/output` at 1440 px and 390 px with the Vercel isolation headers. Both passes had zero horizontal overflow, overlapping studio header controls, console errors, failed requests or external HTTP requests. Generated webcam and screen streams ran through the real OCR and face adapters. The checks covered credentials, a small `.env` value, labeled form values, raw face boxes with masks disabled, solid mask coverage, reveal and re-lock, source track release, and masked pixels in the delayed output pop-out. Offline Agent Guard detected both the test case's Aadhaar and a face in an uploaded portrait. Clipboard and drop inputs were also exercised. The portrait was the public-domain [scikit-image astronaut fixture](https://scikit-image.org/docs/stable/api/skimage.data.html#skimage.data.astronaut).

Initial webcam fixture scans took about 2.8–2.9 seconds in headless Chrome. Hardware capture quality, the native picker, and OBS Window Capture timing remain physical acceptance checks.

## XCrypt privacy reliability pass · 2026-12-01

The Vite worker probe traced public-asset imports to the runtime loaders. The MediaPipe adapter now supplies the local ES-module factory directly, with a separate WASM URL. ONNX Runtime uses its bundled factory with a local binary override. This avoids the development transform on either public loader. Initialization and scan responses carry per-adapter status, so successful OCR detections still reach the preview after an independent face failure.

The raw delayed ring has been replaced by a bounded queue of opaque-masked snapshots. A result approves only the raster identified by its capture timestamp, sample ID and policy/source revision. Broadcast Output and Copy Frame read the same gated program. Agent Guard image exports use their analyzed raster with opaque masks. The optional Gemini test sends the value-free token report shown in the inspector after explicit action.

OCR geometry now pads line crops, deskews slanted text and stretches narrow contrast ranges. The worker associates additional identity-field aliases, separate values and address lines in the detected layout. Preview masks have latency-aware bounded retention. Source FPS counts video frames and the overlay exposes stage timings, mask age, and release counters. Model weights and licenses are unchanged.

The production Edge benchmark repeated seven layouts five times per version against commit `3e7d713`. Printed-card category coverage improved from 2/6 to 6/6, digital from 0/3 to 3/3, and the small-font fixture stayed at 3/3. Low-light and tilted cards each reached 6/6. The WebGPU/CPU profile favored WebGPU for DBNet and WASM for CRNN. The implemented split reduced overall p50/p95 from 533/1,151 ms to 369/528 ms. Cold inference fell from 3,323 ms to 1,901 ms.

TypeScript, 112 Vitest tests and the Vite production build passed. Edge verified opaque popup pixels, the hold on stale and failed scans, offline OCR and face masks, offline synthetic webcam and screen capture, image export and zero external inference requests. The isolated production preview and forced WASM checks also passed. Workbox precaches about 48.16 MiB. The sandbox blocked the default esbuild config loader and development dependency optimizer. Verification used the runner loader and a targeted Vite development worker probe.

The gate addresses frame synchronization and lifecycle failures. Text and face false negatives remain possible. The cursive fixture is a handwriting proxy, and physical handwriting, camera permissions, native display selection, OBS timing and deployed Vercel behavior still need verification. See the [privacy reliability report](privacy-reliability-report.md) for the measurements and manual acceptance commands.

## Broadcast performance and OCR hardening · 2026-12-01

Phase 2 began after checkpoint `361966d` was confirmed on `origin/main`. The performance branch separated the benchmark harness, capture and canvas-pool changes, timed fail-closed release and OCR changes. The timed release queue only receives opaque-masked rasters that match the analysis request. Preview scheduling remains independent. Chrome's projection test inspects every projected frame during deterministic transient text and single-character changes between scans. The four-slot pool remained fixed over 20,000 simulated inference cycles.

The small-font fixture reproduced the 100%-zoom screen capture miss with detector boxes present. A higher-resolution screen snapshot, 1280-pixel DBNet cap and dark-screen polarity adjustment improved full-field coverage. Expanded line deskew improved the steep-card fixture. An aggressive dim-card contrast adjustment reduced recall and was discarded. Overlay stages expose geometry and counts without decoding text outside the worker. See the [broadcast performance report](broadcast-performance-report.md) for before-and-after timings, synthetic coverage and exact manual acceptance steps.

## Phase 2 runtime hotfix · 2026-12-01

An open `361966d` Studio tab reproduced **Vision degraded**, a blank scan latency and a live preview when `2b829e1` took over its service worker. The new Workbox release purged the old tab's hashed worker chunk during activation. Clean-profile real-model tests had missed the failure because the app shell, worker and offline cache all came from the same build. The lab reproduction matches the reported symptoms. The physical recording did not include a worker exception or cache trace.

Workbox now waits for previous clients to close before activating a release. Studio exposes privacy-safe startup, adapter, scan and hold diagnostics. Retry Vision starts a fresh WASM worker and holds output until it receives a matching analyzed frame. A rejected WebGPU detector run can retry its original bitmap once in WASM. Video-clock fallback and independent timeouts cover stalled compositor callbacks. Exact-frame matching, the existing frame age limit and opaque output masks still govern release.

All 115 existing Vitest tests were retained. The two added tests cover independent adapter failure, safe error reporting and WASM recovery. See the [Phase 2 hotfix report](broadcast-performance-report.md#phase-2-runtime-hotfix) for browser results and the remaining physical retest.

