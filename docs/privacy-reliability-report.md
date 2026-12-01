# XCrypt privacy reliability report

The follow-up [broadcast performance report](broadcast-performance-report.md) covers Phase 2. It records the source-driven sampling and four-slot queue, the stronger per-projection leak regression, and the small-font and steep-card OCR measurements. The earlier results below describe the checkpoint architecture and test environment.

## 1. Executive summary

The broadcast canvas and Studio clipboard share a fail-closed release path. The gate approves only the raster sent to the perception worker and uses opaque masks. It holds a prior eligible raster briefly during new analysis and switches to a privacy screen when coverage expires or the worker fails. Agent Guard uses the same per-adapter coverage check for image exports. Local previews remain interactive and can show sensitive pixels.

The existing OCR weights stay in place. Crop padding, line deskewing, contrast normalization and field association improve the handling of synthetic identification cards. The lab results describe specific fixtures. Physical handwriting, lighting, camera motion and distant credentials still need acceptance testing.

## 2. Original observed failures

- Edge on Vite development showed a public asset import error for the MediaPipe JavaScript loader. Production preview reported AI readiness.
- The handwritten participant badge and printed university ID were poorly redacted. The reported scan durations were 1,236.8 ms and 1,177.8 ms. Face masking was disabled on the printed ID trial.
- The recordings showed text left visible for sustained periods and in the Broadcast Output window. The in-app audit had an ID detection at a time when the active mask count was zero.
- The 1,000 ms delay was shorter than those scans. Earlier synthetic tests had cold scans around 2.8–2.9 s. The reported 144 FPS came from the preview animation loop.

## 3. Confirmed root causes and unresolved hypotheses

| Finding | Evidence |
| --- | --- |
| Module-worker runtime loading | Tasks Vision first tried a classic-script load, then retried with a dynamic module import. The application had already loaded the local factory, but passed the loader path back to Tasks Vision. Vite import analysis can turn the retry into a transformed public-file request. In the Vite worker probe, ORT also reproduced the same 500 on `/ort/ort-wasm-simd-threaded.asyncify.mjs?import` until configured with the binary-only override. |
| Clipped and slanted recognition crops | DBNet localized all marked targets on the baseline fixtures. Inspection of fictional synthetic glyphs showed clipped strokes and errors in email punctuation, OTP labels and identity labels. The old recognizer compressed tilted axis-aligned rectangles into horizontal lines. |
| Narrow field context | Form matching omitted common guardian, student-ID and participant aliases. It used one nearest value and did not cover aligned address continuations. |
| Audit versus preview state | Audit entries are retained detection history. The former track lifetime was 1.2 s and could run out around scan transitions. Worker results and the capture timeline are unavailable for the physical event, so its exact cause remains unproven. The shared preview transform used the same unmirrored 16:9 letterbox as inference. |
| Raw timed release | The old ring held raw capture rasters. Deadline expiry was independent of whether the exact frame was scanned, and a later sample could supply boxes for a different frame. The zero-delay branch also rendered straight from the source. |
| Unsafe image export | Agent Guard exported the preview canvas, including user reveals, visual blur and potentially an unfinished scan. The old outbound preview included the image filename and freeform page text. |

## 4. Architecture before and after

Before the change, capture fed a responsive preview and a raw delayed ring. The monitor applied preview tracks and scan history to available frames. The output pop-up copied the program canvas.

Capture now presents video frames to the local preview. The monitor retains one sampled raster while its bitmap transfers to a single worker request. The result carries capture time, sample ID and policy/source revision. Geometry is normalized against that raster. Required adapters must succeed for that request. The program ring receives only opaque-rendered canvases and the output pop-up mirrors the program canvas. It independently clears an expired projection.

The OCR worker returns geometry, categories, counts, timings and adapter status. Image and OCR data stay inside the local processing path. The optional Gemini report is composed from typed tokens, counts and policy metadata. Agent Guard still exposes redacted text for local review and copy.

## 5. Files changed

- `src/adapters/` and `src/workers/` handle local loader initialization, OCR preprocessing, field layout and stage diagnostics.
- `src/core/broadcastCoverage.ts` validates coverage. `src/core/boxTracker.ts` provides bounded preview persistence. `src/core/riskEngine.ts`, `policy.ts` and `sanitizer.ts` support the revised field taxonomy and text handling.
- `src/components/useMonitor.ts`, `Monitor.tsx`, `Studio.tsx` and `src/pages/BroadcastOutputPage.tsx` connect capture diagnostics, masks, exact-frame release and the output viewer.
- `src/components/agent/scanImage.ts` and `src/pages/AgentGuardPage.tsx` handle cancellable image analysis, opaque exports and the value-free outbound handoff.
- `scripts/verify-privacy.mjs`, `scripts/fixtures/` and Vitest files cover synthetic regressions. The README and workflow log describe the updated behavior.

## 6. Detection accuracy evaluation

The harness records whether a detection of the expected category covers each annotated value center. It also records whether any generated mask covers the center. It checks actual output pixels in separate renderer tests. A fixture repeated five times tests consistency and timing. These repeated scans represent seven distinct layouts, so the counts are descriptive.

| Fixture | Localized before and after | Correct category before | Correct category after |
| --- | ---: | ---: | ---: |
| Clean digital credentials | 3/3 | 0/3 | 3/3 |
| Printed student ID | 6/6 | 2/6 | 6/6 |
| Cursive participant badge | 2/2 | 0/2 | 2/2 |
| Small-font credentials | 3/3 | 3/3 | 3/3 |
| Printed ID tilted 7.4° | 6/6 | 0/6 | 6/6 |
| Low-light printed ID | 6/6 | 1/6 | 6/6 |
| Ordinary text, scores, timers and localhost | 0 marked values | 0 masks | 0 masks |

The cursive badge uses a typeface with slight per-field rotation as a synthetic handwriting proxy. No handwriting model or held-out handwriting corpus was evaluated. Localized boxes with no decoded value, or below the selected confidence threshold, receive opaque masks in strict exports. Text missed by DBNet or misread as plausible ordinary text can remain visible. No separate full-document detector or barcode reader was added. The gate covers pending analysis, and Studio manual zones can cover known document locations.

No model weights, dependencies or licenses changed. OCR uses the existing DBNet/CRNN weights and dictionary. Faces use the vendored MediaPipe BlazeFace short-range TFLite model. The synthetic portrait is test-only and excluded from the precache.

The built-in ImageGen tool produced [the fictional portrait](../scripts/fixtures/fictional-portrait.jpg) with this prompt. “Photorealistic ID-photo style head-and-shoulders portrait of a completely fictional adult for an on-device face detection regression fixture. Straight-on centered head, neutral friendly expression, eyes visible, diffuse daylight, plain pale gray background, entire hairline and chin in frame. Simple unbranded shirt. Square crop. No lettering, logos, borders or watermarks.” The test copy was resized to 384 × 384 JPEG.

## 7. Performance evaluation

The benchmark transfers a 960 × 540 bitmap to the real worker with Paddle and face inference enabled. Timings start before bitmap creation and end at response receipt. The comparison uses the committed `3e7d713` application as the baseline. Nearest-rank p95 includes cold inference. Laptop/browser load and accelerator selection affect results.

| Case | Baseline p50 / p95 | Current p50 / p95 |
| --- | ---: | ---: |
| All 35 scans | 533 / 1,151 ms | 369 / 528 ms |
| Printed ID | 1,013 / 1,076 ms | 411 / 446 ms |
| Low-light ID | 1,000 / 1,151 ms | 496 / 504 ms |
| Ordinary text | 479 / 487 ms | 264 / 292 ms |

The cold digital scan fell from 3,323 ms to 1,901 ms. The intermediate profile that requested WebGPU for both models spent 1,110 ms p50 on printed-card recognition. Forcing WASM in a single-run probe cut that stage to 265 ms and increased detector time from about 206 ms to 933 ms. The checked-in provider split keeps WebGPU for DBNet when available and runs CRNN in WASM. The final printed-card run measured 185 ms p50 detection, 223 ms p50 recognition and 5 ms p95 risk evaluation. Overall p50 improved by 31% and p95 by 54% on this host. The overall sub-300 ms target remains open.

Source FPS counts browser-presented video frames. Vision Overlay includes actual preview draws, scan completions per second, the sampling offset from the video callback, detector and recognition durations, face inference, risk evaluation, detected and recognized region counts, sensitive masks and oldest track age. Broadcast counters distinguish released analyzed frames, deliberately unsampled presentations and rejected samples. Worker readiness and the configured execution backend are reported separately from output state. Fallback browsers without video-frame callbacks omit source FPS.

The hot path avoids drawing duplicate preview frames, keeps a single request outstanding and reuses OCR canvases and input storage. CRNN runs one region at a time. The installed model returned a two-item batch on a synthetic tensor probe despite single-item output metadata. Variable-width batching needs accuracy and throughput verification before use. The detector size stays capped at 960 on its long edge.

Exact sampling bounds release throughput to completed inference. Approximate scene fingerprints would introduce an unverified path from changed pixels to broadcast. The queue holds up to 16 opaque 960 × 540 rasters, with one extra pooled slot during insertion. That is about 34 MiB of RGBA pixels before browser backing-store overhead. Multi-threaded WASM, model replacement, ROI scheduling and hardware memory profiling remain open.

## 8. Broadcast protection behavior

- A match requires frame ID, capture timestamp and current revision. A stale or incomplete result cannot enqueue its raster. A bad worker message or renderer error conceals output.
- Release requires the configured minimum delay and a frame younger than five seconds from capture. Backpressure can discard queued analyzed frames. Unsampled frames never enter the ring.
- The last eligible opaque-masked raster can remain visible during a new scan. Missing coverage, worker failure, unavailable capture and source/policy/zone edits clear the program. Delay zero only changes the minimum wait.
- Tap-to-Unblur and visual mask styles apply to preview. A protected export uses opaque masks for configured detections and uncertain localized regions. Whitelist and category configuration still affect policy decisions.
- The local preview uses spatial tracks and an adaptive 1.2–4.5 s lifetime. It is a low-latency editing surface. Moving targets can outpace preview masks.
- The gate addresses frame/result synchronization. Model and classifier false negatives can still expose pixels inside an analyzed frame. When the browser is suspended, a previously published opaque-masked frame can persist until rendering resumes.

## 9. Offline and deployment verification

The production preview installed and activated Workbox. The build reported 24 precache entries and 49,318.18 KiB (48.16 MiB). Cache Storage contained the local models, MediaPipe WASM and one ORT WASM file. The regression harness passed an offline application reload, Agent Guard OCR, fictional portrait face masks via upload, paste and drop, and Live Studio synthetic webcam and display capture with real model inference. The attached popup rendered opaque pixels offline and returned to privacy hold on stop. The direct output URL opened in hold.

A local production preview with the exact `vercel.json` response headers loaded all four routes at desktop and 390 px. Edge reported cross-origin isolation and SharedArrayBuffer availability. The separate forced-WASM profile hid WebGPU only inside the test worker. Both OCR and face succeeded with all expected fixture marks in that seven-scan run. Observed end-to-end times ranged from 807 to 1,070 ms on the forced-WASM path. The SPA fallback and header values were checked locally. Live Vercel edge verification remains open.

## 10. Regression test results

| Verification | Result |
| --- | --- |
| TypeScript | `npm.cmd exec tsc -- --noEmit` passed |
| Vitest | `npm.cmd run test -- --run --configLoader runner` passed all 112 tests in nine files |
| Production | `npm.cmd run build -- --configLoader runner` passed. Built routes loaded in Edge preview |
| Development worker | The real module worker loaded and ran both local adapters under Vite transformation without public loader errors. The standalone probe disabled dependency optimization to isolate the worker |
| Studio and output | Browser pixel checks passed for initialization, delayed and hung scans, transient frames, expired coverage, zero-delay failure, a simulated crash, source switching, manual zones, each preview mask style, opaque output and preview-only reveals |
| Agent Guard | Browser checks passed typed text, copy paths with an intercepted clipboard, opaque PNG download, value-free audit export and offline image intake. The Gemini body was inspected locally |
| Console and network | The passing Edge browser runs reported no browser errors or external HTTP requests |

This Windows sandbox denies esbuild directory enumeration above the checkout. Vite's standard config bundler and the full development dependency optimizer were blocked by that permission error. The runner loader worked for Vitest and the production build. The targeted development probe exercised the actual runtime loaders and models. Full development UI startup on a normal host remains a manual check.

Fixtures also cover checksum-valid and invalid payment cards and Aadhaar values, PAN, JWTs, API keys, OTPs, IPs, quoted .env assignments, multiline addresses, score/timer negatives and whitelist rules. All fixtures use fictional values. No real credentials, private images or external OCR services were used.

## 11. Unresolved issues

- Physical Edge webcam quality, camera permissions, native screen selection, OBS timing and Vercel edge behavior require human verification.
- Rotations beyond the tested tilt, camera perspective, motion blur, long-distance text, unfamiliar ciphers or handwriting and portrait occlusion still need broader testing.
- OCR bounding-box center coverage is a proxy for field coverage. It does not establish complete glyph, document or barcode concealment.
- The broadcast updates at inference cadence and can freeze or hold during slow analysis. High-refresh capture can still have low output throughput.
- The hosted application retains the public ORT compatibility loader while the installed WebGPU bundle supplies the runtime factory. The duplicate build-emitted WASM stays outside the precache.

## 12. Physical acceptance checklist

In PowerShell from the repository root, run the checks and start development.

```powershell
npm.cmd ci
npm.cmd exec tsc -- --noEmit
npm.cmd run test -- --run
npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

1. In current Edge open `http://127.0.0.1:5173/studio`. Choose **Start Webcam**, grant access, enable **Vision Overlay**, and open DevTools Console and Network. Expect local adapter readiness, independent face/OCR status and same-origin model requests. The public loaders should produce no module-import errors.
2. In Work mode hold a fictional printed card at reading distance. Include a student name, mixed registration ID, guardian and multiline address. Repeat with a fictional handwritten badge, low light, perceived movement and tilt. Check box alignment and output pixels. Record misses and latency. Enable **Faces** separately and show a consented test subject or the fictional fixture.
3. Open **Broadcast Output** and select that window in OBS Window Capture. Switch between webcam and screen capture, briefly flash a fictional OTP between scans, and stop capture. The output should show an analyzed snapshot or **Privacy hold**. Repeat with delay set to zero and with CPU throttling. Never select the local preview for OBS.
4. Draw a manual zone across a field, switch Blur, Pixelate and Solid, then reveal and re-lock it. Preview treatment should change. Output and Copy Frame should still use opaque masks. During a privacy hold Copy Frame should be disabled.

Stop dev, build and start preview.

```powershell
npm.cmd run build
npm.cmd run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

In a separate PowerShell window run `node scripts/verify-privacy.mjs`. For a profile using the WASM provider, run `node scripts/verify-privacy.mjs --profile-only --force-wasm`. In the Windows automation sandbox, append `--configLoader runner` to the build/preview commands and after `--run` for Vitest if esbuild cannot enumerate the parent folder.

5. Open `http://127.0.0.1:4173/agent`, wait for service-worker activation, disable the network, and reload. Upload, paste and drop synthetic screenshots and the fictional portrait. Verify typed tokens, an opaque image download and an audit with category metadata. Check that image export is held during analysis. Review the exact optional Gemini report while leaving Airplane Mode enabled.
6. Still offline, open `/studio`, restart webcam and open its attached `/output`. Try automatic text, optional face and manual zones. Open `/output` directly in another tab and verify the privacy screen with no attached studio.

## 13. Recommended next steps

- Collect controlled physical-video data across lenses, distances, motion, lighting, card layouts and consented handwriting. Annotate full glyph extents and measure recall and false positives per field and condition.
- Evaluate browser-compatible handwriting or document models with a licensed model card and a repeatable accuracy, p95, memory and cache-size comparison. Add a model only after measured lift.
- Evaluate deployment-host edge headers and OBS frame cadence. Consider an opt-in full-card manual capture zone for stationary desk cameras and a separate offline barcode adapter if the test corpus supports it.
