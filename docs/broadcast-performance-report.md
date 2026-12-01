# Broadcast performance and OCR hardening

The Phase 2 checkpoint is `361966db9aef91d38265c2c620f364a38480c9b2`. It was pushed to `origin/main` before Phase 2 work began on `perf/pipeline-ocr-hardening`. The remote had independently deleted `MORNING_REPORT.md`. Rebasing the reviewed checkpoint preserved that deletion and all local privacy reliability work.

## What the profiles found

- The checkpoint already rejected unsampled frames and avoided repeated preview draws on most display ticks. At about 30 presented FPS, it released about 1.25 analyzed frames per second in the moving synthetic streams. Opening Output changed median preview cadence by less than 1 FPS on those runs. The benchmark observed zero Studio main-thread long tasks during its timed windows. The synthetic throughput limit came from inference and single-frame coverage. Camera throughput and browser scheduling on the recording machine remain unmeasured.
- The 100% dark-editor fixture reproduced the reported gap. The checkpoint had detector geometry at all seven field centers but classified and covered zero full fields. A steeply tilted fictional card also had geometry at all six field centers and classified none. The classifier can only act on the recognizer's decoded result, so detector-box counts alone are a poor measure of masking.
- The two dim synthetic card fixtures already passed at the checkpoint. An experimental luminance stretch reduced the harder dim-card fixture from 6/6 fields to 3/6 and was dropped. A plausible explanation for the reported 8–10 physical camera FPS is exposure time. The synthetic 9 FPS case establishes the pipeline's behavior under that rate only. Neither physical recording was available for frame-by-frame measurement.

## Capture, release and memory

The checkpoint observed video callbacks but sampled and drained buffered output from the preview animation loop. The new pipeline samples directly from `requestVideoFrameCallback`. The compatibility path uses animation callbacks and video `timeupdate` events. It checks the presented-frame counter and media time because a detached video's compositor count can stay flat while its clock advances. The preview stays on its separate animation loop. Model readiness or a policy edit can trigger one fresh analysis of the current presentation when a static source stops producing callbacks. The screen snapshot follows source dimensions within a 1280–1920 pixel width range. The displayed preview and OBS program retain their fixed 960 × 540 output.

The queue holds opaque-masked approved canvases only. Four pre-allocated program slots represent about 7.91 MiB of RGBA backing pixels at 960 × 540. The program canvas, preview, source snapshot, compositor and vision runtime have separate memory. At 1920 × 1080 the single screen snapshot is about 7.91 MiB of RGBA pixels. The queue keeps older scheduled releases if full and drops excess approvals. A timer selects the newest due eligible release and returns superseded slots before projection. It does not depend on preview animation ticks. The canvas pool passed 20,000 simulated cycles with four slot allocations under pressure and clears. Browser GPU and decoder memory were outside that test.

The worker accepts one snapshot at a time, returns its capture timestamp, frame ID and source/policy revision, and closes the transferred bitmap in `finally`. The sender closes bitmaps if cancellation or a failed transfer retains ownership. ONNX detector and recognizer outputs and inputs are disposed after each inference. Detector geometry is extracted before tensor disposal, avoiding a separate copy of its probability map. There are no app-owned GPU buffers in this pipeline.

### Broadcast measurements

Chrome profiled synthetic 1280 × 720 webcam and 1920 × 1080 screen streams. The median below comes from three four-second windows per case, beginning as vision received its first sample. A preview redraw can reuse the current presentation when masks change. A program release is an independently analyzed capture. A stationary release can have the same content as its predecessor. The dim stationary fixture delivers 9 FPS intentionally. Its synthetic capture track reports manual frame requests, so its rate comes from frame metadata.

| Source | Output attached | Source FPS before → after | Preview draws/s before → after | Program releases/s before → after |
| --- | --- | ---: | ---: | ---: |
| Moving webcam | No | 30.24 → 30.25 | 30.47 → 32.00 | 1.25 → 1.25 |
| Moving webcam | Yes | 30.23 → 30.14 | 30.91 → 31.88 | 1.25 → 1.25 |
| Moving screen | No | 30.25 → 30.15 | 30.64 → 32.14 | 1.25 → 1.25 |
| Moving screen | Yes | 30.39 → 30.20 | 30.74 → 31.70 | 1.25 → 1.25 |
| Dim stationary webcam | Yes | 8.97 → 9.00 | 10.22 → 10.50 | 1.25 → 1.25 |
| Stationary screen | Yes | 30.20 → 30.39 | 30.91 → 31.89 | 1.25 → 1.25 |

With the popup attached, the four-second window spent about 31%–32% on the privacy screen at the checkpoint and about 25% after Phase 2. These samples include startup. Attached capture sample cadence was about 1.5 scans/s, and the timed four-second window ended before the last pending analysis could be published. The p95 time from sampling to bitmap transfer fell from about 0.9–1.0 ms to 0.6 ms in the moving attached cases. Cross-window draw call timings stayed at or below 0.2 ms at the median of per-run p95s. The benchmark saw six Studio canvases drawn to in each version and zero Studio main-thread long tasks. Reaching 30 unique broadcast frames per second would require a substantially faster coverage mechanism. Unverified frames stay off the program.

Two additional four-second runs per moving source observed the popup expiry stamp directly. Median capture-to-paint age was 1,007–1,008 ms at the checkpoint and 1,002–1,018 ms afterward with the one-second buffer enabled. Per-run p95 ranges were 1,007–1,128 ms before and 1,015–1,226 ms after. About 99% of the popup's animation ticks while showing protected content repeated the same frame in both versions. These ticks measure presentation opportunities. They include repeated frames and do not represent unique output throughput.

## What can reach the broadcast

Only the raster that the worker examined can be released, with all required adapters healthy for that raster, valid geometry, opaque policy and uncertainty masks, and the configured delay elapsed. The last eligible protected frame can remain on-screen through pending analysis for up to five seconds from capture. Worker errors, source or protection changes and expiry clear protection. Popup expiry has its own timer. Copy Frame reads the same gated program. Reveal overrides and decorative mask styles remain preview-only. Agent Guard keeps its independent final-image and outbound payload checks.

Coverage stays with the analyzed snapshot. A one-character change can invalidate the classification of adjacent pixels. At the measured inference cadence, moving material updates at scan speed. OCR and classification false negatives can still expose pixels in an analyzed frame. The synthetic leak regression injects an OTP marker and a single-character-sized change during an in-flight clean scan. It inspects every call that draws a projected frame as well as polling presentation frames. A controlled worker makes the scan boundaries deterministic.

## OCR and overlay

Screen capture keeps up to a 1920-pixel source snapshot for CRNN crops, with DBNet capped at a 1280-pixel long edge. A sampled luminance check inverts only strongly dark screen inputs for OCR. Webcam uses the existing detector resolution with wider deskew support for elongated boxes. The visible pixels keep their original orientation and luminance. The scanner joins tightly adjacent same-line token fragments using the existing risk rules, and expands text masks sideways using a minimum source-pixel margin and an amount proportional to line height.

Vision Overlay uses ochre outlines for recognized text or observed faces, dashed gray for unreadable or confidence-rejected regions, and red for risk-classified boxes. The user-selected mask style shows tracked masks in the local preview. Preview retention is bounded from the time of capture, so a late result cannot renew an old track as if it were new. Unverified broadcast pixels are represented by the hold screen or by continued display of the last eligible protected frame. Overlay geometry and raw OCR text never enter the program or clipboard frame.

The benchmark counts expected fields and whole rendered field bounds with fictional data. An exact category match and an opaque geometry covering the complete expected rectangle are separate measurements. Browser pixel checks independently exercise the paint and release path. The negative fixture contains ordinary text and should produce zero risk masks.

### OCR measurements

Chrome used the configured DBNet WebGPU/WASM provider list and the WASM CRNN provider. Each column covers 39 scans over 13 fixtures, three scans per fixture. Timing includes worker round-trip and bitmap creation, and the aggregate includes the cold first scan. Each coverage count is the minimum across the three runs.

| Measure | Checkpoint | Phase 2 |
| --- | ---: | ---: |
| Overall scan p50 / p95 | 534 / 968 ms | 403 / 662 ms |
| Cold scan | 1,732 ms | 1,138 ms |
| 100% editor zoom, full bounds | 0/7 | 4/7 |
| 125% editor zoom, full bounds | 1/7 | 4/7 |
| 150% editor zoom, full bounds | 4/7 | 4/7 |
| 200% editor zoom, full bounds | 4/7 | 4/7 |
| Steep printed card, classified | 0/6 | 6/6 |
| Tilted printed card, classified | 6/6 | 6/6 |
| Dim card with simulated glare, classified | 6/6 | 6/6 |
| Ordinary fixture, false-positive masks | 0 | 0 |

The four consistently recovered editor fields were IPv4, API key, email and OTP. The IPv6, environment assignment and JWT fixtures still need better recognition. The small-font editor fixture took longer at 100% zoom, with a p95 of 554 ms compared with 374 ms. The larger input and four recognized strings add work. This fixture remains sensitive to theme, compositing and font. The simulated handwriting is a cursive font. Physical handwriting, glare, perspective and moving cards are acceptance tests.

With WebGPU disabled, local DBNet, CRNN and face inference passed. Forced-WASM p50 and p95 were 751 ms and 1,317 ms across the same 39 synthetic scans. The editor at 100% retained 4/7 full fields and the steep card retained 6/6 classified fields.

## Verification and offline footprint

- `npx tsc --noEmit`, `npm run test -- --run` and `npm run build` passed. Vitest ran 115 tests in ten files, including the 20,000-cycle canvas pool test and the adjacent-token coverage regression.
- Headless Chrome loaded `/`, `/studio`, `/agent` and `/output` in development and production preview at 1440 and 390 pixels. It reported zero console errors, external HTTP requests and horizontal overflow. The real development worker loaded the vendored models.
- Production Chrome exercised the same-origin popup, source switches, initialization, delayed and hung scans, source stop, privacy hold, worker crash and manual zones. It checked all three preview mask styles and preview-only reveals. The projection checks also passed with `requestVideoFrameCallback` disabled in the test browser. Offline Chrome ran real OCR on synthetic webcam and screen streams and ran face detection via Agent Guard upload, paste and drop. The Agent Guard checks included opaque PNG export, local clipboard, value-free audit JSON and local payload validation.
- Workbox reported 24 precache entries and 48.17 MiB, compared with 48.16 MiB at the checkpoint. Cache Storage contained one ORT WASM file. Both ONNX models, MediaPipe assets and fonts remain same-origin. Model weights and licenses are unchanged.

## Reproduction and physical acceptance

```powershell
npm install
npx tsc --noEmit
npm run test -- --run
npm run build
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

In a second PowerShell window run the browser checks and profiles. Use `XCRYPT_SCREEN_WIDTH=1280` when profiling the checkpoint and omit it for Phase 2. Set `XCRYPT_ORIGIN` if preview uses a different port.

```powershell
$env:XCRYPT_BROWSER = 'chrome'
node scripts/verify-privacy.mjs
node scripts/verify-privacy.mjs --studio-only --fallback-video
$env:XCRYPT_RUNS = '3'
node scripts/verify-privacy.mjs --profile-only --ocr-matrix
node scripts/verify-privacy.mjs --profile-only --ocr-matrix --force-wasm
$env:XCRYPT_DURATION = '4000'
node scripts/benchmark-broadcast.mjs
node scripts/benchmark-broadcast.mjs --moving-output-only
```

1. Open `/studio` in Chrome. Start webcam and enable Vision Overlay in Work. Keep the test card fictional. Try a stationary card in good light, then repeat in dim light with glare, movement, handwriting and tilt. Compare Source FPS, recognized outlines, classified outlines and mask edges with Output both closed and attached. Turn Faces on separately and verify a consented subject.
2. Start Screen Capture using the native picker. Share a 1080p editor at 100%, 125%, 150% and 200% zoom. Use fictional IP addresses, email addresses, environment assignments and JWT-shaped strings. Scroll, move a Find popup over the page, and flash a fictional OTP for one or two source frames. Observe the Output window and record any missing or partial masks. Select Content Studio to test zero delay and 1.5 s delay. Try both dark and light themes.
3. Select the Output popup in OBS Window Capture. Keep Studio open. Record locally at 30 FPS and count changed frames in the recording. Observe the initial hold, pending-scan hold, source switch, capture stop and popup reattachment. Test a manual zone and a preview reveal, then verify the protected pixels in the OBS recording and Copy Frame.
4. With the production service worker activated, disconnect the network and reload `/studio` and `/agent`. Repeat screen OCR and fictional image upload and export. Check the native browser network panel for external requests, and inspect the audit export for synthetic values or filenames. Optional Gemini validation has a local-only mode.

## Phase 2 runtime hotfix

### Reproduction

Serve `361966d`, load its Studio, wait until that tab is controlled by Workbox, then serve `2b829e1` at the same origin and check for an update. The Phase 2 service worker invokes `skipWaiting()` and `clientsClaim()`. It removes the checkpoint's hashed perception worker from the shared precache during activation. The open tab retains its old JavaScript, so starting capture requests the removed module. The worker error arrives before `READY` or `SCAN_RESULT`. Studio shows **Vision degraded** and `— ms` while video and manual zones continue to draw. Broadcast stays on **Privacy hold**.

The upgrade reproduced in Edge and Chrome. A clean Edge Phase 2 profile completed real OCR and face inference and released opaque-masked synthetic screen and webcam snapshots offline. Previous browser checks used clean releases, and the direct worker benchmarks bypassed the Studio worker URL in the cached app shell. The original physical recording lacks the diagnostic details needed to attribute every failure on that machine to the cache upgrade.

### Fix and coverage

- A newly installed release waits until the previous release's tabs and output windows close. The existing shell retains access to its cached worker and lazy adapter modules during that time.
- The Studio status opens a diagnostic panel with adapter readiness, the selected execution backend, scan status, last completion, failure operation and broadcast hold reason. Worker messages contain fixed diagnostic codes. **Retry Vision** terminates the current worker, clears protected output and starts a WASM worker against the existing capture.
- A rejected WebGPU detector operation can create a WASM detector and retry the same immutable bitmap once. Independent adapter failures remain visible and a required failure blocks output. Media-clock events provide a fallback when video frame callbacks stall. Worker deadlines run independently of preview animation.
- The release gate requires matching frame ID, capture timestamp and policy/source revision. It releases only eligible opaque-masked snapshots within the existing five-second frame age limit and honors the configured release delay.

The cache test takes an already built release directory in `XCRYPT_PREVIOUS_BUILD`. Run `node scripts/verify-privacy.mjs` with that variable set and the hotfix built into `dist`. The harness serves both builds on one temporary loopback origin. It checks the old worker URL remains cached while the update waits, scans and checks protected pixels offline, closes the old clients, and repeats with the new cache. Select the browser with `$env:XCRYPT_BROWSER = 'msedge'` or `$env:XCRYPT_BROWSER = 'chrome'` in PowerShell.

### Windows browser verification

| Browser | Production OCR p50 / p95, 35 scans | Forced WASM OCR p50 / p95, 7 scans |
| --- | ---: | ---: |
| Edge | 471 / 869 ms | 899 / 985 ms |
| Chrome | 531 / 735 ms | 976 / 1,231 ms |

The production profiles used WebGPU and WASM for DBNet and WASM for CRNN. Both browsers verified real-model masks, scan latency and opaque popup pixels with synthetic webcam and display streams in development and production. Each browser passed offline inference during and after upgrades from `361966d` and from `2b829e1`. The controlled-worker tests separately checked transient pixel leaks, mask styles, source changes, worker crash, retry and popup reattachment. Offline Agent Guard passed OCR, face detection, copy, export, paste and drop checks. Both browser runs checked each route at 1440 px and 390 px with zero console errors and horizontal overflow. TypeScript, 117 Vitest tests and the production build passed. Workbox generated 24 precache entries at about 48.17 MiB with one ORT WASM in Cache Storage.

The six-case Chrome broadcast harness also passed. In the single moving-source runs with an attached popup, projection updated at 1.33 frames/s for webcam and 1.50 frames/s for screen capture, with a median capture-to-output time of about 1.01 s for both.

### Physical retest in Edge on Windows

1. Run `npm run build` and `npm run preview -- --host localhost --port 4173 --strictPort`. Open `http://localhost:4173/studio` while online. In a profile that used Phase 2, open Edge DevTools, select **Application → Service Workers → Update**, and wait for the new worker to show as waiting. Close every Studio, Agent Guard, Broadcast Output and installed PWA window on that origin, then reopen Studio. The browser can activate the waiting release once those windows close.
2. In Work mode, select **Start Webcam** and grant permission. Show a stationary printed card with `qa-bot@example.test` and `OTP: 364851`. Turn on **Vision Overlay** and click the vision status. Check for a completed scan, automatic masks and a PaddleOCR backend. Select **Broadcast Output** and verify it advances from **Privacy hold** to the opaque-masked fixture.
3. Switch to **Screen Capture** and use the native picker to share an editor containing the same fictional values. Confirm the source change holds output until a new protected snapshot appears. Click **Retry Vision** and check for the same hold and recovery with PaddleOCR reporting `wasm`. Detach and reopen the output. Capture only the output window in OBS and check stop returns it to **Privacy hold**.
4. Once **Offline Ready** appears, disconnect the network and reopen Studio on the same origin. Repeat capture and upload the fictional test case in Agent Guard. Record the diagnostic panel if a scan fails, using only fictional input. Physical webcam, native screen selection and OBS capture remain manual acceptance checks.
