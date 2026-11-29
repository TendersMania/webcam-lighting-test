/**
 * MediaPipe face detection, loaded lazily (after the camera starts) from
 * files hosted on this site. If anything fails, callers fall back to the
 * center of the frame.
 */
import type { Rect } from './analysis';

export interface DetectedFace {
  /** Face box in video pixel coordinates (unmirrored). */
  rect: Rect;
  /** Both eye centers in video pixel coordinates, when the model returns them. */
  eyes?: [{ x: number; y: number }, { x: number; y: number }];
}

export interface FaceTracker {
  /** Largest face, or null. */
  detect(video: HTMLVideoElement, timestampMs: number): DetectedFace | null;
}

const LOAD_TIMEOUT_MS = 20000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Face detector load timed out')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function create(): Promise<FaceTracker> {
  const { FilesetResolver, FaceDetector } = await import('@mediapipe/tasks-vision');
  const base = import.meta.env.BASE_URL;
  const fileset = await FilesetResolver.forVisionTasks(`${base}mediapipe/wasm`);
  const detector = await FaceDetector.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${base}mediapipe/blaze_face_short_range.tflite`, delegate: 'CPU' },
    runningMode: 'VIDEO',
    minDetectionConfidence: 0.5,
  });
  let lastTs = -1;
  return {
    detect(video, timestampMs) {
      // MediaPipe requires strictly increasing timestamps.
      const ts = Math.max(timestampMs, lastTs + 1);
      lastTs = ts;
      const res = detector.detectForVideo(video, ts);
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      let best: DetectedFace | null = null;
      for (const d of res.detections) {
        const b = d.boundingBox;
        if (!b) continue;
        if (best && b.width * b.height <= best.rect.w * best.rect.h) continue;
        // BlazeFace keypoints: 0 = right eye, 1 = left eye (normalized 0-1).
        const k = d.keypoints;
        best = {
          rect: { x: b.originX, y: b.originY, w: b.width, h: b.height },
          eyes: k && k.length >= 2
            ? [{ x: k[0].x * vw, y: k[0].y * vh }, { x: k[1].x * vw, y: k[1].y * vh }]
            : undefined,
        };
      }
      return best;
    },
  };
}

let pending: Promise<FaceTracker> | null = null;

export function loadFaceTracker(): Promise<FaceTracker> {
  pending ??= withTimeout(create(), LOAD_TIMEOUT_MS).catch((e) => {
    pending = null; // allow a later retry
    throw e;
  });
  return pending;
}
