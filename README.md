# AirGap Shield

**Offline-first, on-device visual and text privacy firewall.**

Built for Problem Statement 09, *On-Device PII & Credential Redactor for Browser Agents*, with a live studio for creator and OBS streams. AirGap Shield analyzes local pixels and text, applies a deterministic protection policy, and exposes redacted output and a sanitized audit trail.

## Workspaces

- **Live Studio** at `/` and `/studio` protects webcam and screen capture. Choose a source explicitly to start. Work mode is the initial policy.
- **Agent Guard** at `/agent` accepts image uploads, clipboard images, drag-and-drop screenshots, and pasted page text. Inspect the sanitized text and outbound JSON before an optional cloud handoff. **Load Test Case** runs a generated credential image through real local inference.
- **Broadcast Output** at `/output` is the clean 960×540 output canvas. Open it using the studio button so it can receive frames from the same-origin opener.

## Protection and live controls

| Mode | Starting policy |
| --- | --- |
| Work | Emails, OTPs, IPs, API keys, JWTs, environment secrets, high-entropy strings, payment cards, Aadhaar, PAN, UPI, labeled identity fields, phone numbers and call banners |
| Gaming | OTPs, IPs, emails and Discord credentials, with editable score/timer regex exceptions |
| Content Studio | Every category plus confidence, entropy, scan interval, blur strength, delay, regex and JSON policy controls |

Faces start off in Live Studio's Work and Gaming modes. Toggle **Faces** in the blacklist to mask them. Agent Guard starts in Work with face masking enabled. The blacklist also accepts custom keywords. The whitelist contains removable exceptions and active reveal overrides. Tap a mask to reveal or re-lock it, or drag across the stage to create a manual zone. Choose Blur, Pixelate or Solid, copy a safe frame, and download the audit log.

The preview has **0 ms intentional buffer delay** and follows the current source. The outgoing canvas defaults to a **1-second broadcast buffer**, which can apply detections that finish while a frame is queued. New content can reach the output before a slow scan completes. Use manual solid zones for content that must remain continuously concealed.

**Vision Overlay** shows raw OCR and face boxes without exposing recognized text. It can show a detected face even when face masking is disabled. A scan pulse, mask counter, detection notifications and region cards provide live feedback. Tracks match by category and spatial overlap, retain missed boxes for 1.2 seconds, and stay visible while the next scan is running. Policy and source changes clear reveal overrides.

## Architecture

```mermaid
flowchart LR
  A[Webcam / screen / uploaded image] --> B[Unmirrored bounded snapshot]
  B --> C[Perception worker]
  C --> D[PaddleOCR ONNX]
  C --> E[MediaPipe BlazeFace]
  D --> F[Deterministic risk engine]
  E --> F
  T[Pasted page text] --> F
  F --> G[Spatial tracking and policy overrides]
  G --> H[Real-time local preview]
  G --> I[Buffered broadcast output]
  F --> J[Sanitized text and JSON audit]
  J --> K[Optional user-triggered Gemini request]
```

- **MediaPipe BlazeFace** detects faces using the local Tasks Vision ES-module runtime on CPU. JavaScript, WASM and the TFLite model live under `public/models/mediapipe`.
- **PaddleOCR** uses a DB text detector and CRNN recognizer via `onnxruntime-web`, preferring WebGPU with WASM fallback. The detector uses ImageNet normalization, connected-component box extraction and padded crops. Recognition uses normalized RGB crops and CTC decoding. Weights and dictionary live under `public/models/paddle`, and the local ORT runtime pair lives under `public/ort`.
- **Risk engine** combines regex rules, Shannon entropy, Luhn card validation and Verhoeff Aadhaar validation. Its existing test targets a **<5ms p95** budget on a representative short OCR sample. This budget applies to deterministic text matching. OCR and face inference have separate device-dependent costs.
- **Form PII** uses labels such as `Student Name`, `Registration Number`, `DOB`, `Address` and `Phone` to redact their values. The OCR worker can also match a label to a nearby value on its right or immediately below it.
- **Worker ownership** transfers each `ImageBitmap` once and closes it in `finally`. Source switches stop capture tracks and terminate workers. ONNX inputs and output tensors are disposed after each inference.
- **Privacy boundary** keeps recognized screenshot text in the worker. UI observations contain only geometry, categories, confidence and source. Audit JSON records actions/categories/timestamps and sanitized tokens, with no raw secret values. Custom policies intentionally contain user-entered rules and should be handled separately from audit files.

Webcam inference and display both use unmirrored frames. Screen capture is letterboxed with the same coordinate transform used for inference, preview and output. NSFW and call-banner categories are adapter/rule hooks. This build includes face and text models, with no general NSFW classifier.

## Offline execution

After the first successful production load and service-worker activation, the app shell, local fonts, workers, models, dictionary and runtime files are precached. Reopen `/studio` or `/agent` without networking to run local inference. Initial loading requires enough free cache space and connectivity to download the assets. Browser cache eviction requires another online load.

Workbox allows files up to 50 MiB. The `/ort/` runtime pair is precached once. The redundant Vite-emitted ORT WASM is excluded from the precache. Runtime URLs point to the same origin. Gemini is optional, requires an explicit action and network access, and sends the sanitized text shown in the payload inspector. Local validation performs no Gemini request.

## OBS integration

1. Start the app, open `/studio`, choose **Work**, then **Start Webcam** or **Share Screen**. Grant capture permission and wait for the vision status. Use Vision Overlay to check framing, lighting and text size.
2. Add manual zones where needed, choose a mask style, and enable the **1s Buffer**. Check the region cards and reveal/lock controls using disposable test data.
3. Click **Broadcast Output** and keep its studio opener running. In OBS, add **Window Capture** and select the AirGap Shield output pop-out. Fit its 960×540 canvas to your scene.
4. Use that OBS scene for YouTube Live or Twitch, or start **OBS Virtual Camera** and select it in Meet, Zoom or Discord. Verify the captured output before going live. A separately opened `/output` page waits for an attached studio.

Physical camera quality, screen-share permission dialogs and OBS timing should be checked on the streaming machine. Clear, flat, well-lit printed text and readable screen text improve OCR. Detection can miss small, moving, oblique or low-contrast text.

## Local development

Use a current Node.js LTS release and npm, with Chrome or another browser supporting the required capture and WASM APIs.

```powershell
npm install
npm run dev
```

Open the local URL printed by Vite. Capture requires localhost or HTTPS and a user gesture. Use the production preview to test service-worker caching.

```powershell
npx tsc --noEmit
npm run test -- --run
npm run build
npm run preview
```

Open `http://127.0.0.1:4173/studio`. Wait for the service worker to activate, disconnect networking, reload `/studio` and `/agent`, and exercise real image/camera inference. The scan cadence is a requested minimum interval. Only one scan is outstanding, so slow inference limits the effective rate without blocking the preview.

Tests cover risk policies, checksum validation, sanitizer/audit privacy, frame cleanup, spatial tracking, worker protocol and initial workspace states. Synthetic adapters are gated to the Vitest environment. They are unavailable in the production worker.

## Vercel deployment

Import this repository into Vercel with the **Vite** framework preset, build command `npm run build`, and output directory `dist`. Deploy the configured project and verify direct refreshes on `/studio`, `/agent` and `/output`.

The root `vercel.json` provides the SPA fallback for extensionless routes while excluding asset paths, plus these response headers.

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

The same-origin output pop-out retains its opener under this configuration. The credentialless policy supports local runtime isolation while allowing the optional CORS-enabled Gemini request. Verify cache installation and offline execution on the final HTTPS origin, because each origin owns its own service-worker cache.

Development history and verification findings are in [docs/ai-workflow.md](docs/ai-workflow.md).
