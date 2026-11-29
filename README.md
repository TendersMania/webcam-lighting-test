# Webcam Lighting Test

A free, privacy-first web page that shows your live webcam, analyzes your lighting
in real time and tells you how to fix it with on-screen arrows and plain-language tips.

**Everything runs in the browser.** No video, images or audio are uploaded or stored.
The production build ships a Content-Security-Policy with `connect-src 'self'`, so the
page cannot send data to any other server. The face-detection model and WASM runtime
are served from this site (no third-party CDN).

## Features

- Landing page with a Start Test button (no sign-up)
- Camera permission flow with friendly messages for: blocked permission, no camera,
  camera in use, unsupported browser, and non-HTTPS pages. Camera picker when more than
  one camera is present.
- Analysis every 200 ms on a 160 px-wide hidden canvas:
  brightness, left/right balance, top/bottom balance, backlight (background vs face),
  glare (blown-out pixels), rough color temperature, 5-frame moving average.
- Face region from MediaPipe Face Detection (loaded lazily after the camera starts);
  falls back to the center of the frame if it can't load or no face is found.
- Overlay: animated arrow (move left/right/up/down, or turn toward the light), face oval,
  0-100 score meter, tips, and a green "call-ready" state.
- Device check: camera resolution and measured FPS, microphone level meter, speaker test tone.
- Framing and posture guidance from the detected face: distance (face size, "Move closer" /
  "Move back"), centering, eye line about a third down the frame, and head tilt. Plus a
  "Look professional on camera" setup checklist. Thresholds are rules of thumb in `src/framing.ts`.
  Note: the short-range face model may not find a face that is very far away (roughly beyond
  2 m); the page then says no face was found.
- Results summary, e.g. `Lighting: 82/100, Fix: add front light`.
- Mirrored preview; analysis uses the unmirrored frame, so left/right is from the user's view.
- Dark mode (system + toggle), keyboard accessible, ARIA labels/live region, reduced-motion support.

## Run locally

Requires Node.js 20.19+ (tested with Node 22).

```bash
npm install
npm run dev        # http://localhost:5173  (camera works on localhost)
```

## Test

```bash
npm test           # unit tests: analysis + guidance with synthetic frames
```

Browser test (headless Chromium with a fake camera; needs Playwright, Python 3 + Pillow, ffmpeg):

```bash
npm run build
npx vite preview --port 4173 &
npm run fixtures:portrait   # optional: downloads a portrait photo from MediaPipe's public test assets
npm run test:e2e
```

See [TEST_PLAN.md](TEST_PLAN.md) for what is covered automatically and the manual checks.

## Build

```bash
npm run build      # type-checks, then outputs static files to dist/
npm run preview    # serve dist/ locally
```

`npm run build` copies the MediaPipe WASM files from `node_modules` into
`public/mediapipe/wasm/` first (they are not committed). The largest file is
`vision_wasm_internal.wasm` at about 14.7 MB, under Cloudflare Pages' 25 MiB per-file limit.

## Deploy (all free tiers)

Build command `npm run build`, output directory `dist`.

- **Cloudflare Pages:** Create project > Connect to Git > Framework preset "Vite" (or set the
  build command/output above). `public/_headers` is applied automatically.
- **Netlify:** Import the repo. `netlify.toml` sets the build; `public/_headers` is applied.
- **Vercel:** Import the repo. `vercel.json` sets the build and headers.

The site must be served over HTTPS for camera access (all three do this by default).

## How the score works

Max 100 = exposure of the face (40) + left/right balance (20) + backlight (20) +
top/bottom balance (10) + glare (10). Each detected problem also caps the score
(e.g. a too-dark face caps it at 35) so one big issue can't hide behind good sub-scores.
80+ with nothing important to fix and the face inside the oval = "call-ready".
Thresholds are in `src/guidance.ts`; they are first-pass values and should be tuned
with real webcams.

## Project layout

```
src/analysis.ts   pixel analysis + moving average (pure, unit-tested)
src/guidance.ts   score, issues, tips and arrow selection (pure, unit-tested)
src/framing.ts    distance, centering, eye line, head tilt (pure, unit-tested)
src/camera.ts     getUserMedia + error classification
src/face.ts       lazy MediaPipe face detector
src/devices.ts    mic meter + test tone
src/main.ts       UI wiring and the 200 ms analysis loop
tests/            unit tests, synthetic frames, browser test
```

## Third-party

- [@mediapipe/tasks-vision](https://www.npmjs.com/package/@mediapipe/tasks-vision) (Apache-2.0)
- BlazeFace short-range model `public/mediapipe/blaze_face_short_range.tflite` (Apache-2.0, from Google MediaPipe)
