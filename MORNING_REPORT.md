# AirGap Shield · Morning handoff

The offline PWA is ready for review. Mock mode demonstrates automatic detection and redaction end to end. Webcam and screen capture display real video and support manual zones. All processing runs on the device. This build requires no API keys or model downloads.

## Milestones

| Milestone | Delivered | Commit | Passing tests |
| --- | --- | --- | ---: |
| M1 | Vite, React, TypeScript, Tailwind, Vitest and installable offline shell | `0c1a7cd` | 1 |
| M2 | Deterministic detectors, presets, custom JSON policy validation and whitelist handling | `343e373` | 46 |
| M3 | Timestamped circular buffer, frame cleanup and box tracking | `73fed52` | 53 |
| M4 | Typed worker, mock perception, PaddleOCR and MediaPipe adapter stubs | `c963c05` | 60 |
| M5 | Responsive canvas studio, capture sources, masks, manual zones, buffer and telemetry | `c1dbdfe` | 61 |
| M6 | Final verification and morning handoff | See handoff revision below | 61 |

## Verification

**61 tests passed across 4 test files.** The Windows command used at each milestone was:

```powershell
cmd /d /c "npx tsc --noEmit && npm run test -- --run && npm run build"
```

The risk engine checks a 5 ms p95 budget on a representative OCR region. The browser HUD reports worker scan time for the mock adapter. Real OCR inference and its latency are awaiting integration.

Production browser checks passed in headless Chrome for selecting all presets and styles, toggling the buffer, triggering the OTP, tapping a mask twice, dragging a manual zone, expanding the monitor, and reloading with the network disabled. Offline reload restored the worker and redactions. The 390 px mobile layout had no horizontal overflow. Synthetic webcam and screen streams exercised both capture paths. Physical camera operation and the native screen picker remain for human review.

## Start the app

Run in PowerShell in this checkout. Dependencies are already installed locally. For a fresh checkout, run `npm.cmd ci` first.

```powershell
Set-Location 'C:\Users\Utkarsh\airgap-shield'
npm.cmd run build
npm.cmd run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

Open [the local studio](http://127.0.0.1:4173/). Use the production preview for offline testing. For development with live reload, run `npm.cmd run dev -- --host 127.0.0.1 --port 5173` and open [the development studio](http://127.0.0.1:5173/).

## Acceptance walkthrough

1. **Mock mode.** Keep **Mock Demo Feed**, **Gamer**, and the one-second safety buffer selected. After the buffer fills, verify three masked regions. Select **Simulate OTP popup** and watch the extra OTP mask appear. The trigger uses Gamer policy and lasts six source seconds.
2. **Tap-to-unblur.** Click or tap the masked server address. The IP becomes readable and a re-lock indicator appears. Tap the same region again to restore the mask. The buttons under **Detected regions** provide a keyboard alternative.
3. **Manual lock.** Drag a rectangle across the terrain. The zone persists across frames. Choose **Pixelate**, **Solid**, and **Blur** to compare its appearance. Switch sources to clear session zones and reveal overrides.
4. **Other presets.** Select **Dev** to inspect simulated credentials, then **ID Card** to inspect simulated ID fields. The worker applies the selected policy to the corresponding demo fixture.
5. **Webcam.** Choose **Webcam** under **Input source** and allow video access. Verify that the canvas shows the camera and that dragging creates a persistent mask. Switch back to **Mock Demo Feed** to release the camera. If permission is denied, the studio reports the reason and resumes mock mode.
6. **Screen capture.** Choose **Screen Capture** and select a window or tab. Drag to mask a region in the studio preview. End sharing in the browser and confirm the studio returns to mock mode. The masks affect the studio canvas. The original shared window remains the capture source.
7. **Offline.** In production preview, wait for **Offline ready**, set the browser network to Offline in DevTools, and reload. Verify that **Offline** appears, the feed renders, and the OTP trigger still works.

## Human review and next steps

- Wire reviewed local PaddleOCR detector and recognizer weights into `OnnxPaddleAdapter`. Transfer sampled frame bitmaps to the worker and validate normalization, geometry, memory and inference latency on target devices. The live pipeline currently uses manual zones. The MediaPipe stub identifies the analogous face-detector integration points.
- Review the Gemini natural-language rule compiler before implementation. The proposed output is a policy object validated against `customPolicySchema`. Decide how to handle network access and consent while keeping the existing presets available offline.
- Run the physical camera and native screen-picker walkthroughs on the target desktop and mobile browsers. Confirm release of the device indicator after switching sources.

Architecture decisions and milestone verification results are recorded in [the development log](docs/ai-workflow.md).
