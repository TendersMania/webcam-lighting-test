/**
 * Pure, DOM-free lighting analysis. Everything here works on raw RGBA pixel
 * data so it can be unit-tested with synthetic frames.
 *
 * IMPORTANT: the pixel data is the UNMIRRORED camera image (what the camera
 * sees). The camera faces the user, so the image's LEFT half shows the user's
 * RIGHT side. All "user*" fields below are already converted to the user's
 * own perspective.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FrameMetrics {
  /** Mean luma (0-255) of the whole frame. */
  overall: number;
  /** Mean luma of the subject region (detected face, or center fallback). */
  face: number;
  /** Mean luma of the half of the face on the user's own left / right. */
  userLeft: number;
  userRight: number;
  /** Mean luma of the top / bottom half of the face region. */
  top: number;
  bottom: number;
  /** Mean luma of everything outside the (expanded) face region. */
  background: number;
  /** Fraction (0-1) of face pixels that are blown out (luma >= 245). */
  clipped: number;
  /** Mean R, G, B of the whole frame. */
  r: number;
  g: number;
  b: number;
}

/** Rec. 601 luma, the standard weighting for video. */
export function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** Region used when face detection is unavailable or finds no face. */
export function centerRegion(width: number, height: number): Rect {
  return {
    x: Math.round(width * 0.3),
    y: Math.round(height * 0.15),
    w: Math.round(width * 0.4),
    h: Math.round(height * 0.55),
  };
}

export function clampRect(r: Rect, width: number, height: number): Rect {
  const x = Math.max(0, Math.min(width - 1, Math.round(r.x)));
  const y = Math.max(0, Math.min(height - 1, Math.round(r.y)));
  const w = Math.max(1, Math.min(width - x, Math.round(r.w)));
  const h = Math.max(1, Math.min(height - y, Math.round(r.h)));
  return { x, y, w, h };
}

/** Face box grown so hair/ears/neck don't count as background. */
export function expandRect(r: Rect, factor: number): Rect {
  const dw = (r.w * (factor - 1)) / 2;
  const dh = (r.h * (factor - 1)) / 2;
  return { x: r.x - dw, y: r.y - dh, w: r.w + 2 * dw, h: r.h + 2 * dh };
}

export function analyzeFrame(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  faceRect: Rect | null,
): FrameMetrics {
  const face = clampRect(faceRect ?? centerRegion(width, height), width, height);
  const exp = clampRect(expandRect(face, 1.5), width, height);
  // Everything below the face is usually the user's body, not background.
  const expBottom = height;

  const midX = face.x + face.w / 2;
  const midY = face.y + face.h / 2;

  let sumAll = 0, sumR = 0, sumG = 0, sumB = 0;
  let sumFace = 0, nFace = 0, clipped = 0;
  let sumRawLeft = 0, nRawLeft = 0, sumRawRight = 0, nRawRight = 0;
  let sumTop = 0, nTop = 0, sumBottom = 0, nBottom = 0;
  let sumBg = 0, nBg = 0;

  for (let y = 0; y < height; y++) {
    const inFaceY = y >= face.y && y < face.y + face.h;
    const inExpY = y >= exp.y && y < expBottom;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const l = luma(r, g, b);
      sumAll += l; sumR += r; sumG += g; sumB += b;

      if (inFaceY && x >= face.x && x < face.x + face.w) {
        sumFace += l; nFace++;
        if (l >= 245) clipped++;
        if (x < midX) { sumRawLeft += l; nRawLeft++; } else { sumRawRight += l; nRawRight++; }
        if (y < midY) { sumTop += l; nTop++; } else { sumBottom += l; nBottom++; }
      }
      if (!(inExpY && x >= exp.x && x < exp.x + exp.w)) {
        sumBg += l; nBg++;
      }
    }
  }

  const n = width * height;
  const avg = (s: number, c: number, fallback: number) => (c > 0 ? s / c : fallback);
  const faceMean = avg(sumFace, nFace, 0);
  return {
    overall: sumAll / n,
    face: faceMean,
    // Image left = user's right (camera faces the user).
    userRight: avg(sumRawLeft, nRawLeft, faceMean),
    userLeft: avg(sumRawRight, nRawRight, faceMean),
    top: avg(sumTop, nTop, faceMean),
    bottom: avg(sumBottom, nBottom, faceMean),
    background: avg(sumBg, nBg, faceMean),
    clipped: avg(clipped, nFace, 0),
    r: sumR / n,
    g: sumG / n,
    b: sumB / n,
  };
}

/**
 * Simple moving average over the last `size` frames, per numeric field.
 * At ~200ms per frame, size 5 smooths over about one second.
 */
export class MetricsSmoother<T extends object> {
  private buf: T[] = [];
  constructor(private readonly size = 5) {}

  push(m: T): T {
    this.buf.push(m);
    if (this.buf.length > this.size) this.buf.shift();
    const out = {} as Record<string, number>;
    for (const key of Object.keys(m)) {
      let s = 0;
      for (const f of this.buf) s += (f as Record<string, number>)[key];
      out[key] = s / this.buf.length;
    }
    return out as T;
  }

  reset(): void {
    this.buf = [];
  }
}
