# AirGap Shield development log

## M1 · Offline shell

Vite builds a static React application. Workbox precaches the shell, local fonts, icons and JavaScript, including worker chunks. The shell requests no capture permissions on startup. Separate core, adapter, worker, component and store directories establish the runtime boundaries.

Verification passed. TypeScript, 1 Vitest test, and production build with generated service worker.
