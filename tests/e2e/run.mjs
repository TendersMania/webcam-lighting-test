// Browser test: runs the BUILT site in headless Chromium with a fake camera
// fed from .y4m clips. Usage:
//   npm run build && npx vite preview --port 4173 &
//   node tests/e2e/run.mjs test-results/fixtures
import { createRequire } from 'node:module';
// Uses an installed Playwright (local devDependency or global install).
const { chromium } = createRequire(import.meta.url)('playwright');
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const FIX = process.argv[2] ?? 'test-results/fixtures';
const URL = process.env.URL ?? 'http://localhost:4173/';
const SHOTS = process.env.SHOTS ?? 'test-results/shots';
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };

async function withCamera(clip, fn, extraArgs = []) {
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      ...(clip ? [`--use-file-for-fake-video-capture=${clip}`] : []), ...extraArgs],
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const requests = [];
  const errors = [];
  page.on('request', (r) => requests.push(r.url()));
  // MediaPipe logs this informational line through console.error; it is not an error.
  const benign = /Created TensorFlow Lite XNNPACK delegate for CPU/;
  page.on('console', (m) => { if (m.type() === 'error' && !benign.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  try { return await fn(page, { requests, errors }); } finally { await browser.close(); }
}

async function runScene(name, expect) {
  const clip = join(FIX, name + '.y4m');
  if (!existsSync(clip)) { console.log(`SKIP  ${name} (no fixture)`); return; }
  await withCamera(clip, async (page, { requests, errors }) => {
    await page.goto(URL);
    await page.click('#start-btn');
    await page.waitForFunction(() => window.__wlt.state.guidance !== null, null, { timeout: 15000 });
    // Wait for face detection to settle (loaded or failed) and smoothing to fill.
    await page.waitForFunction(() => window.__wlt.state.faceMode !== 'loading', null, { timeout: 30000 });
    await page.waitForTimeout(2500);
    const r = await page.evaluate(() => {
      const a = document.getElementById('arrow');
      return {
        state: window.__wlt.state,
        arrowVisible: !a.hidden,
        arrowDir: a.dataset.dir,
        arrowLabel: document.getElementById('arrow-label').textContent,
        headline: document.getElementById('headline').textContent,
        score: document.getElementById('score-value').textContent,
        ready: !document.getElementById('ready-badge').hidden,
        oval: document.getElementById('oval').dataset.state,
        tips: [...document.querySelectorAll('#tips li')].map((l) => l.textContent),
        distance: document.getElementById('fact-distance').textContent,
      };
    });
    await page.screenshot({ path: join(SHOTS, `${name}.png`) });
    const mm = r.state.metrics;
    console.log(`\n[${name}] metrics face=${mm.face.toFixed(0)} L=${mm.userLeft.toFixed(0)} R=${mm.userRight.toFixed(0)} top=${mm.top.toFixed(0)} bottom=${mm.bottom.toFixed(0)} bg=${mm.background.toFixed(0)}`);
    const gm = r.state.geom;
    if (gm) console.log(`[${name}] geom cx=${gm.cx.toFixed(2)} cy=${gm.cy.toFixed(2)} h=${gm.h.toFixed(2)} eyeY=${gm.eyeY.toFixed(2)} roll=${gm.roll.toFixed(1)}`);
    console.log(`[${name}] score=${r.score} faceMode=${r.state.faceMode} oval=${r.oval} arrow=${r.arrowVisible ? r.arrowDir + ' "' + r.arrowLabel + '"' : 'none'}\n  headline: ${r.headline}`);
    expect(r);
    const foreign = requests.filter((u) => !u.startsWith(URL) && !u.startsWith('data:') && !u.startsWith('blob:'));
    check(foreign.length === 0, `${name}: no requests to other origins ${foreign.length ? JSON.stringify(foreign) : ''}`);
    check(errors.length === 0, `${name}: no console errors ${errors.length ? JSON.stringify(errors) : ''}`);
  });
}

const { mkdirSync } = await import('node:fs');
mkdirSync(SHOTS, { recursive: true });

// --- Synthetic scenes ---
await runScene('dark', (r) => {
  check(/too dark/i.test(r.headline), 'dark: "too dark" headline');
  check(!r.arrowVisible, 'dark: no arrow');
  check(Number(r.score) < 55, 'dark: poor score');
});
await runScene('bright', (r) => {
  check(/too much light/i.test(r.headline), 'bright: "too much light" headline');
  check(!r.ready, 'bright: not call-ready');
});
await runScene('good', (r) => {
  check(r.ready && /call-ready/.test(r.headline), 'good: call-ready badge + headline');
  check(Number(r.score) >= 80, 'good: score >= 80');
});
await runScene('userLeftLit', (r) => {
  check(r.arrowVisible && r.arrowDir === 'left', "user's-left-lit: LEFT arrow shown");
  check([r.headline, ...r.tips].some((t) => t.startsWith('Light is coming from your left')), "user's-left-lit: 'from your left' tip");
});
await runScene('userRightLit', (r) => {
  check(r.arrowVisible && r.arrowDir === 'right', "user's-right-lit: RIGHT arrow shown");
  check([r.headline, ...r.tips].some((t) => t.startsWith('Light is coming from your right: turn slightly toward it')), "user's-right-lit: 'from your right' tip");
});
await runScene('backlit', (r) => {
  check(/Window or bright light behind you: face the window/.test(r.headline), 'backlit: window-behind-you headline');
});

// --- Real face photo (MediaPipe) ---
await runScene('face-centered', (r) => {
  check(r.state.faceMode === 'active', 'face: MediaPipe face detector loaded (under production CSP)');
  check(r.oval === 'on', 'face-centered: face detected and well framed');
  check(r.distance === 'Good' && r.ready, 'face-centered: distance Good and call-ready');
});
await runScene('face-off-center', (r) => {
  check(r.oval === 'off', 'face-off-center: face detected, outside the oval');
  check(r.arrowVisible && r.arrowDir === 'left' && r.arrowLabel === 'Move left', 'face-off-center: "Move left" arrow (face is on raw-left = mirrored right)');
  check(!r.ready && /off to the side/.test(r.headline), 'face-off-center: not call-ready, centering headline');
});
await runScene('face-too-close', (r) => {
  check(r.arrowVisible && r.arrowDir === 'back' && r.arrowLabel === 'Move back', 'face-too-close: "Move back" cue');
  check(r.distance === 'Too close' && !r.ready, 'face-too-close: framing shows Too close, not call-ready');
});
await runScene('face-too-far', (r) => {
  check(r.arrowVisible && r.arrowDir === 'closer' && r.arrowLabel === 'Move closer', 'face-too-far: "Move closer" cue');
  check(r.distance === 'Too far', 'face-too-far: framing shows Too far');
});
await runScene('face-left-lit', (r) => {
  check(r.arrowVisible && r.arrowDir === 'left', 'face-left-lit: LEFT arrow (light from user\'s left)');
});

// --- Error flows (getUserMedia stubbed to fail with each DOMException) ---
for (const [errName, kind, title] of [
  ['NotAllowedError', 'denied', 'Camera access was blocked'],
  ['NotFoundError', 'not-found', 'No camera found'],
  ['NotReadableError', 'in-use', 'Your camera is being used by another app'],
]) {
  await withCamera(null, async (page) => {
    await page.addInitScript((n) => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('stub', n));
    }, errName);
    await page.goto(URL);
    await page.click('#start-btn');
    await page.waitForSelector('#view-error:not([hidden])', { timeout: 5000 });
    const t = await page.textContent('#error-title');
    const focused = await page.evaluate(() => document.activeElement?.id);
    check(t === title && focused === 'error-title', `error ${errName}: shows "${title}" and moves focus`);
    if (kind === 'denied') await page.screenshot({ path: join(SHOTS, 'error-denied.png') });
  });
}
await withCamera(null, async (page) => {
  await page.addInitScript(() => { Object.defineProperty(navigator, 'mediaDevices', { value: undefined }); });
  await page.goto(URL);
  await page.click('#start-btn');
  await page.waitForSelector('#view-error:not([hidden])', { timeout: 5000 });
  check((await page.textContent('#error-title')) === 'Your browser does not support camera access', 'unsupported browser message');
});

// --- Camera selector with 2 cameras, results summary, landing/mobile/dark screenshots ---
await withCamera(join(FIX, 'good.y4m'), async (page) => {
  await page.addInitScript(() => {
    const orig = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
    navigator.mediaDevices.enumerateDevices = async () => {
      const list = await orig();
      const cam = list.find((d) => d.kind === 'videoinput');
      return cam ? [...list, { deviceId: 'second-cam', kind: 'videoinput', label: 'Second camera', groupId: 'x', toJSON() {} }] : list;
    };
  });
  await page.goto(URL);
  await page.screenshot({ path: join(SHOTS, 'landing.png') });
  await page.click('#start-btn');
  await page.waitForFunction(() => window.__wlt.state.guidance !== null);
  check(await page.isVisible('#camera-select'), 'camera selector visible with 2 cameras');
  check((await page.locator('#camera-select option').count()) === 2, 'camera selector lists 2 cameras');
  await page.waitForTimeout(2000);
  const res = await page.textContent('#cam-res');
  check(/\d+×\d+/.test(res), `device panel shows resolution (${res})`);
  await page.click('#finish-btn');
  const line = await page.textContent('#results-line');
  check(/^Lighting: \d+\/100, Fix: /.test(line), `results summary: "${line}"`);
  await page.screenshot({ path: join(SHOTS, 'results.png') });
});

await withCamera(join(FIX, 'userRightLit.y4m'), async (page) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto(URL);
  await page.screenshot({ path: join(SHOTS, 'landing-mobile-dark.png') });
  await page.click('#start-btn');
  await page.waitForFunction(() => window.__wlt.state.guidance !== null);
  await page.waitForTimeout(2500);
  const anim = await page.evaluate(() => getComputedStyle(document.getElementById('arrow')).animationName);
  check(anim === 'none', `reduced motion disables arrow animation (animation-name: ${anim})`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  check(!overflow, 'mobile: no horizontal scroll');
  await page.screenshot({ path: join(SHOTS, 'test-mobile-dark.png'), fullPage: true });
});

console.log(`\n${failures === 0 ? 'ALL PASSED' : failures + ' FAILED'}`);
process.exit(failures ? 1 : 0);
