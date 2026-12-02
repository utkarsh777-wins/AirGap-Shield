# Task: Split Repository Into Focused `XCrypt-Agent` (Preserve Unified Baseline First)

This repository has been renamed to **XCrypt-Agent**. Live streaming, continuous video broadcast, and live meeting protection are moving to a separate native repository (`XCrypt-Creator`). Refactor this repo into a clean, production-grade, offline-first browser privacy firewall for AI browser agents (screenshots, pasted images, and raw DOM text).

## Step 0: Preserve the Unified Baseline (Before Any Deletions)
1. Confirm the working tree is clean (`git status`). If any verified hotfix changes remain uncommitted, commit them first.
2. Create an annotated tag and archive branch preserving the last unified Agent + Web Live Studio build:
   - `git tag -a v0.2-unified-baseline -m "Last unified Agent Guard + Web Live Studio build"`
   - `git branch archive/web-live-studio`
   - Push the tag and archive branch to `origin` so the web Live Studio implementation remains permanently recoverable.
3. Create a working branch `refactor/split-xcrypt-agent` for all changes below.

## Step 1: Audit Imports & Remove Live Studio / Broadcast Pipeline
1. Inspect `src/` and `scripts/` to verify exact dependencies before deleting any file.
2. Remove Live Studio, continuous capture, and broadcast-output modules that are NOT used by Agent Guard, such as:
   - `src/components/Studio.tsx`, `src/components/Studio.test.tsx`, `src/components/Monitor.tsx`, `src/components/useMonitor.ts`, `src/components/useSource.ts`, `src/components/RegionDrawer.tsx`, `src/components/RouteSwitch.tsx`
   - `src/pages/BroadcastOutputPage.tsx`
   - `src/core/ringBuffer.ts`, `src/core/ringBuffer.test.ts`, `src/core/broadcastCoverage.ts`, `src/core/broadcastCoverage.test.ts`, `src/core/canvasPool.ts`, `src/core/canvasPool.test.ts`, `src/core/boxTracker.ts`, `src/core/boxTracker.test.ts`
   - Live broadcast benchmark/verification helpers that only target `/studio` or `/output` (preserve or adapt privacy regression tests so Agent Guard image + DOM + offline + zero-secret audit checks remain enforced).
   - Remove unused `.gitkeep` placeholders inside non-empty directories.
3. Keep all shared local inference, sanitization, and Agent Guard modules intact (`AgentGuardPage.tsx`, `src/components/agent/`, `src/adapters/`, `src/workers/`, `src/core/riskEngine.ts`, `src/core/sanitizer.ts`, `src/core/audit.ts`, `src/core/sampleScreenshot.ts`, and local assets under `public/models/` and `public/ort/`).

## Step 2: Simplify `Policy` for Browser Agents (Remove Streaming Modes)
1. Refactor `src/core/policy.ts` and `src/components/PolicyControls.tsx` (and `src/store/session.ts` as needed):
   - Remove streaming presets (`Gaming`, `Work`, `Content Studio`), broadcast buffer delay (`bufferMs`), scan interval sliders, and OBS/webcam streaming terminology.
   - Replace with a clean **`AgentPolicy`** focused on screenshot & DOM sanitization:
     - Category toggles (API Keys/Secrets, Credit/Debit Cards, Indian IDs [Aadhaar/PAN/UPI], Emails, IPv4/IPv6, OTPs, Phone Numbers, Labeled PII Fields).
     - `blurFaces` toggle (**ON by default**).
     - Mask style selector (`Blur`, `Pixelate`, `Solid`).
     - Custom **Blocklist** (keywords & custom regex) and **Allowlist** (always wins so safe terms stay visible, with `localhost` / `127.0.0.1` configurable).
     - Optional quick presets tailored to agents only if helpful (e.g., `Strict` [default] and `Coding Agent`), plus JSON policy import/export.
2. Update `src/core/riskEngine.ts`, `src/core/sanitizer.ts`, `src/core/audit.ts`, and all unit tests to use the simplified `AgentPolicy` without weakening any Luhn, Verhoeff, Shannon Entropy, Regex, adjacent-label, or zero-secret audit invariants.

## Step 3: Make Agent Guard the Primary App & Rebrand to `XCrypt Agent`
1. Update `src/App.tsx` so `/` renders `AgentGuardPage` directly (and `/agent` redirects or aliases cleanly to `/` so existing links do not break). Remove the `Live Studio | Agent Guard` navigation toggle.
2. Rebrand consistently to **XCrypt Agent** across `index.html`, `vite.config.ts` (PWA manifest name/short_name/description), `package.json`, `README.md`, and visible UI copy.
3. Preserve COOP/COEP headers (`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: credentialless`) in both `vercel.json` and `vite.config.ts` (`server.headers` & `preview.headers`), keep `workbox` offline precaching clean (`cleanupOutdatedCaches: true`, `maximumFileSizeToCacheInBytes: 50 * 1024 * 1024`), and keep single-threaded WASM fallback when `!self.crossOriginIsolated`.

## Step 4: Export Language-Agnostic Shared Spec for `XCrypt-Creator`
Create a `spec/` directory at the repo root containing versioned, framework-agnostic contract files that `XCrypt-Creator` will also test against:
- `spec/policy.schema.json`: JSON Schema for core redaction categories, blocklist/allowlist rules, and override precedence.
- `spec/audit.schema.json`: JSON Schema for the zero-secret audit log format (strictly forbidding raw OCR text or matched secrets).
- `spec/risk-test-vectors.json`: Shared test corpus covering valid/invalid Luhn cards, valid/invalid Verhoeff Aadhaar numbers, PAN, UPI, API keys (`sk-`, `AIza`, `ghp_`), JWTs, `.env` assignments, IPv4, IPv6, emails, OTPs, adjacent form labels, allowlist overrides, and non-sensitive negatives.
- Add a Vitest test verifying `riskEngine` and `sanitizer` pass 100% of `spec/risk-test-vectors.json`.

## Step 5: Verify, Document & Push
1. Run:
   - `npx tsc --noEmit`
   - `npm run test -- --run`
   - `npm run build`
2. Run browser verification on both Chrome and Edge (where installed) against `npm run preview`:
   - Confirm `/` loads cleanly at `1440px` and `390px` with zero console errors and zero horizontal overflow.
   - Confirm real-model offline OCR + BlazeFace redaction completes on sample screenshots and raw DOM text with zero network requests in offline mode and zero raw secrets in audit output.
3. Update `README.md` (documenting `XCrypt Agent`'s scope and noting that live streaming/meetings moved to `XCrypt-Creator`) and `docs/ai-workflow.md`.
4. Commit cleanly in logical commits on `refactor/split-xcrypt-agent`, verify the diff, and push the branch to `origin` (do not force-push; report exact test counts, precache size, and commit hash so I can merge to `main`).