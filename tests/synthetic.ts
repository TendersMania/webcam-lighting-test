/**
 * Synthetic camera frames for testing. Frames are generated as the RAW,
 * UNMIRRORED camera image: the image's left side is the user's right side.
 */
import { centerRegion, type Rect } from '../src/analysis';

export const W = 160;
export const H = 120;

export type Scene = 'dark' | 'bright' | 'good' | 'userLeftLit' | 'userRightLit' | 'backlit' | 'overhead' | 'warm';

type Pixel = [number, number, number];

function make(fn: (x: number, y: number) => Pixel, w = W, h = H): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y);
      const i = (y * w + x) * 4;
      d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
    }
  }
  return d;
}

const gray = (v: number): Pixel => [v, v, v];

function inRect(x: number, y: number, r: Rect): boolean {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

export function sceneFrame(scene: Scene, w = W, h = H): Uint8ClampedArray {
  const face = centerRegion(w, h);
  switch (scene) {
    case 'dark':
      return make(() => gray(25), w, h);
    case 'bright':
      return make(() => gray(250), w, h);
    case 'good':
      return make((x, y) => (inRect(x, y, face) ? gray(150) : gray(125)), w, h);
    case 'userLeftLit':
      // User's left = RAW image right: brightness rises toward raw x = w.
      return make((x) => gray(40 + (180 * x) / w), w, h);
    case 'userRightLit':
      // User's right = RAW image left.
      return make((x) => gray(220 - (180 * x) / w), w, h);
    case 'backlit':
      return make((x, y) => (inRect(x, y, face) ? gray(70) : gray(235)), w, h);
    case 'overhead':
      return make((_x, y) => gray(230 - (200 * y) / h), w, h);
    case 'warm':
      return make(() => [190, 140, 95], w, h);
  }
}
