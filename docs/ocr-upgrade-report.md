# PP-OCRv6 Small production upgrade

PP-OCRv6 Small is now the default OCR model. The production PWA precaches 24 entries totaling **70,941.82 KiB (69.28 MiB)**, including the model license, one detector, one recognizer, the character dictionary and one canonical ONNX Runtime WASM binary. Both ONNX files fit under the 50 MiB per-file limit.

## Cold and warm production measurements

Each case starts in a fresh browser context against the production Vite preview with service workers disabled and face masking on. The cold worker time includes asset reads, model initialization and the first scan. The warm worker time covers a single click on **Rescan** using the same image and initialized OCR and BlazeFace sessions. The script checks worker identity and exact-category recall on both passes. Both times come from the worker.

| Browser | Fixture | Recall on each pass | Cold worker ms | Warm worker ms |
| --- | --- | ---: | ---: | ---: |
| Chrome | Built-in ID and payment screenshot | 6/6 | 6,305 | 2,226 |
| Chrome | Synthetic payment and ID card | 3/3 | 4,338 | 1,091 |
| Chrome | 1080p dark | 7/7 | 5,736 | 2,711 |
| Chrome | 1080p light | 7/7 | 6,017 | 2,672 |
| Chrome | 1440p dark | 7/7 | 6,267 | 2,922 |
| Chrome | 1440p light | 7/7 | 6,357 | 2,994 |
| Edge | Built-in ID and payment screenshot | 6/6 | 6,273 | 2,282 |
| Edge | Synthetic payment and ID card | 3/3 | 4,364 | 1,150 |
| Edge | 1080p dark | 7/7 | 6,126 | 2,964 |
| Edge | 1080p light | 7/7 | 5,251 | 2,044 |
| Edge | 1440p dark | 7/7 | 6,904 | 3,653 |
| Edge | 1440p light | 7/7 | 5,881 | 3,172 |

The full-screen production runs took 5,251–6,904 ms cold and 2,044–3,653 ms warm. The earlier comparison reused a browser context between fixtures, so its single-shot timings reflect a different startup condition.

## Offline verification

Headless Chrome and Edge passed both app themes at 1440 px and 390 px. After Workbox installed and networking was disabled, the production build ran real OCR and BlazeFace, sanitized pasted DOM text, and exported schema-valid audits free of fixture secrets. The checks observed zero console errors, horizontal overflow, failed requests or external requests.

The production worker classified all seven 1080p and 1440p editor secrets in both themes and both browsers. With model sessions already initialized, these offline editor scans took 2,562–3,553 ms of worker time with BlazeFace enabled.

## Phase 2B pre-promotion comparison

The Windows runs used Chrome 158.0.8127.108 and Edge 158.0.4370.45. Each cell reports category recall followed by the worker time in milliseconds for one shot. Worker time includes OCR and BlazeFace initialization and inference. The fixtures use synthetic data. The editor is rendered at 100% zoom with 13 px text at 1920 × 1080 and 14 px text at 2560 × 1440. Recall requires a mask in the expected category across the full measured text span. The baseline uses Phase 2A's single-pass OCR and the tiled legacy column uses the new scan path with the legacy weights.

| Browser | Fixture | Phase 2A | Tiled legacy | Tiled PP-OCRv6 Small |
| --- | --- | ---: | ---: | ---: |
| Chrome | Built-in ID and payment screenshot | 6/6, 2,098 ms | 6/6, 2,090 ms | 6/6, 3,403 ms |
| Chrome | Synthetic payment and ID card | 3/3, 2,260 ms | 3/3, 2,265 ms | 3/3, 2,327 ms |
| Chrome | 1080p dark | 2/7, 2,570 ms | 4/7, 3,431 ms | 7/7, 3,637 ms |
| Chrome | 1080p light | 3/7, 2,477 ms | 5/7, 3,301 ms | 7/7, 3,623 ms |
| Chrome | 1440p dark | 1/7, 2,497 ms | 2/7, 3,869 ms | 7/7, 3,852 ms |
| Chrome | 1440p light | 0/7, 2,403 ms | 6/7, 3,771 ms | 7/7, 4,149 ms |
| Edge | Built-in ID and payment screenshot | 6/6, 2,247 ms | 6/6, 2,208 ms | 6/6, 3,452 ms |
| Edge | Synthetic payment and ID card | 3/3, 2,495 ms | 3/3, 2,455 ms | 3/3, 2,430 ms |
| Edge | 1080p dark | 2/7, 2,731 ms | 4/7, 3,738 ms | 7/7, 3,600 ms |
| Edge | 1080p light | 3/7, 2,854 ms | 5/7, 3,533 ms | 7/7, 3,611 ms |
| Edge | 1440p dark | 1/7, 2,974 ms | 2/7, 4,138 ms | 7/7, 3,974 ms |
| Edge | 1440p light | 0/7, 2,642 ms | 6/7, 4,108 ms | 7/7, 4,137 ms |

Tiled legacy masked all seven editor spans at 1080p dark and six at 1080p light in both browsers. Some masks came from fallback classifications. PP-OCRv6 Small tagged every secret with the expected category. Neither public editor span was fully masked in any candidate run.

At the time, the tiled legacy build precached 49,288.90 KiB (48.13 MiB) and the staged PP-OCRv6 Small build precached 70,931.54 KiB (69.27 MiB).

## Model assets

The production build uses the Apache-2.0 PaddlePaddle ONNX exports. The detector is 9,880,512 bytes and the recognizer is 21,159,378 bytes. The Apache license text is included with the weights. [Detector export](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx) · [Recognizer export](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx) · [Apache 2.0 license](../public/models/paddle/LICENSE.txt)

The recognizer has a 48 px input height and emits 18,710 CTC classes. The dictionary uses the 18,708 ordered characters from the official recognition configuration plus its space class. CTC index zero is blank. Recognition preserves each crop's aspect ratio and original pixel polarity, pads to a width bucket, and batches compatible crops. Isolated browsers can use up to eight WASM threads. The non-isolated path uses one thread.

## Reproduce locally

```sh
npm ci
node scripts/benchmark-agent-ocr.mjs --verify-assets
npm run build
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

From a separate terminal, run the production browser benchmark and offline verification.

```sh
node scripts/benchmark-agent-ocr.mjs
node scripts/verify-privacy.mjs
```

Set `XCRYPT_BROWSER` to `chrome` or `msedge` to run one browser. Set `XCRYPT_ORIGIN` if the preview is on a different port. To verify how the shipped dictionary derives from the upstream data, pass the pinned recognizer's [inference.yml](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx/resolve/b8f84f0/inference.yml) after `--verify-assets`.
