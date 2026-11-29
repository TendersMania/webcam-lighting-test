/**
 * Turns smoothed lighting metrics into a score, plain-language tips and a
 * single on-screen arrow. Pure and DOM-free so it can be unit-tested.
 *
 * Arrow directions are in SCREEN space of the MIRRORED preview, which is the
 * same as the user's own left/right (like looking in a mirror).
 */
import type { FrameMetrics } from './analysis';
import { evaluateFraming, type FaceGeometry, type Framing, type FramingDirection } from './framing';

export type Direction = FramingDirection;
export type ColorTemp = 'warm' | 'neutral' | 'cool';
export type Status = 'great' | 'ok' | 'poor';

export type IssueId =
  | 'too-dark'
  | 'bit-dark'
  | 'too-bright'
  | 'glare'
  | 'light-from-right'
  | 'light-from-left'
  | 'overhead'
  | 'under-lit'
  | 'backlit'
  | 'warm'
  | 'cool';

export interface Issue {
  id: IssueId;
  /** Higher = more important. */
  severity: number;
  /** The overall score can't exceed this while the issue is present. */
  cap: number;
  tip: string;
  /** Short "Fix:" label for the results summary. */
  fix: string;
}

export interface Arrow {
  dir: Direction;
  label: string;
}

/** @deprecated use FaceGeometry */
export type FacePosition = FaceGeometry;

export interface Guidance {
  score: number;
  status: Status;
  colorTemp: ColorTemp;
  /** Lighting issues (these affect the score). */
  issues: Issue[];
  /** Framing and posture (does not affect the lighting score). */
  framing: Framing;
  arrow: Arrow | null;
  headline: string;
}

export const GREAT_SCORE = 80;
export const OK_SCORE = 55;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** 1 inside [lo, hi], falling linearly to 0 at [zeroLo, zeroHi]. */
function plateau(v: number, zeroLo: number, lo: number, hi: number, zeroHi: number): number {
  if (v < lo) return clamp01((v - zeroLo) / (lo - zeroLo));
  if (v > hi) return clamp01((zeroHi - v) / (zeroHi - hi));
  return 1;
}

/** Relative difference a vs b, -2..2 (0 = equal). */
function relDiff(a: number, b: number): number {
  const mean = (a + b) / 2;
  return mean < 1 ? 0 : (a - b) / mean;
}

export function colorTemperature(m: Pick<FrameMetrics, 'r' | 'b'>): ColorTemp {
  const ratio = m.r / Math.max(1, m.b);
  if (ratio > 1.35) return 'warm';
  if (ratio < 0.85) return 'cool';
  return 'neutral';
}

/**
 * Score breakdown (max 100):
 *  - Exposure of the face: 40
 *  - Left/right balance:   20
 *  - Backlight (face vs background): 20
 *  - Top/bottom balance:   10
 *  - Glare (blown-out pixels): 10
 * Color temperature is reported as a tip only; it does not change the score.
 * evaluate() then caps the result per detected issue (see Issue.cap), so a
 * single big problem (e.g. a dark face) can't be hidden by good sub-scores.
 */
export function scoreLighting(m: FrameMetrics): number {
  const exposure = 40 * plateau(m.face, 30, 100, 185, 245);
  const side = 20 * (1 - clamp01((Math.abs(relDiff(m.userLeft, m.userRight)) - 0.1) / 0.4));
  const vert = 10 * (1 - clamp01((Math.abs(relDiff(m.top, m.bottom)) - 0.15) / 0.5));
  const k = m.background / Math.max(1, m.face);
  const back = 20 * (1 - clamp01((k - 1.15) / (2.2 - 1.15)));
  const glare = 10 * (1 - clamp01(m.clipped / 0.25));
  return Math.round(exposure + side + vert + back + glare);
}

export function findIssues(m: FrameMetrics): Issue[] {
  const issues: Issue[] = [];

  if (m.face < 60) {
    issues.push({ id: 'too-dark', cap: 35, severity: 90, fix: 'add front light',
      tip: 'Your face is too dark. Add a light in front of you, such as a lamp behind your screen, or face a window.' });
  } else if (m.face < 90) {
    issues.push({ id: 'bit-dark', cap: 75, severity: 40, fix: 'add a little front light',
      tip: 'A little more light in front of you would help.' });
  }

  if (m.face > 205) {
    issues.push({ id: 'too-bright', cap: 40, severity: 70, fix: 'reduce light',
      tip: 'Too much light on your face. Move the light farther away or soften it with a shade or diffuser.' });
  } else if (m.clipped > 0.12) {
    issues.push({ id: 'glare', cap: 65, severity: 55, fix: 'reduce glare',
      tip: 'Glare detected: parts of your face are washed out. Soften the light or angle it away slightly.' });
  }

  const backRatio = m.background / Math.max(1, m.face);
  if (backRatio > 1.35 && m.background > 130) {
    issues.push({ id: 'backlit', cap: 45, severity: 85, fix: 'face the window / remove light behind you',
      tip: 'Window or bright light behind you: face the window instead, or close the blinds behind you.' });
  }

  const side = relDiff(m.userRight, m.userLeft);
  if (side > 0.25) {
    issues.push({ id: 'light-from-right', cap: 70, severity: 60, fix: 'turn toward the light on your right',
      tip: 'Light is coming from your right: turn slightly toward it, or add a light on your left.' });
  } else if (side < -0.25) {
    issues.push({ id: 'light-from-left', cap: 70, severity: 60, fix: 'turn toward the light on your left',
      tip: 'Light is coming from your left: turn slightly toward it, or add a light on your right.' });
  }

  const vert = relDiff(m.top, m.bottom);
  if (vert > 0.35) {
    issues.push({ id: 'overhead', cap: 75, severity: 45, fix: 'add light at eye level',
      tip: 'Light is mostly from above, which casts shadows under your eyes. Add a light in front of you at eye level.' });
  } else if (vert < -0.25) {
    issues.push({ id: 'under-lit', cap: 75, severity: 45, fix: 'raise the light to eye level',
      tip: 'Light is coming from below (often a laptop screen). Raise the light to eye level or add a front light.' });
  }

  const temp = colorTemperature(m);
  if (temp === 'warm') {
    issues.push({ id: 'warm', cap: 100, severity: 10, fix: 'use a daylight bulb',
      tip: 'Your light looks warm (yellow). A daylight bulb (about 5000-6500K) looks more natural on camera.' });
  } else if (temp === 'cool') {
    issues.push({ id: 'cool', cap: 100, severity: 10, fix: 'add warmer light',
      tip: 'Your light looks cool (blue). Adding a warmer lamp can make skin tones look more natural.' });
  }

  return issues.sort((a, b) => b.severity - a.severity);
}

/** Arrow to help the user frame themselves (mirrored screen coordinates). */
export function positionArrow(face: FaceGeometry | null): Arrow | null {
  return evaluateFraming(face).arrow;
}

export function evaluate(m: FrameMetrics, face: FaceGeometry | null): Guidance {
  const issues = findIssues(m);
  const score = Math.min(scoreLighting(m), ...issues.map((i) => i.cap));
  const serious = issues.filter((i) => i.severity >= 40);
  const framing = evaluateFraming(face);
  const framingProblem = face !== null && !framing.ok;
  // "Great" also requires that nothing important is left to fix and that the
  // face (when detected) is well framed.
  const status: Status =
    score >= GREAT_SCORE && serious.length === 0 && !framingProblem ? 'great' : score >= OK_SCORE ? 'ok' : 'poor';

  // Framing comes first (the analysis is only meaningful when the face is
  // well placed), then side lighting, which is the one an arrow can fix.
  let arrow: Arrow | null = framing.arrow;
  if (!arrow) {
    if (issues.some((i) => i.id === 'light-from-right')) arrow = { dir: 'right', label: 'Turn toward the light' };
    else if (issues.some((i) => i.id === 'light-from-left')) arrow = { dir: 'left', label: 'Turn toward the light' };
  }

  const headline =
    status === 'great'
      ? "Looks great, you're call-ready!"
      : serious[0]?.tip ?? framing.issues[0]?.tip ?? issues[0]?.tip ?? 'Lighting is okay.';

  return { score, status, colorTemp: colorTemperature(m), issues, framing, arrow, headline };
}
