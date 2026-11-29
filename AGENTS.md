# Mission: Build the AirGap Shield Skeleton (Autonomous Overnight Run)

Build a PC-first, mobile-compatible offline PWA ("AirGap Shield") using Vite + React + TypeScript + Tailwind CSS + vite-plugin-pwa + Vitest.

## Strict Guardrails
- Do NOT download large (>50MB) ML models or require API keys.
- Do NOT install heavyweight LLM libraries.
- Put ALL perception behind a clean `PerceptionAdapter` interface so we can swap between `MockPerceptionAdapter` (built & tested tonight) and `OnnxPaddleAdapter` (stubbed cleanly for morning integration).
- After EVERY milestone: run `npx tsc --noEmit && npm run test -- --run && npm run build`. Fix all errors until green, then make a clean git commit.
- If stuck on the same error for more than 3 attempts, log the blocker in `MORNING_REPORT.md` and proceed to the next milestone.
- Keep `/docs/ai-workflow.md` updated with architectural decisions and test results (this is graded for our hackathon rubric).

## Milestones (Execute Sequentially)

### M1: Project Scaffold & PWA Offline Shell
- Init Vite + React + TypeScript + Tailwind CSS + Vitest + `vite-plugin-pwa`.
- Configure clean dark minimalist theme (obsidian slate `#0b0d10`, surface `#14181f`, ochre gold accent `#d4a359`).
- Set up folder structure: `src/core/`, `src/workers/`, `src/adapters/`, `src/components/`, `src/store/`.

### M2: Risk & Policy Engine (`src/core/riskEngine.ts`) + Unit Tests
- Implement deterministic, sub-5ms PII/credential detectors:
  - Regex rules: Indian Aadhaar (12-digit spaced/unspaced), PAN (`[A-Z]{5}[0-9]{4}[A-Z]`), UPI IDs, 4-6 digit OTPs (context-aware near words like OTP/code/verify), IPv4/IPv6, emails, JWTs, AWS/API key prefixes (`sk-`, `AIza`, `ghp_`).
  - Shannon entropy detector for high-entropy secrets/tokens (length >= 16).
- Implement Policy presets: `gamer` (OTPs, IPs, Discord/emails), `developer` (API keys, JWTs, `.env` secrets), `id-card` (Aadhaar, PAN, phone, DOB), and `custom` JSON schema.
- Write comprehensive Vitest unit tests covering true positives, false positives (e.g., game scores/timestamps should NOT trigger OTP blur), and whitelist overrides.

### M3: 1-Second Frame Ring Buffer & Box Tracker (`src/core/ringBuffer.ts`) + Unit Tests
- Implement a fixed-size circular buffer holding timestamped frames (configurable delay: `0ms` or `1000ms`) with explicit memory cleanup (`close()` hook for `ImageBitmap`/`VideoFrame` to prevent mobile OOM).
- Implement bounding-box smoothing/hold logic so blur boxes persist cleanly for ~400ms between throttled AI scans without flickering.
- Write Vitest tests verifying FIFO ordering, exact delay behavior, and zero leaked references on eviction.

### M4: Web Worker Protocol & Pluggable Adapters (`src/workers/`, `src/adapters/`)
- Define typed worker request/response messages (`INIT`, `SCAN_FRAME`, `SCAN_RESULT`, `UPDATE_POLICY`).
- Build `MockPerceptionAdapter`: returns realistic simulated OCR text + bounding boxes (mock OTP popup, mock `.env` API key, mock ID card fields) and supports a "Simulate Sudden OTP Popup" trigger for testing.
- Create clean TypeScript stubs for `OnnxPaddleAdapter` and `MediaPipeFaceAdapter` with TODO markers showing exact drop-in points for `onnxruntime-web` and `@mediapipe/tasks-vision`.

### M5: Interactive Canvas Redaction & Tap-to-Unblur UI (`src/components/`)
- Build the main studio layout (responsive: full sidebar controls on PC, compact bottom controls on mobile):
  - Input source switcher: **Mock Demo Feed**, **Webcam (`getUserMedia`)**, **Screen Capture (`getDisplayMedia`)**.
  - Live HTML5 Canvas renderer drawing the feed + Gaussian/pixelated blur over flagged boxes.
  - **Tap-to-Unblur / Click-to-Unblur**: clicking/tapping any blurred box toggles it in the local whitelist and shows a subtle "Unblurred (tap to re-lock)" indicator.
  - **Manual Lock-Blur**: drag on canvas to draw a persistent custom blur zone.
  - Controls: Preset selector (`Gamer`, `Dev`, `ID Card`), 1-Second Safety Buffer toggle, Blur style toggle (Blur / Pixelate / Solid), Live Telemetry HUD (FPS, scan latency, active redactions, Offline status badge).

### M6: Final Verification & Morning Handoff
- Run full `npx tsc --noEmit && npm run test -- --run && npm run build`.
- Generate `MORNING_REPORT.md` listing:
  1. Completed milestones & git commit hashes.
  2. Exact test pass count.
  3. Exact commands to start the app and test Mock Mode, Webcam Mode, and Tap-to-Unblur.
  4. Next steps awaiting human review (wiring real PaddleOCR ONNX weights + Gemini natural-language rule compiler).
- STOP here and wait for human review.