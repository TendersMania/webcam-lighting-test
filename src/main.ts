import '@fontsource-variable/bricolage-grotesque';
import '@fontsource/atkinson-hyperlegible-next/latin-400.css';
import '@fontsource/atkinson-hyperlegible-next/latin-700.css';
import './style.css';
import { analyzeFrame, MetricsSmoother, type FrameMetrics } from './analysis';
import { evaluate, type Guidance } from './guidance';
import { rollFromEyes, type FaceGeometry } from './framing';
import { CameraError, cameraErrorText, listCameras, openCamera, stopStream, type CameraErrorKind } from './camera';
import { loadFaceTracker, type DetectedFace, type FaceTracker } from './face';
import { MicMeter, playTestTone } from './devices';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const views = {
  landing: $('view-landing'),
  error: $('view-error'),
  test: $('view-test'),
  results: $('view-results'),
};
type View = keyof typeof views;

function show(view: View, focusId?: string) {
  for (const [k, el] of Object.entries(views)) el.hidden = k !== view;
  if (focusId) $(focusId).focus();
}

/* ---------------- Theme ---------------- */
const themeBtn = $('theme-toggle');
function currentTheme(): 'light' | 'dark' {
  const t = document.documentElement.dataset.theme;
  if (t === 'light' || t === 'dark') return t;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
function syncThemeBtn() {
  themeBtn.setAttribute('aria-pressed', String(currentTheme() === 'dark'));
}
themeBtn.addEventListener('click', () => {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch { /* storage unavailable */ }
  syncThemeBtn();
});
syncThemeBtn();

/* ---------------- Elements ---------------- */
const video = $<HTMLVideoElement>('video');
const stage = $('stage');
const loading = $('loading');
const oval = $('oval');
const arrowEl = $('arrow');
const arrowLabel = $('arrow-label');
const readyBadge = $('ready-badge');
const scoreValue = $('score-value');
const scoreMeter = $('score-meter');
const scoreFill = $('score-fill');
const headlineEl = $('headline');
const liveEl = $('live');
const tipsEl = $('tips');
const faceStatus = $('face-status');
const camSelectWrap = $('camera-select-wrap');
const camSelect = $<HTMLSelectElement>('camera-select');

/* ---------------- State ---------------- */
const ANALYSIS_MS = 200;
const ANALYSIS_WIDTH = 160;
const FACE_HOLD_MS = 1000;

let stream: MediaStream | null = null;
let timer = 0;
let tracker: FaceTracker | null = null;
let faceMode: 'loading' | 'active' | 'unavailable' = 'loading';
let lastFace: { face: DetectedFace; at: number } | null = null;
let lastGuidance: Guidance | null = null;
let lastMetrics: FrameMetrics | null = null;
let lastGeom: FaceGeometry | null = null;
let recentScores: number[] = [];
let lastErrorKind: CameraErrorKind | null = null;
const smoother = new MetricsSmoother<FrameMetrics>(5);
const geomSmoother = new MetricsSmoother<Required<FaceGeometry>>(5);
const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

/* ---------------- Camera flow ---------------- */
async function startTest(deviceId?: string) {
  show('test', 'test-title');
  loading.hidden = false;
  loading.textContent = 'Starting camera…';
  try {
    stopStream(stream);
    stream = await openCamera(deviceId);
  } catch (err) {
    stream = null;
    showCameraError(err instanceof CameraError ? err.kind : 'unknown');
    return;
  }
  const track = stream.getVideoTracks()[0];
  track.addEventListener('ended', () => {
    if (!views.test.hidden) showCameraError('not-found');
  });
  video.srcObject = stream;
  try {
    await video.play();
  } catch {
    /* autoplay is allowed for muted video; ignore */
  }
  loading.hidden = true;
  // Match the stage to the camera's real aspect ratio so the oval and arrows
  // line up with what the analysis sees (no cropping).
  if (video.videoWidth && video.videoHeight) stage.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
  smoother.reset();
  recentScores = [];
  await refreshCameraList(track.getSettings().deviceId);
  updateCameraInfo();
  startLoop();
  initFaceTracker();
}

function showCameraError(kind: CameraErrorKind) {
  stopLoop();
  stopStream(stream);
  stream = null;
  lastErrorKind = kind;
  const t = cameraErrorText[kind];
  $('error-title').textContent = t.title;
  $('error-body').textContent = t.body;
  const ul = $('error-steps');
  ul.replaceChildren(...t.steps.map((s) => Object.assign(document.createElement('li'), { textContent: s })));
  $('retry-btn').hidden = kind === 'insecure' || kind === 'unsupported';
  views.error.dataset.kind = kind;
  show('error', 'error-title');
}

async function refreshCameraList(activeId?: string) {
  const cams = await listCameras().catch(() => []);
  camSelectWrap.hidden = cams.length < 2;
  camSelect.replaceChildren(
    ...cams.map((c, i) => {
      const o = document.createElement('option');
      o.value = c.deviceId;
      o.textContent = c.label || `Camera ${i + 1}`;
      o.selected = c.deviceId === activeId;
      return o;
    }),
  );
}
camSelect.addEventListener('change', () => void startTest(camSelect.value));
navigator.mediaDevices?.addEventListener?.('devicechange', () => {
  if (stream) void refreshCameraList(stream.getVideoTracks()[0]?.getSettings().deviceId);
});

function initFaceTracker() {
  if (tracker) return;
  setFaceMode('loading');
  loadFaceTracker()
    .then((t) => {
      tracker = t;
      setFaceMode('active');
    })
    .catch((e) => {
      console.warn('Face detection unavailable, using center of frame.', e);
      setFaceMode('unavailable');
    });
}

function setFaceMode(m: typeof faceMode) {
  faceMode = m;
  faceStatus.textContent =
    m === 'loading' ? 'Face detection: loading…'
    : m === 'active' ? 'Face detection: on'
    : 'Face detection unavailable: using the center of the frame';
  faceStatus.dataset.mode = m;
}

/* ---------------- Analysis loop ---------------- */
function startLoop() {
  stopLoop();
  timer = window.setInterval(tick, ANALYSIS_MS);
}
function stopLoop() {
  clearInterval(timer);
  timer = 0;
}

function tick() {
  if (document.hidden || video.readyState < 2 || !video.videoWidth) return;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const w = ANALYSIS_WIDTH;
  const h = Math.max(1, Math.round((w * vh) / vw));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  // The video element is mirrored only with CSS; drawing it gives the raw,
  // unmirrored camera image, which is what the analysis expects.
  ctx.drawImage(video, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  const now = performance.now();
  if (tracker) {
    try {
      const r = tracker.detect(video, now);
      if (r) lastFace = { face: r, at: now };
    } catch (e) {
      console.warn('Face detection failed, using center of frame.', e);
      tracker = null;
      setFaceMode('unavailable');
    }
  }
  const detected = lastFace && now - lastFace.at < FACE_HOLD_MS ? lastFace.face : null;
  const face = detected?.rect ?? null;
  const scale = w / vw;
  const faceInCanvas = face ? { x: face.x * scale, y: face.y * scale, w: face.w * scale, h: face.h * scale } : null;
  // Geometry in the MIRRORED preview (what the user sees), smoothed like the
  // lighting values so framing advice doesn't flicker.
  let geom: FaceGeometry | null = null;
  if (detected && face) {
    const eyes = detected.eyes;
    const cy = (face.y + face.h / 2) / vh;
    geom = geomSmoother.push({
      cx: 1 - (face.x + face.w / 2) / vw,
      cy,
      w: face.w / vw,
      h: face.h / vh,
      eyeY: eyes ? (eyes[0].y + eyes[1].y) / 2 / vh : cy - 0.08,
      roll: eyes ? rollFromEyes(eyes[0], eyes[1]) : 0,
    });
  } else {
    geomSmoother.reset();
  }

  const m = smoother.push(analyzeFrame(data, w, h, faceInCanvas));
  lastGeom = geom;
  const g = evaluate(m, geom);
  render(g, m, face !== null);
}

/* ---------------- Rendering ---------------- */
let announced = '';
let pendingAnnounce = '';
let pendingSince = 0;

function render(g: Guidance, m: FrameMetrics, hasFace: boolean) {
  lastGuidance = g;
  lastMetrics = m;
  recentScores.push(g.score);
  if (recentScores.length > 10) recentScores.shift();

  stage.dataset.status = g.status;
  scoreValue.textContent = String(g.score);
  // The meter shows the lighting score alone; the frame color shows overall readiness.
  scoreMeter.dataset.status = g.score >= 80 ? 'great' : g.score >= 55 ? 'ok' : 'poor';
  scoreMeter.setAttribute('aria-valuenow', String(g.score));
  scoreMeter.setAttribute('aria-valuetext', `${g.score} out of 100, ${g.status === 'great' ? 'good' : g.status === 'ok' ? 'fair' : 'poor'}`);
  scoreFill.style.width = `${g.score}%`;
  headlineEl.textContent = g.headline;
  readyBadge.hidden = g.status !== 'great';

  oval.dataset.state = hasFace ? (g.framing.ok ? 'on' : 'off') : 'none';

  if (g.arrow) {
    arrowEl.hidden = false;
    arrowEl.dataset.dir = g.arrow.dir;
    arrowLabel.textContent = g.arrow.label;
  } else {
    arrowEl.hidden = true;
  }

  const tips = [...g.issues, ...g.framing.issues]
    .sort((a, b) => b.severity - a.severity)
    .map((i) => i.tip)
    .filter((t) => t !== g.headline) // already shown as the headline
    .slice(0, 3);
  if (tips.length === 0) tips.push(g.status === 'great' ? 'Nothing to fix. Keep this setup for your call.' : 'Nothing else to fix after that.');
  if (!hasFace && faceMode !== 'loading') tips.push('No face found yet. Sit facing the camera, about an arm\'s length away, with your face in the oval.');
  const key = tips.join('|');
  if (tipsEl.dataset.key !== key) {
    tipsEl.dataset.key = key;
    tipsEl.replaceChildren(...tips.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  }

  $('fact-brightness').textContent = m.face < 60 ? 'Too dark' : m.face < 90 ? 'A bit dark' : m.face > 205 ? 'Too bright' : 'Good';
  const side = g.issues.find((i) => i.id === 'light-from-left' || i.id === 'light-from-right');
  const vert = g.issues.find((i) => i.id === 'overhead' || i.id === 'under-lit');
  $('fact-balance').textContent = side
    ? side.id === 'light-from-left' ? 'Stronger from your left' : 'Stronger from your right'
    : vert ? (vert.id === 'overhead' ? 'Mostly from above' : 'Mostly from below') : 'Even';
  $('fact-background').textContent = g.issues.some((i) => i.id === 'backlit') ? 'Brighter than you (backlit)' : 'Fine';
  $('fact-color').textContent = g.colorTemp === 'warm' ? 'Warm (yellow)' : g.colorTemp === 'cool' ? 'Cool (blue)' : 'Neutral';

  const f = g.framing;
  const na = hasFace ? '--' : 'No face found';
  $('fact-distance').textContent = f.distance === 'too-close' ? 'Too close' : f.distance === 'too-far' ? 'Too far' : f.distance === 'good' ? 'Good' : na;
  $('fact-eyeline').textContent = f.eyeLine === 'too-high' ? 'Too high' : f.eyeLine === 'too-low' ? 'Too low' : f.eyeLine === 'good' ? 'Good' : na;
  $('fact-position').textContent = !hasFace ? na
    : f.issues.some((i) => i.id === 'off-left' || i.id === 'off-right') ? 'Off to the side' : 'Centered';
  $('fact-level').textContent = f.level === null ? na : f.level ? 'Level' : 'Tilted';

  // Screen-reader announcement only after the headline is stable for ~1.5s.
  const now = performance.now();
  const msg = `Score ${g.score}. ${g.headline}${g.arrow ? ` ${g.arrow.label}.` : ''}`;
  const core = g.headline + (g.arrow?.label ?? '');
  if (core !== pendingAnnounce) {
    pendingAnnounce = core;
    pendingSince = now;
  } else if (core !== announced && now - pendingSince > 1500) {
    announced = core;
    liveEl.textContent = msg;
  }
}

/* ---------------- Device check ---------------- */
let fpsCount = 0;
let fpsTimer = 0;
function updateCameraInfo() {
  const track = stream?.getVideoTracks()[0];
  if (!track) return;
  const s = track.getSettings();
  $('cam-res').textContent = s.width && s.height ? `${s.width}×${s.height}` : `${video.videoWidth}×${video.videoHeight}`;
  $('cam-fps').textContent = s.frameRate ? `${Math.round(s.frameRate)} fps` : '-- fps';
  $('cam-name').textContent = track.label;

  // Measure delivered FPS where the browser supports it.
  clearInterval(fpsTimer);
  const v = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
  if (typeof v.requestVideoFrameCallback === 'function') {
    fpsCount = 0;
    const onFrame = () => {
      fpsCount++;
      if (stream) v.requestVideoFrameCallback!(onFrame);
    };
    v.requestVideoFrameCallback(onFrame);
    fpsTimer = window.setInterval(() => {
      if (fpsCount > 0) $('cam-fps').textContent = `${fpsCount} fps (measured)`;
      fpsCount = 0;
    }, 1000);
  }
}

const mic = new MicMeter();
const micBtn = $('mic-btn');
const micMeter = $('mic-meter');
const micFill = $('mic-fill');
micBtn.addEventListener('click', async () => {
  if (mic.running) {
    mic.stop();
    micBtn.textContent = 'Test microphone';
    micFill.style.width = '0%';
    micMeter.setAttribute('aria-valuenow', '0');
    $('mic-status').textContent = 'Microphone stopped.';
    return;
  }
  $('mic-status').textContent = 'Asking for microphone access…';
  try {
    let lastAria = 0;
    await mic.start((level) => {
      micFill.style.width = `${level}%`;
      const now = performance.now();
      if (now - lastAria > 500) {
        micMeter.setAttribute('aria-valuenow', String(Math.round(level)));
        lastAria = now;
      }
    });
    micBtn.textContent = 'Stop microphone';
    $('mic-status').textContent = 'Speak normally. The bar should move.';
  } catch (e) {
    const kind = classifyMicError(e);
    $('mic-status').textContent = kind;
  }
});
function classifyMicError(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Microphone access was blocked. Allow it in the address bar and try again.';
  if (name === 'NotFoundError') return 'No microphone found.';
  if (name === 'NotReadableError') return 'The microphone is being used by another app.';
  return 'The microphone could not start in this browser.';
}

const toneBtn = $<HTMLButtonElement>('tone-btn');
toneBtn.addEventListener('click', async () => {
  toneBtn.disabled = true;
  $('tone-status').textContent = 'Playing…';
  try {
    await playTestTone();
    $('tone-status').textContent = "Heard three beeps? Your speakers work. If not, check the volume and output device.";
  } catch {
    $('tone-status').textContent = 'Audio playback is not supported in this browser.';
  } finally {
    toneBtn.disabled = false;
  }
});

/* ---------------- Results ---------------- */
let summaryText = '';
function finish() {
  const g = lastGuidance;
  const camRes = $('cam-res').textContent ?? '--';
  const camFps = $('cam-fps').textContent ?? '--';
  stopLoop();
  clearInterval(fpsTimer);
  mic.stop();
  micBtn.textContent = 'Test microphone';
  stopStream(stream);
  stream = null;
  video.srcObject = null;

  const list = $('results-list');
  if (!g) {
    $('results-line').textContent = 'No lighting data yet. Start the test and wait a few seconds.';
    list.replaceChildren();
    summaryText = '';
  } else {
    const score = Math.round(recentScores.reduce((a, b) => a + b, 0) / Math.max(1, recentScores.length));
    const top = g.issues.find((i) => i.severity >= 40) ?? g.framing.issues[0];
    const fix = top ? top.fix : 'none needed';
    summaryText = `Lighting: ${score}/100, Fix: ${fix}`;
    $('results-line').textContent = summaryText;
    const rows: [string, string][] = [
      ['Verdict', score >= 80 && !top ? "Call-ready" : score >= 55 ? 'Okay, could be better' : 'Needs work'],
      ['Main tip', top ? top.tip : 'Your lighting and framing look good.'],
      ['Framing', faceMode !== 'active' ? 'Not checked (face detection unavailable)'
        : g.framing.distance === null ? 'Not checked (no face found)'
        : g.framing.ok ? 'Good distance and position' : g.framing.issues.map((i) => i.fix).join(', ')],
      ['Color', g.colorTemp],
      ['Camera', `${camRes} at ${camFps}`],
      ['Face detection', faceMode === 'active' ? 'Used' : 'Not available (center of frame used)'],
    ];
    list.replaceChildren(
      ...rows.map(([k, v]) => {
        const d = document.createElement('div');
        d.append(Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: v }));
        return d;
      }),
    );
  }
  $('copy-status').textContent = '';
  show('results', 'results-title');
}

$('finish-btn').addEventListener('click', finish);
$('again-btn').addEventListener('click', () => void startTest(camSelect.value || undefined));
$('copy-btn').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(summaryText);
    $('copy-status').textContent = 'Copied.';
  } catch {
    $('copy-status').textContent = 'Copy is not available. Select the text above instead.';
  }
});

/* ---------------- Entry ---------------- */
$('start-btn').addEventListener('click', () => void startTest());
$('retry-btn').addEventListener('click', () => void startTest());
$('back-btn').addEventListener('click', () => show('landing', 'start-btn'));

// Release the camera when the page is closed or hidden for a long time.
addEventListener('pagehide', () => {
  stopStream(stream);
  mic.stop();
});

// Exposed for automated tests only (read-only snapshot, no media data).
(window as unknown as { __wlt: unknown }).__wlt = {
  get state() {
    return { faceMode, lastErrorKind, guidance: lastGuidance, metrics: lastMetrics, geom: lastGeom };
  },
};
