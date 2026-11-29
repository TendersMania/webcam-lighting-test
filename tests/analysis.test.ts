import { describe, expect, it } from 'vitest';
import { analyzeFrame, MetricsSmoother, type FrameMetrics } from '../src/analysis';
import { evaluate, positionArrow, colorTemperature } from '../src/guidance';
import { H, W, sceneFrame, type Scene } from './synthetic';

function run(scene: Scene, frames = 5) {
  const s = new MetricsSmoother<FrameMetrics>(5);
  let m!: FrameMetrics;
  for (let i = 0; i < frames; i++) m = s.push(analyzeFrame(sceneFrame(scene), W, H, null));
  return { m, g: evaluate(m, null) };
}

const ids = (g: ReturnType<typeof evaluate>) => g.issues.map((i) => i.id);

describe('synthetic frames: required scenarios', () => {
  it('dark frame -> too dark, add front light, poor score, no arrow', () => {
    const { g } = run('dark');
    expect(ids(g)[0]).toBe('too-dark');
    expect(g.headline).toMatch(/too dark/i);
    expect(g.status).toBe('poor');
    expect(g.arrow).toBeNull();
  });

  it('bright frame -> too bright, not call-ready', () => {
    const { g } = run('bright');
    expect(ids(g)).toContain('too-bright');
    expect(g.headline).toMatch(/too much light/i);
    expect(g.status).not.toBe('great');
    expect(g.arrow).toBeNull();
  });

  it("user's left lit -> light from your left, LEFT arrow", () => {
    const { m, g } = run('userLeftLit');
    expect(m.userLeft).toBeGreaterThan(m.userRight);
    expect(ids(g)).toContain('light-from-left');
    expect(ids(g)).not.toContain('light-from-right');
    expect(g.arrow).toEqual({ dir: 'left', label: 'Turn toward the light' });
    expect(g.issues.find((i) => i.id === 'light-from-left')!.tip).toMatch(/coming from your left/);
  });

  it("user's right lit -> light from your right, RIGHT arrow", () => {
    const { m, g } = run('userRightLit');
    expect(m.userRight).toBeGreaterThan(m.userLeft);
    expect(ids(g)).toContain('light-from-right');
    expect(g.arrow).toEqual({ dir: 'right', label: 'Turn toward the light' });
    expect(g.issues.find((i) => i.id === 'light-from-right')!.tip).toMatch(/coming from your right: turn slightly toward it/);
  });

  it('backlit frame -> window behind you, face the window', () => {
    const { g } = run('backlit');
    expect(ids(g)[0]).toBe('backlit');
    expect(g.headline).toMatch(/Window or bright light behind you: face the window/);
    expect(g.status).toBe('poor');
  });

  it("good frame -> call-ready, score >= 80", () => {
    const { g } = run('good');
    expect(g.score).toBeGreaterThanOrEqual(80);
    expect(g.status).toBe('great');
    expect(g.headline).toBe("Looks great, you're call-ready!");
    expect(g.arrow).toBeNull();
  });
});

describe('other checks', () => {
  it('overhead light is detected', () => {
    expect(ids(run('overhead').g)).toContain('overhead');
  });

  it('warm light is reported as warm', () => {
    const { m, g } = run('warm');
    expect(colorTemperature(m)).toBe('warm');
    expect(ids(g)).toContain('warm');
  });

  it('scores are ordered sensibly', () => {
    const good = run('good').g.score;
    for (const s of ['dark', 'bright', 'backlit', 'userLeftLit', 'userRightLit'] as Scene[]) {
      expect(run(s).g.score).toBeLessThan(good);
    }
  });

  it('uses the detected face box instead of the center when given one', () => {
    // Bright face in the top-left of the raw image, dark elsewhere.
    const data = sceneFrame('dark');
    for (let y = 5; y < 35; y++) for (let x = 5; x < 35; x++) {
      const i = (y * W + x) * 4; data[i] = data[i + 1] = data[i + 2] = 150;
    }
    const withFace = analyzeFrame(data, W, H, { x: 5, y: 5, w: 30, h: 30 });
    const center = analyzeFrame(data, W, H, null);
    expect(withFace.face).toBeCloseTo(150, 0);
    expect(center.face).toBeCloseTo(25, 0);
  });

  it('smoothing: one outlier frame does not flip the guidance', () => {
    const s = new MetricsSmoother<FrameMetrics>(5);
    for (let i = 0; i < 5; i++) s.push(analyzeFrame(sceneFrame('good'), W, H, null));
    const m = s.push(analyzeFrame(sceneFrame('dark'), W, H, null));
    expect(evaluate(m, null).issues.map((i) => i.id)).not.toContain('too-dark');
  });

  it('position arrows use mirrored (user) coordinates', () => {
    expect(positionArrow({ cx: 0.2, cy: 0.45 })?.dir).toBe('right');
    expect(positionArrow({ cx: 0.8, cy: 0.45 })?.dir).toBe('left');
    expect(positionArrow({ cx: 0.5, cy: 0.1 })?.dir).toBe('down');
    expect(positionArrow({ cx: 0.5, cy: 0.8 })?.dir).toBe('up');
    expect(positionArrow({ cx: 0.5, cy: 0.45 })).toBeNull();
  });

  it('good light but face off-center -> not call-ready, centering headline', () => {
    const { m } = run('good');
    const g = evaluate(m, { cx: 0.8, cy: 0.45 });
    expect(g.status).toBe('ok');
    expect(g.arrow?.label).toBe('Move left');
    expect(g.headline).toMatch(/off to the side of the frame\. Move a little to your left/);
  });

  it('centering arrow takes priority over the lighting arrow', () => {
    const { m } = run('userLeftLit');
    expect(evaluate(m, { cx: 0.2, cy: 0.45 }).arrow?.label).toBe('Move right');
  });
});
