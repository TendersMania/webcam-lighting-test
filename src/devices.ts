/** Microphone level meter and speaker test tone. Audio never leaves the page. */

type AC = typeof AudioContext;
const getAC = (): AC | undefined =>
  window.AudioContext ?? (window as unknown as { webkitAudioContext?: AC }).webkitAudioContext;

export class MicMeter {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private raf = 0;

  get running(): boolean {
    return this.stream !== null;
  }

  /** Calls onLevel with 0-100 roughly 60 times a second. */
  async start(onLevel: (level: number) => void): Promise<void> {
    const Ctx = getAC();
    if (!navigator.mediaDevices?.getUserMedia || !Ctx) throw new Error('unsupported');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    this.ctx = new Ctx();
    const src = this.ctx.createMediaStreamSource(this.stream);
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(analyser); // not connected to speakers: no echo
    const buf = new Float32Array(analyser.fftSize);
    const tick = () => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      // Map roughly -60dB..0dB to 0..100.
      const db = 20 * Math.log10(Math.max(rms, 1e-6));
      onLevel(Math.max(0, Math.min(100, ((db + 60) / 60) * 100)));
      this.raf = requestAnimationFrame(tick);
    };
    tick();
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close();
    this.ctx = null;
  }
}

/** Three short 440Hz beeps. Resolves when finished. */
export async function playTestTone(): Promise<void> {
  const Ctx = getAC();
  if (!Ctx) throw new Error('unsupported');
  const ctx = new Ctx();
  const gain = ctx.createGain();
  gain.connect(ctx.destination);
  const t0 = ctx.currentTime + 0.05;
  for (let i = 0; i < 3; i++) {
    const osc = ctx.createOscillator();
    osc.frequency.value = 440;
    osc.connect(gain);
    const s = t0 + i * 0.4;
    gain.gain.setValueAtTime(0, s);
    gain.gain.linearRampToValueAtTime(0.25, s + 0.02);
    gain.gain.setValueAtTime(0.25, s + 0.23);
    gain.gain.linearRampToValueAtTime(0, s + 0.25);
    osc.start(s);
    osc.stop(s + 0.26);
  }
  await new Promise((r) => setTimeout(r, 1300));
  await ctx.close();
}
