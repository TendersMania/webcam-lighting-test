/**
 * Framing and posture guidance from the detected face: distance to the
 * camera, horizontal centering, eye line (rule of thirds) and head tilt.
 * Pure and DOM-free so it can be unit-tested.
 *
 * All coordinates are fractions of the frame (0-1) in the MIRRORED preview,
 * i.e. the user's own left/right.
 *
 * Thresholds are rules of thumb for a "head and shoulders" video-call frame,
 * not measured standards. Tune them with real webcams.
 */

export type FramingDirection = 'left' | 'right' | 'up' | 'down' | 'closer' | 'back';
export type Distance = 'too-close' | 'good' | 'too-far';
export type EyeLine = 'too-high' | 'good' | 'too-low';

export type FramingIssueId = 'off-left' | 'off-right' | 'too-close' | 'too-far' | 'eyes-high' | 'eyes-low' | 'head-tilt';

export interface FaceGeometry {
  /** Face box center. */
  cx: number;
  cy: number;
  /** Face box size as a fraction of frame width / height (optional). */
  w?: number;
  h?: number;
  /** Average eye height, fraction of frame height from the top (optional). */
  eyeY?: number;
  /** Head roll in degrees, 0 = level (optional). */
  roll?: number;
}

export interface FramingIssue {
  id: FramingIssueId;
  severity: number;
  tip: string;
  fix: string;
}

export interface FramingArrow {
  dir: FramingDirection;
  label: string;
}

export interface Framing {
  distance: Distance | null;
  eyeLine: EyeLine | null;
  level: boolean | null;
  issues: FramingIssue[];
  arrow: FramingArrow | null;
  /** True when a face is found and nothing needs fixing. */
  ok: boolean;
}

/** Face box height (fraction of frame height) that reads as head-and-shoulders. */
export const FACE_H_MIN = 0.2;
export const FACE_H_MAX = 0.45;
/** Eyes about a third of the way down the frame. */
export const EYE_Y_MIN = 0.22;
export const EYE_Y_MAX = 0.48;
export const CENTER_MIN = 0.35;
export const CENTER_MAX = 0.65;
export const MAX_ROLL_DEG = 8;

export function evaluateFraming(f: FaceGeometry | null): Framing {
  if (!f) return { distance: null, eyeLine: null, level: null, issues: [], arrow: null, ok: false };

  const issues: FramingIssue[] = [];
  let arrow: FramingArrow | null = null;
  const setArrow = (a: FramingArrow) => { arrow ??= a; };

  // 1. Horizontal centering.
  if (f.cx < CENTER_MIN) {
    issues.push({ id: 'off-left', severity: 50, fix: 'center yourself', tip: 'You are off to the side of the frame. Move a little to your right.' });
    setArrow({ dir: 'right', label: 'Move right' });
  } else if (f.cx > CENTER_MAX) {
    issues.push({ id: 'off-right', severity: 50, fix: 'center yourself', tip: 'You are off to the side of the frame. Move a little to your left.' });
    setArrow({ dir: 'left', label: 'Move left' });
  }

  // 2. Distance from the camera (face size).
  let distance: Distance | null = null;
  if (f.h !== undefined) {
    if (f.h > FACE_H_MAX) {
      distance = 'too-close';
      issues.push({ id: 'too-close', severity: 48, fix: 'sit a little farther back',
        tip: "You are too close. Sit back to about an arm's length (roughly 50-75 cm) so your head and shoulders fit in the frame." });
      setArrow({ dir: 'back', label: 'Move back' });
    } else if (f.h < FACE_H_MIN) {
      distance = 'too-far';
      issues.push({ id: 'too-far', severity: 46, fix: 'sit a little closer',
        tip: 'You look small in the frame. Move closer so your head and shoulders fill most of it.' });
      setArrow({ dir: 'closer', label: 'Move closer' });
    } else {
      distance = 'good';
    }
  }

  // 3. Eye line: eyes about one third down from the top. Falls back to the
  //    face center when eye points are not available.
  let eyeLine: EyeLine | null = null;
  // Skipped when too close: the face fills the frame and the eye line is
  // not meaningful until the user sits back.
  const eyeY = f.eyeY ?? f.cy - 0.08;
  if (distance === 'too-close') {
    eyeLine = null;
  } else if (eyeY < EYE_Y_MIN) {
    eyeLine = 'too-high';
    issues.push({ id: 'eyes-high', severity: 44, fix: 'leave space above your head',
      tip: 'Your head is too close to the top of the frame. Move down a little or tilt the screen back so there is a small gap above your head.' });
    setArrow({ dir: 'down', label: 'Move down' });
  } else if (eyeY > EYE_Y_MAX) {
    eyeLine = 'too-low';
    issues.push({ id: 'eyes-low', severity: 44, fix: 'raise the camera to eye level',
      tip: 'There is too much space above your head. Raise the camera to eye level (a few books under the laptop work) or sit up straight.' });
    setArrow({ dir: 'up', label: 'Move up' });
  } else {
    eyeLine = 'good';
  }

  // 4. Head tilt.
  let level: boolean | null = null;
  if (f.roll !== undefined) {
    level = Math.abs(f.roll) <= MAX_ROLL_DEG;
    if (!level) {
      issues.push({ id: 'head-tilt', severity: 30, fix: 'keep your head level',
        tip: 'Your head is tilted. Sit up straight and keep your head level with the camera.' });
    }
  }

  issues.sort((a, b) => b.severity - a.severity);
  return { distance, eyeLine, level, issues, arrow, ok: issues.length === 0 };
}

/** Roll angle in degrees from the two eye points (any order), -90..90. */
export function rollFromEyes(a: { x: number; y: number }, b: { x: number; y: number }): number {
  const [l, r] = a.x <= b.x ? [a, b] : [b, a];
  return (Math.atan2(r.y - l.y, r.x - l.x) * 180) / Math.PI;
}
