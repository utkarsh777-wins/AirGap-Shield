# Task: Fix Real Live Detection, Remove Demo/Mock UI Clutter, Upgrade Studio Interactivity & Write README.md

Audit and upgrade AirGap Shield from commit `c140012` so real webcam and screen-capture redaction works reliably, the studio feels like a live reactive application rather than a static page, all demo/mock UI clutter is removed from production views, and the repo has a proper `README.md`.

## 1. Diagnose & Fix Real Live Detection (`MediaPipeFaceAdapter` + `OnnxPaddleAdapter`)
1. **Check Webcam Mirroring Bug:** Verify that frames sent to `OnnxPaddleAdapter` and `MediaPipeFaceAdapter` are **never** horizontally mirrored before inference (mirrored text breaks OCR completely). If the user-facing webcam preview is mirrored for comfort, keep OCR/face inference on the unmirrored source frame and flip only the rendered display coordinates cleanly.
2. **Verify & Tune Live OCR & Face Blur:**
   - Ensure **Work** mode is the default mode on first load (not `Gaming`, which skips faces, IDs, and credentials).
   - Audit `OnnxPaddleAdapter` preprocessing (frame scaling, DBNet thresholds, crop padding, and box persistence across frames) so printed text on both **Screen Capture** (e.g., `.env` files, API keys, emails, cards, Aadhaar, OTPs) and **Webcam** (flat printed text/IDs) reliably detects and stays masked without flickering between ~500ms scan cycles.
   - Add **box persistence / TTL smoothing** (e.g., hold active OCR/face masks for ~800–1200ms after last detection with smooth interpolation) so masks don't flash off between scans.
   - Add a **Live Detection Test / Vision Overlay** toggle inside the studio dock (off by default, or toggleable with one click) that draws subtle bounding outlines around raw detected text/face boxes and shows a live scan pulse so the user can immediately verify what the local AI is seeing on camera or screen.
3. **Deduplicate Precache & Clean Stray Artifacts:**
   - Fix the duplicate 27.42 MiB ORT WASM copy in the Vite/Workbox precache (currently 75.56 MiB total; deduplicate so only one ORT runtime set is precached).
   - Remove stray `dist/check.mjs` or any leftover debug scripts so builds stay clean.

## 2. Remove All "Demo" and "Mock" Clutter From the Production UI
- **Live Studio (`/`, `/studio`):**
  - Remove the `Demo Feed` button from the top source switcher (keep only real sources: **Webcam** and **Screen Capture**).
  - Remove any visible "Mock", "Demo", or "Simulated" labels/triggers from the live UI. Keep internal mock adapters strictly for Vitest unit tests (`*.test.ts`), not exposed as user-facing controls.
  - When no source is active yet, render an interactive launch state inside the 16:9 stage with clear primary buttons to **Start Webcam** or **Share Screen** (plus quick keyboard/drag instructions).
- **Agent Guard (`/agent`):**
  - Keep real image upload, clipboard paste (`Ctrl+V`), drag-and-drop image support, and DOM/page text sanitization front and center. Remove any "Demo/Mock" branding—if keeping a quick-test button for judges, label it cleanly as **Load Test Case** (or remove fake/mock wording entirely).

## 3. Make the UI Feel Alive, Interactive & Responsive (Not a Static Page)
Preserve the dark obsidian + ochre gold palette (`#090b0e`, `#12161c`, `#d4a359`), and upgrade the interactivity and visual feedback:
- **Populate Active Protection Chips in the Right Rail:**
  - Under **Blacklist (AUTO-BLUR)**, render the active mode's real enabled categories as interactive toggleable pills (e.g., in `Work`: `Faces`, `API Keys`, `Emails`, `Cards (Luhn)`, `Aadhaar (Verhoeff)`, `PAN`, `UPI`, `OTPs`, `Phone/Calls`, plus any user-added custom keywords with an `×` remove button).
  - Under **Whitelist (NEVER BLUR)**, render the active mode's real built-in exceptions (e.g., `localhost`, `127.0.0.1`, game scores/timers, Tap-to-Unblur overrides) as removable chips so neither section looks dead or empty.
- **Live Telemetry & Reactive Feedback:**
  - Add a subtle live scanning indicator (animated pulse dot while worker is scanning) and flash/highlight the `Masks` counter + toast notification whenever a new secret or face is caught and blurred.
  - Add smooth micro-transitions on mode switches, button clicks, drawer expand/collapse, and floating dock hover states.
  - In **Detected Regions & Audit Log**, keep it visible/scannable with live region cards (category badge, confidence/source, one-click `Reveal` / `Lock` button) so users see real-time feedback the second anything is masked.

## 4. Write a Comprehensive `README.md`
Create a crisp, well-structured `README.md` at the repo root covering:
- **Project Overview:** AirGap Shield — Offline-First, On-Device Visual & Text Privacy Firewall (built for Problem Statement 09: On-Device PII & Credential Redactor for Browser Agents, extended to real-time creator/OBS streams).
- **Key Features:** Dual workspaces (`Live Studio` & `Agent Guard`), 3 adaptive modes (`Work`, `Gaming`, `Content Studio`), decoupled 0ms preview vs. 1s broadcast safety buffer, Tap-to-Unblur & manual lock zones, zero-secret JSON Audit Log, and 100% offline PWA execution after first load.
- **Architecture & Local AI Stack:** Clean diagram + breakdown of MediaPipe BlazeFace, PaddleOCR ONNX (`onnxruntime-web` WebGPU/WASM), and `<5ms` deterministic Risk Engine (Regex, Shannon Entropy, Luhn, Verhoeff).
- **Live Streaming / OBS Integration:** Clear 4-step guide for capturing `/output` via OBS Window Capture for YouTube Live, Twitch, or OBS Virtual Camera (Meet/Zoom/Discord).
- **Local Development, Testing & Deployment:** Exact `npm install`, `npm run dev`, `npm run test -- --run`, `npm run build`, `npm run preview`, and Vercel deployment instructions (including `vercel.json` headers).

## 5. Verification
- Run `npx tsc --noEmit && npm run test -- --run && npm run build`.
- Fix any broken tests (update tests that previously clicked `Demo Feed` in the UI so they test real source states cleanly, while keeping unit tests for scanner/riskEngine/sanitizer passing).
- Verify in headless Chrome at desktop and `390px` mobile width that `/`, `/studio`, `/agent`, and `/output` load with zero console errors and zero overflow, and confirm the reduced precache size.
- Commit cleanly and update `docs/ai-workflow.md`.

## Extra Fixes
- **Face Blur Default:** Keep `Faces` OFF by default in Live Studio (`Work` and `Gaming` modes) so the user's own webcam face isn't blurred unexpectedly; keep it toggleable in the right rail and ON by default in Agent Guard (`/agent`).
- **Field-Label PII Redaction:** In `src/core/riskEngine.ts` and the OCR post-processor, detect ID/form labels (`student name`, `name`, `registration number`, `reg no`, `roll no`, `id no`, `dob`, `address`, `phone`) and automatically redact the value on the same line or in the nearest adjacent OCR bounding box to the right/below.
- **Keep Printed-Text Testing Easy:** Ensure the Vision Overlay toggle shows raw OCR text boxes so we can verify OCR accuracy live on screen capture and flat printed cards.