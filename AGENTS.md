# Task: Broadcast-Studio Redesign, Icon System, 3-Mode Refactor & Performance Fixes

Refactor the AirGap Shield WebApp into a polished, minimalist broadcast-studio interface, restructure the modes into **Gaming**, **Work**, and **Content Studio**, and proactively fix performance and UX bottlenecks discovered along the way.

## 1. Visual Theme & Layout System
Adopt a high-contrast, minimalist dark broadcast-studio aesthetic (think OBS meets Linear):
- **Palette:**
  - App background: `#090b0e` (deep obsidian)
  - Elevated panels/cards: `#12161c` (charcoal slate)
  - Subtle borders: `1px solid #222935`
  - Primary accent (active states, primary buttons): `#d4a359` (muted ochre gold)
  - Safe/Online/Offline-ready indicator: `#34d399`
  - Active redaction/alert badge: `#f87171`
  - Typography: Clean sans-serif for UI; monospace (`ui-monospace`) for FPS, latency, regex rules, and audit logs.
- **Top Header Bar (compact, 52px height):**
  - Left: Minimalist shield mark + app title + `Offline Ready` / `Offline` status pill.
  - Center: Segmented source switcher (`Webcam`, `Screen Capture`, `Demo Feed`).
  - Right: Compact monospace telemetry (`FPS`, `Scan ms`, `Masks`) + `Broadcast Output` button.
- **Main Workspace (2-column on desktop, stacked on mobile with zero horizontal overflow at 390px):**
  - **Left/Center Stage (~70% width):** Clean 16:9 canvas container with a subtle live status pill in the top-left corner and a **floating bottom dock** containing: Mask Style (`Blur`, `Pixelate`, `Solid`), `1s Broadcast Buffer` toggle, `Clear Manual Zones`, and `Copy Safe Frame`.
  - **Right Control Rail (~30% width, 340–380px, cleanly scrollable):**
    1. **Mode Switcher ("What are you using this for?"):** 3 crisp tabs/cards with icons: **Gaming**, **Work**, and **Content Studio**.
    2. **Mode-Adaptive Controls:**
       - In **Gaming** and **Work**: Keep it clean and distraction-free—show editable **Blacklist (Auto-Blur)** and **Whitelist (Never Blur)** pill chips with `+ Add keyword/rule` inputs.
       - In **Content Studio**: Unlock deep customization—blur intensity slider, scan interval control, broadcast buffer delay slider (`0ms`–`1500ms`), per-category toggles (`OTPs`, `IPs`, `API Keys/Secrets`, `IDs & Cards`, `Phone/Call Banners`, `Faces`, `NSFW/Sensitive`), custom regex/keyword builder, and JSON policy import/export.
    3. **Detected Regions & Audit Log (collapsible bottom drawer):** Lists active masked/unblurred regions with one-click Lock/Unblur toggles and a `Download Audit Log (JSON)` button (never store raw secret values in the log).

## 2. Centralized Icon Registry
- Install `lucide-react` if not present.
- Create `src/components/icons.ts` exporting a clean, consistent icon map:
  - Sources: `Camera`, `Monitor`, `PlaySquare`, `Radio`
  - Modes: `Gamepad2` (Gaming), `Briefcase` (Work), `SlidersHorizontal` (Content Studio)
  - Controls & Status: `Shield`, `ShieldAlert`, `Eye`, `EyeOff`, `Lock`, `Unlock`, `Plus`, `X`, `Download`, `Copy`, `Trash2`, `WifiOff`, `Activity`
- Enforce consistent sizing (`w-4 h-4` in buttons/chips, `w-5 h-5` in headers) and remove any raw emojis or inconsistent SVGs.

## 3. Mode Refactor in `src/core/riskEngine.ts`
- Refactor presets to `gaming`, `work`, and `studio`:
  - **`gaming`**: Auto-blurs `OTP`, `IPV4`, `IPV6`, `EMAIL`, `DISCORD_TOKEN`; whitelists short game scores/timers/HUD numbers.
  - **`work`** (covers Work + IRL streams): Auto-blurs `API_KEY`, `JWT`, `ENV_SECRET`, `HIGH_ENTROPY`, `AADHAAR`, `PAN`, `UPI_ID`, `CREDIT_CARD`, `PHONE_CALL_BANNER`, `FACE`, and includes a clean `NSFW_SENSITIVE` category hook for the vision adapter; whitelists `localhost` / `127.0.0.1`.
  - **`studio`** (`Content Studio`): Starts from full customizability—lets users toggle any category, adjust entropy/confidence thresholds, and add custom blacklist/whitelist keywords or regexes dynamically.
- Support dynamic custom blacklist keywords (case-insensitive match) and custom whitelist keywords (always overrides detection) in the risk engine and worker.
- Update all Vitest unit tests to match `gaming` / `work` / `studio` and add tests for custom blacklist/whitelist overrides and audit log sanitization.

## 4. Autonomous Midway Performance & Stability Fixes
Audit the existing codebase as you refactor and apply these fixes:
1. **Fix Webcam Lag (Decouple Preview vs. Buffer):** Keep the user's local webcam preview 100% real-time (zero delay) so it never feels sluggish; apply the 1-second safety buffer strictly to the outgoing broadcast/buffer path.
2. **Cap Webcam Resolution:** Constrain `getUserMedia` to `width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }` so oversized frames don't choke `createImageBitmap()`.
3. **Fast Canvas Blur:** Replace heavy `ctx.filter = 'blur()'` with a fast downscale-upscale offscreen canvas blur on only the masked rectangles (`imageSmoothingEnabled = true`) to maintain smooth 30+ FPS.
4. **Offline Model Cache Limit:** In `vite.config.ts`, set Workbox `maximumFileSizeToCacheInBytes: 50 * 1024 * 1024` so future ONNX/MediaPipe weights precache cleanly offline.
5. **General Polish:** Fix any responsive overflow, keyboard focus/accessibility issues, or memory leaks (ensure `ImageBitmap.close()` and media tracks stop cleanly when switching sources).

## 5. Verification
- Run `npx tsc --noEmit && npm run test -- --run && npm run build`.
- Fix all errors until 100% green, commit cleanly, and log the redesign + performance fixes in `docs/ai-workflow.md`.