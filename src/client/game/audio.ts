/** Procedural sound: soft synthesized cues, never autoplayed (the AudioContext starts on first tap). */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  enabled = true;

  private ensure(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.35;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private tone(freq: number, dur: number, type: OscillatorType = 'sine', gain = 0.4, delay = 0, slide = 0) {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq * slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private noise(dur: number, gain = 0.2, freq = 900) {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(f).connect(g).connect(this.master);
    src.start();
  }

  select() {
    this.tone(660, 0.08, 'triangle', 0.18);
  }
  rotate() {
    this.noise(0.18, 0.25, 700);
    this.tone(330, 0.12, 'triangle', 0.08, 0, 1.4);
  }
  place() {
    this.tone(140, 0.18, 'sine', 0.35, 0, 0.6);
    this.noise(0.1, 0.12, 300);
  }
  invalid() {
    this.tone(180, 0.14, 'square', 0.06);
    this.tone(150, 0.16, 'square', 0.05, 0.08);
  }
  connect(n: number) {
    const scale = [523, 587, 659, 784, 880, 988, 1047];
    this.tone(scale[n % scale.length]!, 0.35, 'sine', 0.16);
  }
  restore() {
    [392, 494, 587].forEach((f, i) => this.tone(f, 0.6, 'sine', 0.12, i * 0.07));
  }
  complete() {
    [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.9, 'triangle', 0.14, i * 0.11));
    this.noise(1.2, 0.05, 2400);
  }
}
