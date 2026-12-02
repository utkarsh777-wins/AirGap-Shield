# XCrypt Agent

XCrypt Agent is an offline-first privacy firewall for AI browser agents. It redacts credentials and personal information from screenshots and pasted DOM or page text before they leave the browser. The project implements Problem Statement 09, On-Device PII & Credential Redactor for Browser Agents. Live streaming, broadcast output and meeting protection moved to XCrypt-Creator. The last unified build is preserved under the `v0.2-unified-baseline` tag and `archive/web-live-studio` archive.

## Use the app

1. Open `/` or the existing `/agent` link. Upload, drag in, or paste a screenshot into the drop zone. Paste DOM or page text into the text field. **Load Test Case** fills both inputs with synthetic data.
2. Set the **Redaction policy**. Faces are enabled by default. Text category controls cover API keys and secrets, cards, Aadhaar/PAN/UPI, email, IPv4/IPv6, OTPs, phone numbers and labeled fields. Add keywords or regular expressions to the blocklist and allowlist. Allowlist matches override both built-in and custom text matches. The default allowlist contains `localhost` and `127.0.0.1`, and both entries can be removed.
3. Review the result. **Blur**, **Pixelate**, and **Solid** control the local image preview. Click a masked region to reveal it in the preview. **Copy Safe Image** and **Download Safe Image** use the analyzed raster with opaque masks, including unreadable text regions. Image export is held while analysis is pending or a required model fails. Review for missed content before you share.
4. Copy the redacted text or download the versioned JSON audit. Audit entries contain timestamps, categories, fixed redaction tokens, and the surface. The outbound report contains these entries and analysis metadata. You can validate it locally or explicitly send the displayed report with the optional Gemini handoff.

Import and export the redaction policy as JSON to reuse it across sessions. After the production service worker finishes its first online installation, the application shell, models, dictionaries and runtimes are available offline. Screenshots, page text, and OCR run locally.

## Architecture

```mermaid
flowchart LR
  S["Screenshot"] --> W["Dedicated image worker"]
  W --> P["PaddleOCR · DBNet + CRNN"]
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

- **PaddleOCR** uses ONNX Runtime Web. The DBNet detector prefers WebGPU when supported and falls back to WASM. The CRNN recognizer uses local WASM. ONNX Runtime uses one WASM thread and works without cross-origin isolation.
- **BlazeFace** uses MediaPipe Tasks Vision on the CPU. Face masking can be disabled independently of OCR.
- The **risk engine** combines regex and context rules with Luhn for cards, Verhoeff for Aadhaar and a Shannon entropy threshold for unknown secrets. It matches labeled values inline and on adjacent text lines. The image worker also links nearby OCR boxes to their labels and joins tightly split tokens. Raw OCR text stays in the worker, which returns mask geometry, classifications and scan status. The unit suite checks that representative OCR text regions classify within 5 ms at p95.
- **Workbox** precaches the local models and one ONNX Runtime WASM binary. Releases wait to activate until previous clients close so open tabs can still load their worker chunks.

## Shared contracts

The version 1 contracts in [spec](spec/) are intended for both XCrypt Agent and XCrypt-Creator.

- [Policy schema](spec/policy.schema.json) defines detector names, mask preferences, custom rules and allowlist precedence.
- [Audit schema](spec/audit.schema.json) defines a closed set of fields, categories and tokens. It rejects extra fields and category/token mismatches.
- [Risk test vectors](spec/risk-test-vectors.json) contain synthetic inputs and expected matches, sanitized output and selected OCR layouts. To run a case, shallow-merge its `policyOverrides` into `defaultPolicy`. Findings appear in text order. OCR coordinates are normalized and a `null` expected category means no mask.

## Local development

```sh
npm install
npm run dev
npx tsc --noEmit
npm run test -- --run
npm run build
npm run preview
```

Run the production browser checks in a separate terminal with the preview server running. The script uses locally installed Chrome and Edge. Set `XCRYPT_BROWSER` to `chrome` or `msedge` to test just one browser. Set `XCRYPT_ORIGIN` if the preview uses a different port.

```sh
node scripts/verify-privacy.mjs
```

## Deploy on Vercel

Import the project as a Vite app and deploy with `npm run build` as the build command and `dist` as the output directory. The checked-in [vercel.json](vercel.json) rewrites application routes to `index.html`, serves model and runtime assets at their original URLs, and sets `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless`. Vite development and preview apply the same headers. Open the deployed app once online to populate the offline cache.
