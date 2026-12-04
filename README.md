# XCrypt Agent

XCrypt Agent is an offline-first privacy firewall for AI browser agents. It redacts credentials and personal information from screenshots and pasted DOM or page text before they leave the browser. The project implements Problem Statement 09, On-Device PII & Credential Redactor for Browser Agents. Live streaming, broadcast output and meeting protection moved to XCrypt-Creator. The last unified build is preserved under the `v0.2-unified-baseline` tag and `archive/web-live-studio` archive.

## Use the app

1. Open `/` or the existing `/agent` link. Upload, drag in, or paste a screenshot into the drop zone. Paste DOM or page text into the text field. **Load Test Case** fills both inputs with synthetic data.
2. Set the **Redaction policy**. Faces are enabled by default. Text category controls cover API keys and secrets, cards, Aadhaar/PAN/UPI, email, IPv4/IPv6, OTPs, phone numbers and labeled fields. Add keywords or regular expressions to the blocklist and allowlist. Allowlist matches override both built-in and custom text matches. The default allowlist contains `localhost` and `127.0.0.1`, and both entries can be removed.
3. Review the result. **Blur**, **Pixelate**, and **Solid** control the local image preview. Click a masked region to reveal it in the preview. **Copy Safe Image** and **Download Safe Image** use the analyzed raster with opaque masks, including unreadable text regions. Image export is held while analysis is pending or a required model fails. Review for missed content before you share.
4. Copy the redacted text or download the versioned JSON audit. Audit entries record timestamps, actions, categories, fixed redaction tokens and surfaces. The outbound report contains these entries and analysis metadata. You can validate it locally or explicitly send the displayed report with the optional Gemini handoff.

Use **Light** or **Dark** in the header to change the appearance. The browser remembers the theme locally. Import and export the redaction policy as JSON to reuse it across sessions.

After the production service worker finishes its first online installation, the application shell, models, dictionaries and runtimes are available offline. Screenshots, page text, and OCR run locally.

## Ghost handles and approvals

**Ghost Handles** is the default for page text. It replaces detected values with handles such as `XCRYPT_EMAIL_9a4f1c2e`. Repeated values in the same category and capture scope reuse a handle. **Strict Strip** uses fixed `[REDACTED_*]` tokens. Older imported policies that omit the mode use Strict Strip. Screenshot exports always use opaque masks.

1. Enter the page's actual origin under **Page text source origin** and choose **Set source origin**. The current text is sanitized for that origin. Text captured without an origin produces handles that can be correlated but cannot be released.
2. Paste an agent's proposed action into **Agent Action Sandbox** and enter the destination. **Load Test Case** uses `https://checkout.example.test` as the source. Try that destination and a different one to compare the approval and block decisions. The sandbox simulates release locally and reports the outcome without showing the resolved value.
3. Choose **Approve Once**, **Pin Origin for Session**, or **Deny (Send Decoy)**. A pin applies to the handles in that request and the exact scheme, hostname and effective port. High-risk categories such as payment cards, identity numbers and credentials still ask on every use. Unknown, expired, revoked, exhausted or cross-origin handles stay as decoys. A batch with an ineligible handle keeps every handle in the payload.
4. Open **Active Session Vault** to check eligible origins, session pins, expiry and remaining uses. Use **Revoke** for one handle or **Wipe Vault** for the whole session. The default lease lasts 15 minutes and a pending approval lasts up to 60 seconds. Core callers can set a shorter TTL or a bounded use count per entry. The vault and approvals live in memory. Audit files contain fixed category labels and tokens.

## Chrome and Edge extension

1. Run `npm run build:extension`.
2. Open `chrome://extensions` or `edge://extensions`. Enable **Developer mode**, select **Load unpacked**, and choose `extension/dist`. [Edge sideloading guide](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading)
3. Open the extension from the toolbar on a regular HTTP(S) page. **Copy Sanitized Page for Agent** copies JSON with the origin, sanitized rendered text and captured fields. Populated input and textarea values are masked as whole values. Review the clipboard snapshot before sharing it.
4. Paste a proposed handle into the popup, choose a captured field, and click **Evaluate fill**. Approve, pin, or send the decoy. The extension fills the captured field locally in the same top-level document. It checks the field and form destination again before writing. It leaves form submission to you. A page can read values it receives, so approve only on origins you trust.

The extension is scoped to the active tab and has its own vault and audit counts. Reloading or navigating the tab, wiping the vault, or the browser suspending the extension worker invalidates the session. Copy a fresh snapshot to continue after an idle suspension. [Chromium service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)

## Architecture

```mermaid
flowchart LR
  S["Screenshot"] --> W["Dedicated image worker"]
  W --> P["PP-OCRv6 Small · DB + CTC"]
  W --> F["MediaPipe BlazeFace"]
  D["Pasted DOM text"] --> R["Deterministic risk engine"]
  P --> R
  F --> I["Padded image masks"]
  R --> I
  R --> T["Redacted text"]
  I --> O["Local preview + opaque PNG"]
  I --> A["Value-free audit"]
  T --> A
```

- **PP-OCRv6 Small** is the production OCR model and runs offline through ONNX Runtime Web. Detection prefers WebGPU when supported and falls back to WASM. Recognition runs on WASM with 48 px, aspect-preserving crops batched by width, and keeps the screenshot's original polarity. Images up to 1280 × 960 use one detector pass. Larger screenshots keep their source resolution and use overlapping tiles. The worker merges detections in source pixels and reads each merged line from the original raster.
- The image worker reuses initialized OCR and BlazeFace sessions for successive scans. Each scan closes its bitmap and clears OCR scratch buffers. An interrupted or failed scan restarts the worker before the next image can be analyzed. [OCR benchmark report](docs/ocr-upgrade-report.md)
- **BlazeFace** uses MediaPipe Tasks Vision on the CPU. Face masking can be disabled independently of OCR.
- The **risk engine** combines regex and context rules with Luhn for cards, Verhoeff for Aadhaar and a Shannon entropy threshold for unknown secrets. It matches labeled values inline and on adjacent text lines. The image worker also links nearby OCR boxes to their labels and joins tightly split tokens. Raw OCR text stays in the worker, which returns mask geometry, classifications and scan status. The unit suite checks that representative OCR text regions classify within 5 ms at p95.
- **Workbox** precaches the local models and one ONNX Runtime WASM binary. Releases wait to activate until previous clients close so open tabs can still load their worker chunks.
- **Ghost vault and detokenizer** correlate text values in memory, enforce exact-origin eligibility and approval, and scrub exact, base64 and URL-encoded echoes of vaulted values from responses. The extension build includes the text pipeline and uses a separate output directory.

## Shared contracts

The version 1 contracts in [spec](spec/) are intended for both XCrypt Agent and XCrypt-Creator.

- The policy schema defines detector names, mask preferences, text redaction modes, custom rules and allowlist precedence. [Policy schema](spec/policy.schema.json)
- The audit schema defines redaction and action events with a closed set of fields, categories and tokens. It rejects extra fields and category/token mismatches. [Audit schema](spec/audit.schema.json)
- The shared corpus contains synthetic inputs, expected matches, strip output, selected OCR layouts and ghost approval sequences. Shallow-merge a case's `policyOverrides` into `defaultPolicy`. Findings appear in text order. OCR coordinates are normalized and a `null` expected category means no mask. [Risk test vectors](spec/risk-test-vectors.json)

## Local development

```sh
npm install
npm run dev
npx tsc --noEmit
npm run test -- --run
npm run build
npm run build:extension
npm run preview -- --host 127.0.0.1
```

Run the production browser checks in a separate terminal with the preview server running. The script uses locally installed Chrome and Edge. Set `XCRYPT_BROWSER` to `chrome` or `msedge` to test just one browser. Set `XCRYPT_ORIGIN` if the preview uses a different port.

```sh
node scripts/verify-privacy.mjs
```

## Deploy on Vercel

Import the project as a Vite app and deploy with `npm run build` as the build command and `dist` as the output directory. The checked-in [vercel.json](vercel.json) rewrites application routes to `index.html`, serves model and runtime assets at their original URLs, and sets `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless`. Vite development and preview apply the same headers. Open the deployed app once online to populate the offline cache.
