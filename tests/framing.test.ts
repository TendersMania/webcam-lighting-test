import { describe, expect, it } from 'vitest';
import { evaluateFraming, rollFromEyes } from '../src/framing';
import { analyzeFrame, MetricsSmoother, type FrameMetrics } from '../src/analysis';
import { evaluate } from '../src/guidance';
import { H, W, sceneFrame } from './synthetic';

const good = { cx: 0.5, cy: 0.42, w: 0.25, h: 0.32, eyeY: 0.36, roll: 2 };

describe('framing', () => {
  it('well framed face -> ok, no arrow', () => {
    const f = evaluateFraming(good);
    expect(f.ok).toBe(true);
    expect(f.distance).toBe('good');
    expect(f.eyeLine).toBe('good');
    expect(f.level).toBe(true);
    expect(f.arrow).toBeNull();
  });

  it('face too big -> too close, "Move back"', () => {
    const f = evaluateFraming({ ...good, h: 0.6, w: 0.45 });
    expect(f.distance).toBe('too-close');
    expect(f.arrow).toEqual({ dir: 'back', label: 'Move back' });
    expect(f.issues[0].tip).toMatch(/arm's length/);
    // Eye line is not judged while too close.
    expect(evaluateFraming({ ...good, h: 0.8, eyeY: 0.55 }).issues.map((i) => i.id)).toEqual(['too-close']);
  });

  it('face too small -> too far, "Move closer"', () => {
    const f = evaluateFraming({ ...good, h: 0.12, w: 0.09 });
    expect(f.distance).toBe('too-far');
    expect(f.arrow).toEqual({ dir: 'closer', label: 'Move closer' });
  });

  it('eyes near the top -> no headroom, "Move down"', () => {
    const f = evaluateFraming({ ...good, cy: 0.2, eyeY: 0.14 });
    expect(f.eyeLine).toBe('too-high');
    expect(f.arrow?.dir).toBe('down');
  });

  it('eyes low in frame -> raise the camera, "Move up"', () => {
    const f = evaluateFraming({ ...good, cy: 0.62, eyeY: 0.56 });
    expect(f.eyeLine).toBe('too-low');
    expect(f.arrow?.dir).toBe('up');
    expect(f.issues.find((i) => i.id === 'eyes-low')!.tip).toMatch(/eye level/);
  });

  it('tilted head -> keep your head level (no arrow)', () => {
    const f = evaluateFraming({ ...good, roll: 15 });
    expect(f.level).toBe(false);
    expect(f.issues.map((i) => i.id)).toEqual(['head-tilt']);
    expect(f.arrow).toBeNull();
  });

  it('centering beats distance for the arrow', () => {
    expect(evaluateFraming({ ...good, cx: 0.85, h: 0.1 }).arrow?.label).toBe('Move left');
  });

  it('roll from eye points', () => {
    expect(rollFromEyes({ x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(0);
    expect(Math.abs(rollFromEyes({ x: 10, y: 10 }, { x: 0, y: 0 }))).toBeCloseTo(45);
  });

  it('great lighting but too close -> not call-ready, framing headline', () => {
    const s = new MetricsSmoother<FrameMetrics>(5);
    let m!: FrameMetrics;
    for (let i = 0; i < 5; i++) m = s.push(analyzeFrame(sceneFrame('good'), W, H, null));
    const g = evaluate(m, { ...good, h: 0.6 });
    expect(g.score).toBeGreaterThanOrEqual(80);
    expect(g.status).toBe('ok');
    expect(g.headline).toMatch(/too close/);
    expect(g.arrow?.dir).toBe('back');
    expect(evaluate(m, good).status).toBe('great');
  });
});
