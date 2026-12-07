/**
 * FRACTURE procedural sound library.
 *
 * Every ambience loop and long one-shot the game plays is synthesized here from a fixed seed:
 * no recordings, no downloads, no licences to track (all original work). The functions are pure
 * (Float32Array in, Float32Array out), so they run in the browser at load time and in Node tests.
 *
 * 1. Primitives: seeded RNG, filters, sine oscillator, events.
 * 2. Loop finishing: seamless equal-power crossfade, loudness, soft limit.
 * 3. The layer library (one generator per sound), and `LAYERS` with each loop's length and seed.
 */

// ── 1. Primitives ───────────────────────────────────────────────────────────
/** Default synthesis rate: 32 kHz keeps water and sand detail at a fraction of 48 kHz cost. */
export const HI_RATE = 32000;
/** Low-frequency layers (rumble, hum, wind…) render at 16 kHz: half the memory, no audible loss. */
export const LO_RATE = 16000;
/** Rate used by the generators while a layer renders (renderLayer sets it). */
let SR = HI_RATE;

export type Rand = () => number;
export function rng(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TAU = Math.PI * 2;

function white(n: number, r: Rand): Float32Array {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = r() * 2 - 1;
  return x;
}

/** One-pole low-pass, in place. */
function lp(x: Float32Array, fc: number, passes = 1): Float32Array {
  const a = 1 - Math.exp((-TAU * fc) / SR);
  for (let p = 0; p < passes; p++) {
    let y = 0;
    for (let i = 0; i < x.length; i++) {
      y += a * (x[i]! - y);
      x[i] = y;
    }
  }
  return x;
}

/** One-pole high-pass, in place. */
function hp(x: Float32Array, fc: number): Float32Array {
  const a = 1 - Math.exp((-TAU * fc) / SR);
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    y += a * (x[i]! - y);
    x[i] = x[i]! - y;
  }
  return x;
}

/** Band-pass biquad (RBJ, 0 dB peak) with a centre that may move over time; coefficients refresh every 32 samples. */
function bp(x: Float32Array, fc: number | ((i: number) => number), q: number): Float32Array {
  const at = typeof fc === 'number' ? () => fc : fc;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, b0 = 0, b2 = 0, a1 = 0, a2 = 0;
  for (let i = 0; i < x.length; i++) {
    if ((i & 31) === 0) {
      const w = (TAU * Math.min(at(i), SR * 0.45)) / SR;
      const al = Math.sin(w) / (2 * q);
      const a0 = 1 + al;
      b0 = al / a0;
      b2 = -al / a0;
      a1 = (-2 * Math.cos(w)) / a0;
      a2 = (1 - al) / a0;
    }
    const xi = x[i]!;
    const y = b0 * xi + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = xi;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
  return x;
}

/** Adds a sine (recursive rotation: no Math.sin per sample), optionally amplitude-shaped. */
function addSine(out: Float32Array, f: number, amp: number | ((i: number) => number), start = 0, len = out.length - start, phase = 0) {
  const w = (TAU * f) / SR;
  const cw = Math.cos(w), sw = Math.sin(w);
  let c = Math.cos(phase), s = Math.sin(phase);
  const end = Math.min(out.length, start + len);
  const fixed = typeof amp === 'number';
  for (let i = start, k = 0; i < end; i++, k++) {
    out[i]! += (fixed ? amp : amp(k)) * s;
    const nc = c * cw - s * sw;
    s = s * cw + c * sw;
    c = nc;
    if ((k & 1023) === 1023) {
      const m = 1 / Math.hypot(c, s);
      c *= m;
      s *= m;
    }
  }
}

/** Smooth random 0..1 modulation built from a few slow sines. */
function slow(r: Rand, rates: number[]): (i: number) => number {
  const ph = rates.map(() => r() * TAU);
  const k = rates.map((f) => (TAU * f) / SR);
  return (i) => {
    let v = 0;
    for (let j = 0; j < rates.length; j++) v += Math.sin(k[j]! * i + ph[j]!);
    return 0.5 + (0.5 * v) / rates.length;
  };
}

/** A short tonal blip with a pitch glide and exponential decay (bubbles, drips, chirps, knocks). */
function blip(out: Float32Array, at: number, f0: number, f1: number, dur: number, gain: number, decay = 6) {
  const n = Math.floor(dur * SR);
  let ph = 0;
  for (let k = 0; k < n && at + k < out.length; k++) {
    const t = k / n;
    const f = f0 * Math.pow(f1 / f0, t);
    ph += (TAU * f) / SR;
    const env = Math.min(1, k / (0.004 * SR)) * Math.exp(-decay * t);
    out[at + k]! += gain * env * Math.sin(ph);
  }
}

/** A filtered noise burst (cracks, clicks, splashes). */
function burst(out: Float32Array, at: number, dur: number, gain: number, r: Rand, decay = 8) {
  const n = Math.floor(dur * SR);
  for (let k = 0; k < n && at + k < out.length; k++) out[at + k]! += gain * (r() * 2 - 1) * Math.exp((-decay * k) / n);
}

/** Inharmonic bell (village bells, crystal chimes). */
function bell(out: Float32Array, at: number, f0: number, gain: number, len = 2.6) {
  const parts: [number, number, number][] = [
    [1, 1, 1],
    [2.0, 0.55, 0.7],
    [2.42, 0.4, 0.55],
    [3.0, 0.25, 0.45],
    [4.18, 0.18, 0.35],
    [5.4, 0.1, 0.25],
  ];
  const n = Math.floor(len * SR);
  for (const [ratio, a, life] of parts) addSine(out, f0 * ratio, (k) => gain * a * Math.min(1, k / 80) * Math.exp(-k / (life * len * SR * 0.5)), at, n);
}

// ── 2. Loop finishing ───────────────────────────────────────────────────────
/** Builds a seamless loop: renders `seconds + fade`, then crossfades the tail into the head (equal power). */
function loop(seconds: number, gen: (n: number) => Float32Array, fade = 0.4): Float32Array {
  const n = Math.round(seconds * SR);
  const f = Math.round(fade * SR);
  const raw = gen(n + f);
  const out = raw.slice(0, n);
  for (let i = 0; i < f; i++) {
    const t = (i / f) * (Math.PI / 2);
    out[i] = raw[i]! * Math.sin(t) + raw[n + i]! * Math.cos(t);
  }
  return out;
}

/** Removes DC, sets RMS loudness, then soft-limits peaks below 0.95 (pointwise, so loops stay seamless). */
export function finish(x: Float32Array, rms = 0.16): Float32Array {
  let mean = 0;
  for (const v of x) mean += v;
  mean /= x.length || 1;
  let sq = 0;
  for (let i = 0; i < x.length; i++) {
    x[i] = x[i]! - mean;
    sq += x[i]! * x[i]!;
  }
  const g = rms / Math.max(1e-9, Math.sqrt(sq / (x.length || 1)));
  for (let i = 0; i < x.length; i++) {
    const v = x[i]! * g;
    x[i] = Math.abs(v) < 0.6 ? v : Math.sign(v) * (0.6 + 0.35 * Math.tanh((Math.abs(v) - 0.6) / 0.35));
  }
  return x;
}

// ── 3. Layer library ────────────────────────────────────────────────────────
function wind(n: number, r: Rand, bright = 1): Float32Array {
  const gust = slow(r, [0.05, 0.11, 0.23]);
  const x = bp(white(n, r), (i) => (220 + 520 * gust(i)) * bright, 0.7);
  lp(x, 1800 * bright);
  for (let i = 0; i < n; i++) x[i] = x[i]! * (0.35 + 0.65 * gust(i) ** 1.5);
  return x;
}

function rustle(n: number, r: Rand, lo = 1800, hi = 7000, rate = 1): Float32Array {
  const gust = slow(r, [0.07 * rate, 0.17 * rate, 0.41 * rate]);
  const grain = lp(white(n, r).map(Math.abs), 22);
  const x = lp(hp(white(n, r), lo), hi);
  for (let i = 0; i < n; i++) x[i] = x[i]! * gust(i) ** 2.2 * (0.4 + 6 * grain[i]!);
  return x;
}

function birds(n: number, r: Rand, perSecond: number): Float32Array {
  const out = new Float32Array(n);
  const count = Math.max(1, Math.round((n / SR) * perSecond));
  for (let c = 0; c < count; c++) {
    let at = Math.floor(r() * (n - SR * 0.8));
    const f = 2400 + r() * 2200;
    const syll = 1 + Math.floor(r() * 4);
    const g = 0.25 + r() * 0.6;
    const up = r() < 0.5;
    for (let s = 0; s < syll; s++) {
      const d = 0.05 + r() * 0.09;
      blip(out, at, up ? f : f * 1.3, up ? f * 1.35 : f * 0.92, d, g * (1 - s * 0.12), 3);
      at += Math.floor((0.09 + r() * 0.07) * SR);
    }
  }
  return lp(out, 7500);
}

function falls(n: number, r: Rand): Float32Array {
  const body = lp(white(n, r), 2600, 2);
  const mid = bp(white(n, r), 900, 0.8);
  const low = lp(white(n, r), 160, 2);
  const rough = lp(white(n, r), 14);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = (body[i]! * 1.0 + mid[i]! * 0.7 + low[i]! * 2.2) * (1 + 3.5 * rough[i]!);
  return x;
}

function bubbles(n: number, r: Rand, perSecond: number, lo = 350, span = 1100): Float32Array {
  const out = new Float32Array(n);
  const count = Math.round((n / SR) * perSecond);
  for (let c = 0; c < count; c++) {
    const at = Math.floor(r() * n);
    const f = lo + span * r() ** 2;
    blip(out, at, f, f * (1.4 + r() * 0.5), 0.015 + r() * 0.035, 0.15 + r() * 0.6, 5);
  }
  return out;
}

function stream(n: number, r: Rand, density = 38, hiss = 0.12): Float32Array {
  const x = bubbles(n, r, density);
  const h = bp(white(n, r), 2600, 0.5);
  for (let i = 0; i < n; i++) x[i] = x[i]! + h[i]! * hiss * 4;
  return x;
}

function splash(n: number, r: Rand): Float32Array {
  const env = new Float32Array(n);
  const count = Math.round((n / SR) * 3);
  for (let c = 0; c < count; c++) burst(env, Math.floor(r() * n), 0.25 + r() * 0.2, 0.6 + r() * 0.4, r, 4);
  const x = bp(white(n, r), 1300, 0.7);
  for (let i = 0; i < n; i++) x[i] = x[i]! * (0.25 + Math.abs(env[i]!) * 2);
  return x;
}

function drips(n: number, r: Rand, perSecond = 1.4): Float32Array {
  const out = new Float32Array(n);
  const count = Math.max(1, Math.round((n / SR) * perSecond));
  for (let c = 0; c < count; c++) {
    const at = Math.floor(r() * (n - SR * 0.2));
    const f = 1100 + r() * 1500;
    const g = 0.4 + r() * 0.6;
    blip(out, at, f, f * 1.35, 0.05, g, 7);
    blip(out, at + Math.floor(0.09 * SR), f, f * 1.35, 0.05, g * 0.25, 7); // soft cave echo
  }
  return out;
}

function knocks(n: number, r: Rand, perSecond: number, lo = 260, hi = 700): Float32Array {
  const out = new Float32Array(n);
  const count = Math.round((n / SR) * perSecond);
  for (let c = 0; c < count; c++) {
    const at = Math.floor(r() * (n - SR * 0.3));
    const f = lo + r() * (hi - lo);
    const g = 0.3 + r() * 0.5;
    blip(out, at, f, f * 0.94, 0.08, g, 9);
    if (r() < 0.4) blip(out, at + Math.floor((0.12 + r() * 0.1) * SR), f * 1.05, f, 0.07, g * 0.7, 9);
  }
  return out;
}

function villageLife(n: number, r: Rand): Float32Array {
  const x = knocks(n, r, 0.9);
  const murmur = lp(white(n, r), 320, 2);
  const sway = slow(r, [0.09, 0.21]);
  for (let i = 0; i < n; i++) x[i] = x[i]! + murmur[i]! * 2.5 * sway(i); // a soft, wordless hum of activity
  return x;
}

function bells(n: number, r: Rand): Float32Array {
  const out = new Float32Array(n);
  const notes = [392, 440, 523.25, 587.33];
  bell(out, Math.floor(r() * SR), notes[Math.floor(r() * notes.length)]!, 0.5);
  bell(out, Math.floor((n / SR / 2 + r()) * SR), notes[Math.floor(r() * notes.length)]!, 0.35);
  return lp(out, 3200);
}

function creak(n: number, r: Rand, count = 2): Float32Array {
  const out = new Float32Array(n);
  for (let c = 0; c < count; c++) {
    let at = Math.floor(r() * (n - SR));
    const len = 0.5 + r() * 0.5;
    const end = at + Math.floor(len * SR);
    while (at < end) {
      const t = 1 - (end - at) / (len * SR);
      const rate = 40 + 70 * Math.sin(Math.PI * t);
      out[at] = (out[at] ?? 0) + (0.6 + 0.4 * r()) * Math.sin(Math.PI * t);
      at += Math.max(1, Math.floor(SR / rate));
    }
  }
  return bp(out, 720, 5);
}

function wheel(n: number, r: Rand, period: number): Float32Array {
  // Synced to the mill wheel: 8 paddles per turn, 4 gear ticks per paddle.
  const out = new Float32Array(n);
  const step = (period / 8) * SR;
  for (let k = 0; k * step < n; k++) {
    const at = Math.floor(k * step);
    blip(out, at, 190, 160, 0.09, 0.8, 8);
    const sp = new Float32Array(Math.floor(0.22 * SR));
    burst(sp, 0, 0.22, 0.5, r, 5);
    bp(sp, 1500, 0.9);
    for (let i = 0; i < sp.length && at + i + 600 < n; i++) out[at + i + 600]! += sp[i]!;
    for (let g = 0; g < 4; g++) {
      const t = Math.floor(at + (g * step) / 4 + 0.02 * SR);
      if (t >= n) break;
      blip(out, t, 2100, 1900, 0.012, g % 2 ? 0.18 : 0.28, 10);
    }
  }
  const groan = lp(white(n, r), 260, 2);
  for (let i = 0; i < n; i++) out[i] = out[i]! + groan[i]! * 1.8;
  return out;
}

function hum(n: number, r: Rand): Float32Array {
  const out = new Float32Array(n);
  // Frequencies are multiples of 1/8 Hz, so an 8 s loop closes in phase.
  for (const [f, a] of [[100, 1], [200, 0.45], [300, 0.22], [400, 0.1], [100.25, 0.6], [200.5, 0.2]] as const) addSine(out, f, a * 0.3, 0, n, r() * TAU);
  const buzz = bp(white(n, r), 2400, 2);
  for (let i = 0; i < n; i++) out[i] = out[i]! + buzz[i]! * 0.08;
  return out;
}

function sparks(n: number, r: Rand): Float32Array {
  const out = new Float32Array(n);
  const count = Math.round((n / SR) * 0.8);
  for (let c = 0; c < count; c++) {
    let at = Math.floor(r() * (n - SR * 0.1));
    const k = 2 + Math.floor(r() * 5);
    for (let j = 0; j < k; j++) {
      burst(out, at, 0.004, 0.6 * r() + 0.2, r, 6);
      at += Math.floor((0.002 + r() * 0.008) * SR);
    }
  }
  return hp(out, 2500);
}

function iceWind(n: number, r: Rand): Float32Array {
  const x = wind(n, r, 1.5);
  const whistle = bp(white(n, r), (i) => 1500 + 400 * Math.sin((TAU * 0.06 * i) / SR), 9);
  for (let i = 0; i < n; i++) x[i] = x[i]! + whistle[i]! * 0.9;
  return x;
}

function cracks(n: number, r: Rand, count: number): Float32Array {
  const out = new Float32Array(n);
  for (let c = 0; c < count; c++) {
    const at = Math.floor(r() * (n - SR * 0.5));
    const b = new Float32Array(Math.floor(0.05 * SR));
    burst(b, 0, 0.05, 1, r, 10);
    hp(b, 1400);
    for (let i = 0; i < b.length; i++) out[at + i]! += b[i]!;
    for (let m = 0; m < 3; m++) burst(out, at + Math.floor((0.03 + r() * 0.2) * SR), 0.01, 0.3, r, 9);
    blip(out, at, 80, 60, 0.25, 0.6, 7);
  }
  return out;
}

function rumble(n: number, r: Rand): Float32Array {
  const x = lp(white(n, r), 85, 2);
  const swell = slow(r, [0.08, 0.17, 0.29]);
  hp(x, 28); // no sub-bass mud
  for (let i = 0; i < n; i++) x[i] = x[i]! * (0.55 + 0.45 * swell(i));
  return x;
}

function magma(n: number, r: Rand): Float32Array {
  const out = new Float32Array(n);
  const count = Math.round((n / SR) * 5);
  for (let c = 0; c < count; c++) {
    const at = Math.floor(r() * (n - SR * 0.2));
    const f = 70 + r() * 120;
    blip(out, at, f, f * 0.6, 0.07 + r() * 0.07, 0.5 + r() * 0.5, 4);
    burst(out, at + Math.floor(0.05 * SR), 0.01, 0.15, r, 8); // the pop
  }
  const thick = lp(white(n, r), 480, 2);
  for (let i = 0; i < n; i++) out[i] = out[i]! + thick[i]! * 1.6;
  return out;
}

function crackle(n: number, r: Rand): Float32Array {
  const out = new Float32Array(n);
  const count = Math.round((n / SR) * 7);
  for (let c = 0; c < count; c++) burst(out, Math.floor(r() * n), 0.003, Math.min(1, 0.1 / (r() + 0.08)), r, 5);
  return hp(out, 1800);
}

function crystalLow(n: number, r: Rand): Float32Array {
  const out = new Float32Array(n);
  for (const [f, lfo] of [[220, 0.125], [276.875, 0.25], [349.25, 0.375], [440.375, 0.125]] as const) {
    const ph = r() * TAU;
    addSine(out, f, (k) => 0.22 * (0.55 + 0.45 * Math.sin((TAU * lfo * k) / SR + ph)), 0, n, r() * TAU);
  }
  return out;
}

function crystalHigh(n: number, r: Rand): Float32Array {
  const out = new Float32Array(n);
  for (const [f, lfo] of [[1320, 0.25], [1761.625, 0.375], [2217.5, 0.5], [2640.25, 0.25]] as const) {
    const ph = r() * TAU;
    addSine(out, f, (k) => 0.08 * (0.5 + 0.5 * Math.sin((TAU * lfo * k) / SR + ph)), 0, n, r() * TAU);
  }
  const count = Math.round((n / SR) * 2);
  for (let c = 0; c < count; c++) {
    const f = 3000 + r() * 3000;
    blip(out, Math.floor(r() * (n - SR * 0.3)), f, f, 0.18, 0.12 + r() * 0.12, 5);
  }
  return out;
}

function bridge(n: number, r: Rand): Float32Array {
  const out = new Float32Array(n);
  for (const [f, a] of [[330, 0.3], [331, 0.3], [660.5, 0.12], [990, 0.05]] as const) addSine(out, f, a, 0, n, r() * TAU);
  const sweep = bp(white(n, r), (i) => 800 + 1600 * (0.5 - 0.5 * Math.cos((TAU * 0.25 * i) / SR)), 4);
  for (let i = 0; i < n; i++) out[i] = out[i]! + sweep[i]! * 1.3 * (0.5 - 0.5 * Math.cos((TAU * 0.25 * i) / SR));
  return out;
}

/** Stereo background atmosphere: a slow, wordless D-minor-9 haze with no melody and no percussion. */
export function atmosphere(seconds = 20, seed = 77): [Float32Array, Float32Array] {
  const r = rng(seed);
  SR = LO_RATE;
  try {
    return atmosphereAt(seconds, r);
  } finally {
    SR = HI_RATE;
  }
}

function atmosphereAt(seconds: number, r: Rand): [Float32Array, Float32Array] {
  const notes = [73.42, 110, 146.83, 174.61, 220, 261.63, 329.63];
  const channel = () =>
    loop(
      seconds,
      (n) => {
        const out = new Float32Array(n);
        for (const note of notes) {
          for (const det of [-1, 1]) {
            // Quantised to 1/seconds Hz, so the tones close in phase at the loop point.
            const f = Math.round((note + det * 0.09) * seconds) / seconds;
            const rate = (1 + Math.floor(r() * 3)) / seconds;
            const ph = r() * TAU;
            const amp = 0.07 / Math.sqrt(note / 73.42);
            addSine(out, f, (k) => amp * (0.25 + 0.75 * (0.5 + 0.5 * Math.sin((TAU * rate * k) / SR + ph)) ** 2), 0, n, r() * TAU);
          }
        }
        const air = bp(white(n, r), 1900, 0.6);
        for (let i = 0; i < n; i++) out[i] = out[i]! + air[i]! * 0.012;
        return lp(out, 2400);
      },
      1
    );
  return [finish(channel(), 0.12), finish(channel(), 0.12)];
}

/** Ice breaking up, then meltwater (one-shot, 3 s) for the Frozen island's thaw. */
export function melt(seed = 31): Float32Array {
  const r = rng(seed);
  const n = 3 * SR;
  const out = cracks(n, r, 0);
  for (const t of [0, 0.35, 0.8]) {
    const b = new Float32Array(Math.floor(0.06 * SR));
    burst(b, 0, 0.06, 1, r, 9);
    hp(b, 1200);
    for (let i = 0; i < b.length; i++) out[Math.floor(t * SR) + i]! += b[i]!;
    blip(out, Math.floor(t * SR), 90, 55, 0.3, 0.5, 6);
  }
  const d = drips(n, r, 5);
  const hiss = hp(white(n, r), 3200);
  for (let i = 0; i < n; i++) {
    const t = i / n;
    out[i] = out[i]! + d[i]! * t * 1.2 + hiss[i]! * 0.08 * Math.sin(Math.PI * t);
    out[i] = out[i]! * Math.min(1, (n - i) / (0.4 * SR)); // fade out
  }
  return finish(out, 0.1);
}

/** A single distant village bell (one-shot). */
export function bellShot(f0 = 523.25, seed = 5): Float32Array {
  void seed;
  const out = new Float32Array(Math.floor(3 * SR));
  bell(out, 0, f0, 0.6, 2.8);
  return finish(lp(out, 3600), 0.1);
}

/** Wind used under the carried island while dragging (scaled by drag speed at runtime). */
function airy(n: number, r: Rand): Float32Array {
  return hp(wind(n, r, 2.2), 300);
}

export type LayerId =
  | 'wind' | 'leaves' | 'birdsSparse' | 'birds' | 'falls' | 'stream' | 'splash' | 'drip' | 'fountain'
  | 'village' | 'bells' | 'creak' | 'sand' | 'crops' | 'field' | 'wheel' | 'hum' | 'sparks'
  | 'iceWind' | 'iceCrack' | 'rumble' | 'magma' | 'crackle' | 'crystalLow' | 'crystalHigh' | 'bridge' | 'air';

/** Wheel period follows the model's mill-wheel spin (0.8 rad/s → one turn every 2π/0.8 s). */
export const WHEEL_PERIOD = TAU / 0.8;

/** Every loop: length in seconds, seed, target loudness and generator. Lengths differ so layers never phase-lock audibly. */
export const LAYERS: Record<LayerId, { seconds: number; seed: number; rms: number; fade?: number; rate?: number; gen: (n: number, r: Rand) => Float32Array }> = {
  wind: { seconds: 9.1, seed: 11, rms: 0.14, rate: LO_RATE, gen: (n, r) => wind(n, r) },
  leaves: { seconds: 7.3, seed: 12, rms: 0.1, gen: (n, r) => rustle(n, r) },
  birdsSparse: { seconds: 11.7, seed: 13, rms: 0.05, gen: (n, r) => birds(n, r, 0.35) },
  birds: { seconds: 10.3, seed: 14, rms: 0.08, gen: (n, r) => birds(n, r, 1.1) },
  falls: { seconds: 6.1, seed: 15, rms: 0.2, gen: (n, r) => falls(n, r) },
  stream: { seconds: 5.3, seed: 16, rms: 0.13, gen: (n, r) => stream(n, r) },
  splash: { seconds: 6.7, seed: 17, rms: 0.07, gen: (n, r) => splash(n, r) },
  drip: { seconds: 6.9, seed: 18, rms: 0.04, gen: (n, r) => drips(n, r) },
  fountain: { seconds: 4.7, seed: 19, rms: 0.12, gen: (n, r) => stream(n, r, 70, 0.3) },
  village: { seconds: 9.7, seed: 20, rms: 0.08, rate: LO_RATE, gen: (n, r) => villageLife(n, r) },
  bells: { seconds: 14.3, seed: 21, rms: 0.05, fade: 1, rate: LO_RATE, gen: (n, r) => bells(n, r) },
  creak: { seconds: 8.3, seed: 22, rms: 0.05, rate: LO_RATE, gen: (n, r) => creak(n, r) },
  sand: { seconds: 7.9, seed: 23, rms: 0.09, gen: (n, r) => rustle(n, r, 2800, 9000, 0.8) },
  crops: { seconds: 8.9, seed: 24, rms: 0.09, gen: (n, r) => rustle(n, r, 900, 5000, 0.6) },
  field: { seconds: 9.9, seed: 25, rms: 0.12, rate: LO_RATE, gen: (n, r) => wind(n, r, 0.8) },
  wheel: { seconds: WHEEL_PERIOD, seed: 26, rms: 0.14, fade: 0.05, gen: (n, r) => wheel(n, r, WHEEL_PERIOD) },
  hum: { seconds: 8, seed: 27, rms: 0.07, fade: 0.02, rate: LO_RATE, gen: (n, r) => hum(n, r) },
  sparks: { seconds: 6.3, seed: 28, rms: 0.015, gen: (n, r) => sparks(n, r) },
  iceWind: { seconds: 8.7, seed: 29, rms: 0.12, rate: LO_RATE, gen: (n, r) => iceWind(n, r) },
  iceCrack: { seconds: 12.1, seed: 30, rms: 0.03, gen: (n, r) => cracks(n, r, 2) },
  rumble: { seconds: 7.7, seed: 32, rms: 0.16, rate: LO_RATE, gen: (n, r) => rumble(n, r) },
  magma: { seconds: 6.5, seed: 33, rms: 0.14, rate: LO_RATE, gen: (n, r) => magma(n, r) },
  crackle: { seconds: 5.9, seed: 34, rms: 0.025, gen: (n, r) => crackle(n, r) },
  crystalLow: { seconds: 8, seed: 35, rms: 0.08, fade: 0.02, rate: LO_RATE, gen: (n, r) => crystalLow(n, r) },
  crystalHigh: { seconds: 8, seed: 36, rms: 0.06, fade: 0.05, gen: (n, r) => crystalHigh(n, r) },
  bridge: { seconds: 8, seed: 37, rms: 0.09, fade: 0.02, rate: LO_RATE, gen: (n, r) => bridge(n, r) },
  air: { seconds: 3.1, seed: 38, rms: 0.14, gen: (n, r) => airy(n, r) },
};

/** Renders one finished, seamless, loudness-matched loop. */
export function renderLayer(id: LayerId): Float32Array {
  const d = LAYERS[id];
  const r = rng(d.seed);
  SR = layerRate(id);
  try {
    return finish(loop(d.seconds, (n) => d.gen(n, r), d.fade ?? 0.4), d.rms);
  } finally {
    SR = HI_RATE;
  }
}

export const layerRate = (id: LayerId) => LAYERS[id].rate ?? HI_RATE;
