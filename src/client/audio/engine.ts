/**
 * FRACTURE spatial audio engine (Web Audio + three.js PositionalAudio).
 *
 * 1. Settings: volumes per group, mute, persistence callbacks.
 * 2. Lifecycle: the AudioContext exists only after a player gesture; it suspends when hidden or muted.
 * 3. Buses: env / mech / magic / interact / ui / complete / atmos → master → limiter → speakers.
 * 4. Listener: an "ear" between the orbit target and the camera, facing where the camera faces.
 * 5. Emitters: per island (body + machinery/magic anchor) and per wet link or quantum bridge; layers
 *    follow the simulation; distant, quiet or excess voices are virtualised (stopped, resumed in phase).
 * 6. Per-tick mixing: duplicate normalisation, focus, occlusion and air absorption (throttled).
 * 7. One-shots: tactile, material-tinted interaction cues and chain-reaction cues.
 *
 * Audio only reads game state; nothing here can change a puzzle outcome. Every public method is a
 * no-op until audio is unlocked, and fails silently, so the game plays the same with sound off.
 */
import * as THREE from 'three';
import type { GeneratedPuzzle, IslandType, Link, Resource, SimResult } from '../../shared/engine/types';
import {
  BUS_GROUP, FX_LAYERS, MATERIAL, REF_DISTANCE, ROLLOFF, airCutoff, distanceGain, duplicateGain, earPosition,
  islandMix, linkKey, linkMix, occluded, pan, transition, type Bus, type LayerMix, type Transition, type V3, type VolumeKey,
} from './profiles';
import { LAYERS, atmosphere, bellShot, layerRate, melt, renderLayer, type LayerId } from './synth';

// ── 1. Settings ─────────────────────────────────────────────────────────────
export type AudioSettings = Record<VolumeKey, number> & { muted: boolean };
export const DEFAULT_SETTINGS: AudioSettings = { master: 0.8, env: 0.8, interact: 0.75, effects: 0.7, atmos: 0.3, muted: false };

export interface AudioWorld {
  scene: THREE.Scene;
  camera: THREE.Camera & { zoom?: number };
  controls: { target: THREE.Vector3 };
  view(id: string): { root: THREE.Object3D; body: THREE.Object3D } | undefined;
}

type Layer = { id: LayerId; gain: GainNode; src: AudioBufferSourceNode | null; target: number; silentSince: number; virtual: boolean; rate: number };
type Emitter = {
  key: string;
  island: string | null;
  type: IslandType | null;
  anchor: THREE.Object3D;
  pa: THREE.PositionalAudio;
  input: GainNode;
  lp: BiquadFilterNode;
  bus: Bus;
  layers: Map<LayerId, Layer>;
  norm: number;
  occl: boolean;
  est: number;
  dist: number;
  dying: number | null;
  link?: Link;
};

const MAX_VOICES = 28;
const AUDIBLE = 0.0015;
const BUSES: Bus[] = ['env', 'mech', 'magic', 'interact', 'ui', 'complete', 'atmos'];
const NOTE = (n: number) => 440 * Math.pow(2, n / 12);

export class SpatialAudio {
  settings: AudioSettings;
  private save: (s: AudioSettings) => void;
  // ── 2. Lifecycle state
  private ctx: AudioContext | null = null;
  private unsupported = false;
  private hidden = false;
  private scene: 'menu' | 'play' = 'menu';
  // ── 3. Buses
  private master!: GainNode;
  /** Taps the limiter output (not connected onward) so tests can measure the real output peak. */
  private meter: AnalyserNode | null = null;
  private bus = {} as Record<Bus, GainNode>;
  private duck = 1;
  // ── 4. Listener
  private listener: THREE.AudioListener | null = null;
  private ear = new THREE.Object3D();
  private right = new THREE.Vector3();
  // ── 5. Emitters and buffers
  private world: AudioWorld | null = null;
  private puzzle: GeneratedPuzzle | null = null;
  private sim: SimResult | null = null;
  private emitters = new Map<string, Emitter>();
  private buffers = new Map<LayerId, AudioBuffer>();
  private queue: LayerId[] = [];
  private pumping = false;
  private noiseBuf: AudioBuffer | null = null;
  private shots: { melt?: AudioBuffer; bell?: AudioBuffer } = {};
  private atmos: AudioBufferSourceNode | null = null;
  private focusId: string | null = null;
  private carry: { id: string; last: THREE.Vector3; air: Layer | null; speed: number } | null = null;
  private tickAt = 0;
  private occlAt = 0;
  private nodes = 0;
  private last = new Map<string, number>();
  /** How many times each cue played (tests and the debug overlay read this). */
  readonly counts: Record<string, number> = {};

  constructor(settings: Partial<AudioSettings>, save: (s: AudioSettings) => void) {
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    this.save = save;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => this.setHidden(document.visibilityState === 'hidden'));
      window.addEventListener('pagehide', () => this.setHidden(true));
      window.addEventListener('pageshow', () => this.setHidden(document.visibilityState === 'hidden'));
    }
  }

  /** Call from a real user gesture (tap, click, key). Creates the single AudioContext the game uses. */
  unlock() {
    if (this.ctx || this.unsupported) return void this.applyState();
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) {
        this.unsupported = true;
        return;
      }
      const ctx = new AC({ latencyHint: 'interactive' });
      this.ctx = ctx;
      THREE.AudioContext.setContext(ctx);
      this.listener = new THREE.AudioListener();
      this.listener.gain.disconnect(); // our buses feed the master chain directly
      this.ear.add(this.listener);
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -12;
      limiter.knee.value = 8;
      limiter.ratio.value = 10;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.25;
      this.master = ctx.createGain();
      this.master.connect(limiter).connect(ctx.destination);
      this.meter = ctx.createAnalyser();
      this.meter.fftSize = 2048;
      limiter.connect(this.meter);
      for (const b of BUSES) {
        this.bus[b] = ctx.createGain();
        this.bus[b].connect(this.master);
      }
      const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = nb.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = nb;
      this.applyVolumes(0);
      this.applyState();
      if (this.world && this.puzzle) this.rebuild();
      this.want('air');
      window.setTimeout(() => this.startAtmosphere(), 400);
    } catch {
      this.unsupported = true;
      this.ctx = null;
    }
  }

  private setHidden(h: boolean) {
    this.hidden = h;
    this.applyState();
  }

  /** Suspended while hidden or muted (no CPU), running otherwise. */
  private applyState() {
    const c = this.ctx;
    if (!c) return;
    const run = !this.hidden && !this.settings.muted;
    if (run && c.state !== 'running') {
      void c.resume().then(() => this.applyVolumes(0.25)).catch(() => undefined);
    }
    if (!run && c.state === 'running') {
      // Fade to silence before suspending: avoids the click some mobile web views make when audio stops mid-wave.
      this.master.gain.cancelScheduledValues(c.currentTime);
      this.master.gain.setTargetAtTime(0, c.currentTime, 0.01);
      if (this.settings.muted) {
        this.master.gain.value = 0;
        void c.suspend().catch(() => undefined);
      } else window.setTimeout(() => !this.shouldRun() && void c.suspend().catch(() => undefined), 60);
    }
  }

  private shouldRun() {
    return !this.hidden && !this.settings.muted;
  }

  /** Menus keep only the atmosphere; gameplay brings the world in. */
  setScene(s: 'menu' | 'play') {
    this.scene = s;
    this.applyVolumes(0.8);
  }

  set(next: Partial<AudioSettings>) {
    this.settings = { ...this.settings, ...next };
    this.save(this.settings);
    this.applyVolumes(0.05);
    this.applyState();
  }

  private busLevel(b: Bus): number {
    const s = this.settings;
    const scene = this.scene === 'menu' && (b === 'env' || b === 'mech' || b === 'magic') ? 0.15 : 1;
    const atmos = b === 'atmos' ? (this.scene === 'menu' ? 1 : 0.7) : 1;
    const duck = b === 'env' || b === 'mech' || b === 'magic' || b === 'atmos' ? this.duck : 1;
    return s[BUS_GROUP[b]] * scene * atmos * duck;
  }

  private applyVolumes(tau: number) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime;
    const ramp = (p: AudioParam, v: number) => (tau > 0 ? p.setTargetAtTime(v, t, tau / 3) : p.setValueAtTime(v, t));
    if (this.settings.muted) {
      this.master.gain.cancelScheduledValues(0);
      this.master.gain.value = 0; // immediate: the context suspends right after
    } else ramp(this.master.gain, this.settings.master);
    for (const b of BUSES) ramp(this.bus[b].gain, this.busLevel(b));
  }

  /** Briefly lowers the world (completion flourish, reset) and brings it back. */
  private duckFor(level: number, hold: number, back = 1.2) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime;
    for (const b of ['env', 'mech', 'magic', 'atmos'] as Bus[]) {
      const g = this.bus[b].gain;
      const full = this.busLevel(b);
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(full * level, t + 0.25);
      g.setValueAtTime(full * level, t + 0.25 + hold);
      g.linearRampToValueAtTime(full, t + 0.25 + hold + back);
    }
  }

  // ── 5. Buffers (rendered lazily, one per idle slot, only for layers a world uses) ──
  private want(id: LayerId) {
    if (this.buffers.has(id) || this.queue.includes(id)) return;
    this.queue.push(id);
    this.pump();
  }

  private pump() {
    if (this.pumping || !this.ctx) return;
    this.pumping = true;
    const idle = (cb: () => void) => ((window as unknown as { requestIdleCallback?: (f: () => void, o?: object) => void }).requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 16)))(cb, { timeout: 120 });
    const step = () => {
      const id = this.queue.shift();
      const c = this.ctx;
      if (!id || !c) {
        this.pumping = false;
        return;
      }
      try {
        const data = renderLayer(id);
        const buf = c.createBuffer(1, data.length, layerRate(id));
        buf.getChannelData(0).set(data);
        this.buffers.set(id, buf);
        this.tick(true);
      } catch {
        /* a layer that fails to render just stays silent */
      }
      idle(step);
    };
    idle(step);
  }

  private startAtmosphere() {
    const c = this.ctx;
    if (!c || this.atmos) return;
    try {
      const [l, r] = atmosphere();
      const buf = c.createBuffer(2, l.length, 16000);
      buf.getChannelData(0).set(l);
      buf.getChannelData(1).set(r);
      const src = c.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const g = c.createGain();
      g.gain.setValueAtTime(0, c.currentTime);
      g.gain.linearRampToValueAtTime(0.6, c.currentTime + 4);
      src.connect(g).connect(this.bus.atmos);
      src.start();
      this.atmos = src;
    } catch {
      /* atmosphere is optional */
    }
  }

  // ── 5. Emitters ────────────────────────────────────────────────────────────
  /** A new world: drop every old emitter, then build one per island (and its machinery). */
  load(puzzle: GeneratedPuzzle, world: AudioWorld) {
    this.world = world;
    this.puzzle = puzzle;
    this.sim = null;
    this.carry = null;
    if (this.ear.parent !== world.scene) world.scene.add(this.ear);
    if (this.ctx) this.rebuild();
  }

  private rebuild() {
    for (const e of this.emitters.values()) this.dispose(e);
    this.emitters.clear();
    if (!this.puzzle || !this.world) return;
    const counts = new Map<IslandType, number>();
    for (const isl of this.puzzle.islands) counts.set(isl.type, (counts.get(isl.type) ?? 0) + 1);
    for (const isl of this.puzzle.islands) {
      const v = this.world.view(isl.id);
      if (!v) continue;
      const norm = duplicateGain(counts.get(isl.type) ?? 1);
      this.emitters.set(`i:${isl.id}`, this.makeEmitter(`i:${isl.id}`, isl.id, isl.type, this.anchorFor(v.body, isl.type, 'env'), 'env', norm));
      const fx = fxBus(isl.type);
      if (fx) this.emitters.set(`f:${isl.id}`, this.makeEmitter(`f:${isl.id}`, isl.id, isl.type, this.anchorFor(v.body, isl.type, 'fx'), fx, norm));
    }
    if (this.sim) {
      const sim = this.sim;
      this.sim = null;
      this.applySim(sim, new Map(), { instant: true });
    }
  }

  /** Puts the emitter where the sound really comes from: the waterfall's water, the crater, the wheel, the crystal. */
  private anchorFor(body: THREE.Object3D, type: IslandType, ch: 'env' | 'fx'): THREE.Object3D {
    const prefix = ch === 'fx' ? (type === 'watermill' ? 'spin_' : 'glow_') : type === 'waterfall' ? 'water_' : type === 'volcano' ? 'lava_' : type === 'frozen' ? 'ice_' : null;
    const a = new THREE.Object3D();
    a.position.set(0, 3, 0);
    if (prefix) {
      body.updateWorldMatrix(true, true); // parents too: the island root may not have rendered yet
      const box = new THREE.Box3();
      body.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o.name.startsWith(prefix)) box.expandByObject(o);
      });
      if (!box.isEmpty()) a.position.copy(body.worldToLocal(box.getCenter(new THREE.Vector3())));
    }
    body.add(a);
    return a;
  }

  private makeEmitter(key: string, island: string | null, type: IslandType | null, anchor: THREE.Object3D, bus: Bus, norm: number): Emitter {
    const c = this.ctx!;
    const pa = new THREE.PositionalAudio(this.listener!);
    pa.setDistanceModel('inverse');
    pa.setRefDistance(REF_DISTANCE);
    pa.setRolloffFactor(ROLLOFF);
    pa.setMaxDistance(10000);
    pa.panner.panningModel = coarse() ? 'equalpower' : 'HRTF';
    const input = c.createGain();
    input.gain.value = norm;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 12000;
    lp.Q.value = 0.5;
    pa.setNodeSource(input as unknown as AudioBufferSourceNode);
    pa.setFilters([lp]);
    pa.gain.disconnect();
    pa.gain.connect(this.bus[bus]);
    anchor.add(pa);
    this.nodes += 4;
    return { key, island, type, anchor, pa, input, lp, bus, layers: new Map(), norm, occl: false, est: 0, dist: 0, dying: null };
  }

  private dispose(e: Emitter) {
    for (const l of e.layers.values()) this.stopLayer(l, 0);
    for (const l of e.layers.values()) l.gain.disconnect();
    this.nodes -= e.layers.size;
    try {
      e.pa.disconnect();
    } catch {
      /* not connected */
    }
    e.pa.panner.disconnect();
    e.pa.gain.disconnect();
    e.input.disconnect();
    e.lp.disconnect();
    e.anchor.removeFromParent();
    e.pa.removeFromParent();
    this.nodes -= 4;
  }

  private layer(e: Emitter, id: LayerId): Layer {
    let l = e.layers.get(id);
    if (!l) {
      const g = this.ctx!.createGain();
      g.gain.value = 0;
      g.connect(e.input);
      l = { id, gain: g, src: null, target: 0, silentSince: 0, virtual: false, rate: 1 };
      e.layers.set(id, l);
      this.nodes++;
    }
    return l;
  }

  private startLayer(e: Emitter, l: Layer) {
    const c = this.ctx!;
    const buf = this.buffers.get(l.id);
    if (!buf || l.src) return;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = l.rate;
    src.connect(l.gain);
    // Resume where the loop "would be" (per-emitter phase): virtualised voices come back in step, duplicates never phase.
    const phase = hash(e.key + l.id) * LAYERS[l.id].seconds;
    src.start(c.currentTime, (c.currentTime + phase) % buf.duration);
    l.src = src;
    this.nodes++;
  }

  private stopLayer(l: Layer, fade = 0.15) {
    const src = l.src;
    if (!src || !this.ctx) return;
    l.src = null;
    this.nodes--;
    try {
      src.stop(this.ctx.currentTime + fade);
    } catch {
      /* already stopped */
    }
    window.setTimeout(() => src.disconnect(), (fade + 0.1) * 1000);
  }

  private setMix(e: Emitter, mix: LayerMix, delay: number, rise = 0.5, fall = 0.7) {
    const c = this.ctx!;
    const ids = new Set<LayerId>([...e.layers.keys(), ...(Object.keys(mix) as LayerId[])]);
    for (const id of ids) {
      if (FX_LAYERS.has(id) !== e.key.startsWith('f:') && e.key[0] !== 'l') continue;
      const v = mix[id] ?? 0;
      const l = this.layer(e, id);
      if (v > 0) this.want(id);
      if (Math.abs(v - l.target) < 1e-4) continue;
      const tau = v > l.target ? rise : fall;
      l.target = v;
      if (v === 0) l.silentSince = c.currentTime + delay;
      if (!l.virtual) l.gain.gain.setTargetAtTime(v, c.currentTime + delay, tau / 3);
      if (v > 0 && !l.src && !l.virtual) {
        l.gain.gain.setValueAtTime(0, c.currentTime);
        l.gain.gain.setTargetAtTime(v, c.currentTime + delay, tau / 3);
        this.startLayer(e, l);
      }
    }
  }

  // ── Simulation bridge ───────────────────────────────────────────────────────
  /** Follows the deterministic simulation; `delays` staggers islands that just came alive (chain reactions). */
  applySim(sim: SimResult, delays: Map<string, number>, o: { instant?: boolean; undo?: boolean } = {}) {
    const prev = this.sim;
    this.sim = sim;
    if (!this.ctx || !this.puzzle) return;
    try {
      for (const isl of this.puzzle.islands) {
        const st = sim.islands[isl.id];
        const d = delays.get(isl.id) ?? 0;
        const mix = islandMix(isl.type, st);
        const slowFill = isl.type === 'desert' ? 1.8 : 0.6;
        for (const k of [`i:${isl.id}`, `f:${isl.id}`]) {
          const e = this.emitters.get(k);
          if (e) this.setMix(e, mix, d, o.instant ? 0.05 : slowFill, o.instant ? 0.05 : 0.8);
        }
        if (prev && !o.instant && !o.undo) {
          const tr = transition(isl.type, prev.islands[isl.id], st);
          if (tr) this.onTransition(isl.id, isl.type, tr, d);
        }
      }
      this.syncLinks(sim, delays, !!o.instant);
    } catch {
      /* audio never breaks gameplay */
    }
  }

  private syncLinks(sim: SimResult, delays: Map<string, number>, instant: boolean) {
    const live = new Set<string>();
    for (const l of sim.links) {
      const mix = linkMix(l);
      if (!Object.keys(mix).length) continue;
      const key = `l:${linkKey(l)}`;
      live.add(key);
      let e = this.emitters.get(key);
      if (!e) {
        const anchor = new THREE.Object3D();
        this.world!.scene.add(anchor);
        e = this.makeEmitter(key, null, null, anchor, l.kind === 'bridge' ? 'magic' : 'env', 1);
        e.link = l;
        this.emitters.set(key, e);
        this.placeLink(e);
        if (l.kind === 'bridge' && !instant) this.bridgePulse(e.anchor.position, delays.get(l.to) ?? 0);
      }
      e.link = l;
      e.dying = null;
      this.setMix(e, mix, delays.get(l.to) ?? 0, instant ? 0.05 : 0.6, 0.8);
    }
    for (const [key, e] of this.emitters) {
      if (key[0] !== 'l' || live.has(key) || e.dying !== null) continue;
      this.setMix(e, {}, 0, 0.5, 0.8); // an interrupted channel or bridge fades out naturally
      e.dying = this.ctx!.currentTime + 1.6;
    }
  }

  private placeLink(e: Emitter) {
    const l = e.link;
    const a = l && this.world?.view(l.from)?.root.position;
    const b = l && this.world?.view(l.to)?.root.position;
    if (a && b) e.anchor.position.set((a.x + b.x) / 2, (a.y + b.y) / 2 + 2.5, (a.z + b.z) / 2);
  }

  private onTransition(id: string, type: IslandType, tr: Transition, delay: number) {
    const at = this.posOf(id);
    const mill = this.emitters.get(`f:${id}`)?.layers.get('wheel');
    switch (tr) {
      case 'thaw':
        return this.buffer('melt', at, delay, 0.55);
      case 'freeze':
        this.noise({ dur: 0.06, gain: 0.25, type: 'highpass', f: 1400, at, delay });
        return this.tone({ f: 80, f1: 55, dur: 0.3, gain: 0.25, at, delay });
      case 'mill-start':
        if (mill) this.spin(mill, 0.6, 1, delay, 1.2);
        this.tone({ f: 160, f1: 130, dur: 0.16, gain: 0.35, at, delay, bus: 'mech' });
        return this.noise({ dur: 0.4, gain: 0.12, type: 'bandpass', f: 700, q: 6, at, delay: delay + 0.05, bus: 'mech' });
      case 'mill-stop':
        if (mill) this.spin(mill, 1, 0.55, 0, 1.6); // the wheel winds down as it fades
        return;
      case 'crystal-on':
        [1318.5, 1760, 2637].forEach((f, i) => this.tone({ f, dur: 0.7, gain: 0.07, at, delay: delay + i * 0.07, bus: 'magic', attack: 0.02 }));
        return this.noise({ dur: 0.5, gain: 0.05, type: 'bandpass', f: 1500, f1: 5000, q: 2, at, delay, bus: 'magic' });
      case 'crystal-off':
        return this.tone({ f: 880, f1: 660, dur: 0.5, gain: 0.04, at, delay, bus: 'magic' });
      case 'village-bell':
        this.restoreChord(type, at, delay);
        return this.buffer('bell', at, delay + 0.4, 0.4);
      case 'power-on':
        this.tone({ f: 120, dur: 0.35, gain: 0.12, at, delay, bus: 'mech', attack: 0.08 });
        this.tone({ f: 240, dur: 0.3, gain: 0.06, at, delay, bus: 'mech', attack: 0.08 });
        return this.noise({ dur: 0.03, gain: 0.08, type: 'highpass', f: 3000, at, delay, bus: 'mech' });
      case 'restore':
        return this.restoreChord(type, at, delay);
      case 'fade':
        return this.tone({ f: 220, f1: 180, dur: 0.4, gain: 0.03, at, delay });
    }
  }

  private spin(l: Layer, from: number, to: number, delay: number, dur: number) {
    const c = this.ctx!;
    l.rate = to;
    const p = l.src?.playbackRate;
    if (!p) return;
    p.cancelScheduledValues(c.currentTime);
    p.setValueAtTime(from, c.currentTime + delay);
    p.linearRampToValueAtTime(to, c.currentTime + delay + dur);
  }

  private restoreChord(type: IslandType, at: V3 | null, delay: number) {
    const root = { forest: 7, waterfall: 2, village: 0, desert: 9, farmland: 5, watermill: 4, frozen: 11, volcano: -3, crystal: 14 }[type];
    for (const [i, s] of [0, 4, 7].entries()) this.tone({ f: NOTE(root + s - 9), dur: 1, gain: 0.045, at, delay: delay + i * 0.06, attack: 0.15 });
  }

  /** Links that just appeared: a resource-specific confirmation, in a soft motif that climbs along the chain. */
  connected(keys: string[]) {
    if (!this.ctx || !this.sim) return;
    keys.forEach((key, i) => {
      const [from, to, res, kind] = key.split('>');
      const l = this.sim!.links.find((x) => x.from === from && x.to === to && x.res === res && x.kind === kind);
      if (!l || l.stalled || l.amount <= 0) return;
      const a = this.posOf(from!);
      const b = this.posOf(to!);
      const at = a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 } : null;
      this.connectCue(res as Resource, at, 0.14 + i * 0.11, i);
    });
  }

  private connectCue(res: Resource, at: V3 | null, delay: number, i: number) {
    this.count('connect');
    const o = { at, delay, bus: 'interact' as Bus };
    switch (res) {
      case 'water':
        this.noise({ ...o, dur: 0.5, gain: 0.12, type: 'bandpass', f: 600, f1: 1600, q: 1.2, attack: 0.05 });
        for (let k = 0; k < 3; k++) this.tone({ ...o, f: 520 + k * 140, f1: 800 + k * 160, dur: 0.05, gain: 0.07, delay: delay + 0.05 + k * 0.06 });
        break;
      case 'heat':
        this.tone({ ...o, f: 90, f1: 130, dur: 0.45, gain: 0.22, attack: 0.12 });
        this.noise({ ...o, dur: 0.4, gain: 0.1, type: 'lowpass', f: 500, attack: 0.1 });
        break;
      case 'electricity':
        this.tone({ ...o, f: 330, dur: 0.18, gain: 0.03, type: 'square' });
        this.tone({ ...o, f: 660, dur: 0.22, gain: 0.06 });
        this.noise({ ...o, dur: 0.05, gain: 0.06, type: 'highpass', f: 3000 });
        break;
      case 'food':
        this.tone({ ...o, f: 523.25, dur: 0.3, gain: 0.1, type: 'triangle' });
        this.tone({ ...o, f: 659.25, dur: 0.3, gain: 0.08, type: 'triangle', delay: delay + 0.08 });
        break;
      case 'crystal':
        this.tone({ ...o, f: 1318.5, dur: 0.6, gain: 0.06 });
        this.tone({ ...o, f: 1760, dur: 0.6, gain: 0.04, delay: delay + 0.05 });
        break;
      case 'timber':
        this.tone({ ...o, f: 300, f1: 280, dur: 0.1, gain: 0.15, type: 'triangle' });
        this.noise({ ...o, dur: 0.03, gain: 0.1, type: 'bandpass', f: 900 });
        break;
      case 'minerals':
        this.tone({ ...o, f: 1200, dur: 0.06, gain: 0.08 });
        this.noise({ ...o, dur: 0.02, gain: 0.1, type: 'highpass', f: 3000 });
        break;
      case 'prosperity':
        [392, 493.88, 587.33].forEach((f) => this.tone({ ...o, f, dur: 0.5, gain: 0.04 }));
        break;
    }
    const scale = [0, 2, 4, 7, 9];
    this.tone({ ...o, f: NOTE(3 + scale[i % 5]! + 12 * Math.floor(i / 5)), dur: 0.35, gain: 0.04 });
  }

  private bridgePulse(at: V3, delay: number) {
    this.tone({ f: 330, f1: 660, dur: 0.35, gain: 0.12, at, delay, bus: 'magic' });
    this.noise({ dur: 0.3, gain: 0.06, type: 'bandpass', f: 2000, q: 2, at, delay, bus: 'magic' });
  }

  // ── 6. Per-frame listener and throttled mixing ──────────────────────────────
  /** Every render frame: move the ear with the camera; every 200 ms: mix, virtualise, occlude. */
  frame() {
    const w = this.world;
    if (!w || !this.ctx || this.ctx.state !== 'running') return;
    try {
      const cam = w.camera;
      const ep = earPosition(cam.position, w.controls.target, (cam as THREE.OrthographicCamera).isOrthographicCamera ? (cam.zoom ?? 1) : 1);
      this.ear.position.set(ep.x, ep.y, ep.z);
      this.ear.quaternion.copy(cam.quaternion);
      this.right.set(1, 0, 0).applyQuaternion(cam.quaternion);
      for (const e of this.emitters.values()) if (e.link) this.placeLink(e);
      this.dragAir();
      const now = performance.now();
      if (now - this.tickAt > 200) this.tick(false);
    } catch {
      /* never break the render loop */
    }
  }

  private tick(force: boolean) {
    const c = this.ctx;
    if (!c || !this.world) return;
    const now = performance.now();
    this.tickAt = now;
    const doOccl = now - this.occlAt > 400;
    if (doOccl) this.occlAt = now;
    const ear = this.ear.position;
    const blockers = doOccl ? this.blockers() : [];
    const p = new THREE.Vector3();
    const voices: { e: Emitter; l: Layer; est: number }[] = [];
    for (const [key, e] of this.emitters) {
      if (e.dying !== null && c.currentTime > e.dying) {
        this.dispose(e);
        this.emitters.delete(key);
        continue;
      }
      e.anchor.getWorldPosition(p);
      e.dist = p.distanceTo(ear);
      if (doOccl) e.occl = occluded(ear, p, blockers.filter((b) => b.id !== e.island));
      const focus = e.island && e.island === this.focusId ? 1.25 : 1;
      const occl = e.occl ? 0.72 : 1;
      e.est = distanceGain(e.dist) * e.norm * focus * occl * this.busLevel(e.bus);
      e.input.gain.setTargetAtTime(e.norm * focus * occl, c.currentTime, 0.12);
      e.lp.frequency.setTargetAtTime(airCutoff(e.dist) * (e.occl ? 0.35 : 1), c.currentTime, 0.12);
      for (const l of e.layers.values()) {
        if (l.target > 0) voices.push({ e, l, est: l.target * e.est });
        else if (l.src && c.currentTime - l.silentSince > 2.5) this.stopLayer(l, 0.05);
      }
    }
    // Voice limiting: the loudest MAX_VOICES audible layers play; the rest are virtual (stopped, resumed in phase).
    voices.sort((a, b) => b.est - a.est);
    voices.forEach((v, i) => {
      const keep = i < MAX_VOICES && v.est > AUDIBLE;
      if (keep && (v.l.virtual || !v.l.src)) {
        v.l.virtual = false;
        if (!this.buffers.has(v.l.id)) return this.want(v.l.id);
        if (!v.l.src) {
          v.l.gain.gain.setValueAtTime(0, c.currentTime);
          v.l.gain.gain.setTargetAtTime(v.l.target, c.currentTime, 0.2);
          this.startLayer(v.e, v.l);
        }
      } else if (!keep && !v.l.virtual) {
        v.l.virtual = true;
        v.l.gain.gain.setTargetAtTime(0, c.currentTime, 0.1);
        this.stopLayer(v.l, 0.4);
      }
    });
    void force;
  }

  private blockers() {
    const out: { id: string; c: V3; r: number }[] = [];
    if (!this.puzzle || !this.world) return out;
    for (const isl of this.puzzle.islands) {
      const v = this.world.view(isl.id);
      if (!v?.root.visible) continue;
      const q = v.root.position;
      out.push({ id: isl.id, c: { x: q.x, y: q.y + 2.5, z: q.z }, r: 5 });
    }
    return out;
  }

  focus(id: string | null) {
    this.focusId = id;
  }

  // ── 7. Interaction one-shots ─────────────────────────────────────────────────
  private count(name: string) {
    this.counts[name] = (this.counts[name] ?? 0) + 1;
  }

  /** Rate limit for cues that could otherwise stack up (invalid, selection). */
  private gate(name: string, ms: number): boolean {
    const now = performance.now();
    if (now - (this.last.get(name) ?? -1e9) < ms) return false;
    this.last.set(name, now);
    return true;
  }

  private typeOf(id: string): IslandType {
    return this.puzzle?.islands.find((i) => i.id === id)?.type ?? 'village';
  }

  private posOf(id: string): V3 | null {
    const v = this.world?.view(id);
    if (!v) return null;
    const p = v.root.position;
    return { x: p.x, y: p.y + 3, z: p.z };
  }

  /** Output node for a one-shot: a cheap equal-power panner at the island (gentler rolloff), or the bus directly. */
  private out(bus: Bus, at: V3 | null, life: number): AudioNode {
    const c = this.ctx!;
    if (!at) return this.bus[bus];
    const p = c.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = REF_DISTANCE * 1.5;
    p.rolloffFactor = 0.6;
    p.positionX.value = at.x;
    p.positionY.value = at.y;
    p.positionZ.value = at.z;
    p.connect(this.bus[bus]);
    window.setTimeout(() => p.disconnect(), (life + 0.5) * 1000);
    return p;
  }

  private tone(o: { f: number; f1?: number; dur: number; gain: number; type?: OscillatorType; delay?: number; attack?: number; at?: V3 | null; bus?: Bus }) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const t = c.currentTime + (o.delay ?? 0);
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + o.dur);
    const a = o.attack ?? 0.006;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.gain, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a + 0.01, o.dur));
    osc.connect(g).connect(this.out(o.bus ?? 'interact', o.at ?? null, (o.delay ?? 0) + o.dur));
    osc.start(t);
    osc.stop(t + o.dur + 0.05);
    osc.onended = () => g.disconnect();
  }

  private noise(o: { dur: number; gain: number; type: BiquadFilterType; f: number; f1?: number; q?: number; delay?: number; attack?: number; at?: V3 | null; bus?: Bus }) {
    const c = this.ctx;
    if (!c || c.state !== 'running' || !this.noiseBuf) return;
    const t = c.currentTime + (o.delay ?? 0);
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const flt = c.createBiquadFilter();
    flt.type = o.type;
    flt.frequency.setValueAtTime(o.f, t);
    if (o.f1) flt.frequency.exponentialRampToValueAtTime(o.f1, t + o.dur);
    flt.Q.value = o.q ?? 1;
    const g = c.createGain();
    const a = o.attack ?? 0.004;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.gain, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a + 0.01, o.dur));
    src.connect(flt).connect(g).connect(this.out(o.bus ?? 'interact', o.at ?? null, (o.delay ?? 0) + o.dur));
    src.start(t, Math.random() * 1.5);
    src.stop(t + o.dur + 0.05);
    src.onended = () => g.disconnect();
  }

  private buffer(kind: 'melt' | 'bell', at: V3 | null, delay: number, gain: number) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    let buf = this.shots[kind];
    if (!buf) {
      const data = kind === 'melt' ? melt() : bellShot();
      buf = c.createBuffer(1, data.length, 32000);
      buf.getChannelData(0).set(data);
      this.shots[kind] = buf;
    }
    this.count(kind);
    const src = c.createBufferSource();
    src.buffer = buf;
    const g = c.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.out('env', at, delay + buf.duration));
    src.start(c.currentTime + delay);
    src.onended = () => g.disconnect();
  }

  select(id: string) {
    if (!this.ctx || !this.gate('select', 60)) return;
    this.count('select');
    const m = MATERIAL[this.typeOf(id)];
    const at = this.posOf(id);
    this.noise({ dur: 0.025, gain: 0.22, type: 'bandpass', f: m.click, q: 2, at });
    this.tone({ f: m.click * 0.5, dur: 0.04, gain: 0.05, type: 'triangle', at });
    if (m.ring) this.tone({ f: m.click * 0.9, dur: 0.3, gain: 0.04 * m.ring, at });
  }

  /** Island lifted off the board: an airy rise and stone letting go; air keeps rushing while it moves. */
  pickup(id: string) {
    if (!this.ctx) return;
    this.count('pickup');
    const m = MATERIAL[this.typeOf(id)];
    const at = this.posOf(id);
    this.noise({ dur: 0.38, gain: 0.16, type: 'bandpass', f: 400, f1: 1800, q: 0.8, attack: 0.08, at });
    this.noise({ dur: 0.08, gain: 0.2 * (0.4 + m.grit), type: 'lowpass', f: m.click * 0.6, at });
    this.tone({ f: m.body * 1.2, f1: m.body * 1.5, dur: 0.14, gain: 0.1, at });
    const v = this.world?.view(id);
    this.carry = { id, last: v ? v.root.position.clone() : new THREE.Vector3(), air: null, speed: 0 };
    if (this.buffers.has('air')) {
      const c = this.ctx;
      const g = c.createGain();
      g.gain.value = 0;
      g.connect(this.bus.interact);
      const l: Layer = { id: 'air', gain: g, src: null, target: 0, silentSince: 0, virtual: false, rate: 1 };
      const src = c.createBufferSource();
      src.buffer = this.buffers.get('air')!;
      src.loop = true;
      src.connect(g);
      src.start();
      l.src = src;
      this.carry.air = l;
    }
  }

  /** Whoosh under the carried island follows its speed, and stops the moment it is let go. */
  private dragAir() {
    const k = this.carry;
    const c = this.ctx;
    if (!k || !c) return;
    const v = this.world?.view(k.id);
    if (!v) return;
    const moved = v.root.position.distanceTo(k.last);
    k.last.copy(v.root.position);
    k.speed = k.speed * 0.8 + moved * 60 * 0.2;
    k.air?.gain.gain.setTargetAtTime(Math.min(0.35, k.speed * 0.01), c.currentTime, 0.08);
  }

  /** Let go: `landed` means a valid move follows (its snap sounds then); otherwise the island floats home. */
  drop(landed: boolean) {
    const k = this.carry;
    this.carry = null;
    if (k?.air?.src && this.ctx) {
      k.air.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      const src = k.air.src;
      const g = k.air.gain;
      src.stop(this.ctx.currentTime + 0.25);
      src.onended = () => (src.disconnect(), g.disconnect());
    }
    if (!landed && k) {
      this.count('return');
      const m = MATERIAL[this.typeOf(k.id)];
      this.tone({ f: m.body * 1.3, f1: m.body, dur: 0.18, gain: 0.12, at: this.posOf(k.id), delay: 0.2 });
    }
  }

  /** The island locks into its new slot: a low tactile thump, tinted by its material. */
  snap(id: string) {
    if (!this.ctx) return;
    this.count('snap');
    const m = MATERIAL[this.typeOf(id)];
    const at = this.posOf(id);
    const d = 0.14; // arrives with the landing squash
    this.tone({ f: m.body, f1: m.body * 0.55, dur: 0.18, gain: 0.42, at, delay: d });
    this.noise({ dur: 0.05, gain: 0.22, type: 'lowpass', f: m.click * 0.5, at, delay: d });
    this.noise({ dur: 0.012, gain: 0.12, type: 'highpass', f: 2500, at, delay: d });
    if (m.wet) this.noise({ dur: 0.25, gain: 0.07, type: 'bandpass', f: 1300, at, delay: d + 0.02 });
    if (m.ring) this.tone({ f: m.click * 0.8, dur: 0.45, gain: 0.05 * m.ring, at, delay: d });
  }

  /** A quarter turn: stone grinding while it turns (≈0.25 s, like the animation), then a lock click. */
  rotate(id: string) {
    if (!this.ctx) return;
    this.count('rotate');
    const m = MATERIAL[this.typeOf(id)];
    const at = this.posOf(id);
    this.noise({ dur: 0.26, gain: 0.2 * (0.5 + m.grit), type: 'bandpass', f: m.click * 0.45, f1: m.click * 0.6, q: 3, attack: 0.03, at });
    this.tone({ f: m.body * 2, dur: 0.2, gain: 0.035, type: 'triangle', at });
    this.count('lock');
    this.noise({ dur: 0.015, gain: 0.18, type: 'highpass', f: 2000, at, delay: 0.24 });
    this.tone({ f: m.body * 1.6, dur: 0.08, gain: 0.18, at, delay: 0.24 });
  }

  invalid() {
    if (!this.ctx || !this.gate('invalid', 350)) return;
    this.count('invalid');
    this.tone({ f: 140, f1: 120, dur: 0.12, gain: 0.22 });
    this.noise({ dur: 0.06, gain: 0.25, type: 'lowpass', f: 260 });
  }

  undo() {
    if (!this.ctx) return;
    this.count('undo');
    this.noise({ dur: 0.3, gain: 0.13, type: 'bandpass', f: 1600, f1: 400, q: 1, attack: 0.2 });
    this.tone({ f: 600, f1: 400, dur: 0.2, gain: 0.04, delay: 0.05 });
  }

  redo() {
    if (!this.ctx) return;
    this.count('redo');
    this.noise({ dur: 0.22, gain: 0.11, type: 'bandpass', f: 400, f1: 1600, q: 1, attack: 0.02 });
    this.tone({ f: 400, f1: 600, dur: 0.18, gain: 0.04 });
  }

  /** The world exhales before restarting: ambience dips, a soft low swoosh. */
  reset() {
    if (!this.ctx) return;
    this.count('reset');
    this.duckFor(0.1, 0.4, 1.5);
    this.noise({ dur: 1.2, gain: 0.14, type: 'lowpass', f: 1200, f1: 300, attack: 0.3, bus: 'ui' });
    this.tone({ f: 110, dur: 1.2, gain: 0.05, attack: 0.4, bus: 'ui' });
  }

  hint() {
    if (!this.ctx) return;
    this.count('hint');
    this.tone({ f: 1046.5, dur: 0.7, gain: 0.07, bus: 'ui' });
    this.tone({ f: 1568, dur: 0.6, gain: 0.05, delay: 0.09, bus: 'ui' });
    this.noise({ dur: 0.4, gain: 0.02, type: 'highpass', f: 5000, bus: 'ui' });
  }

  /** A fragment placed from the builder palette. */
  place(id: string | null) {
    if (!this.ctx) return;
    if (id) return this.snap(id);
    this.tone({ f: 140, f1: 80, dur: 0.18, gain: 0.35 });
  }

  // ── Parallel realities ────────────────────────────────────────────────
  /**
   * Crossing into another reality: a filtered whoosh whose pitch is that reality's signature (the spatial
   * mix itself crossfades as the listener glides with the camera, since every island emits from its own place).
   */
  reality(law: string) {
    if (!this.ctx || !this.gate('reality', 250)) return;
    this.count('reality');
    const f = REALITY_PITCH[law] ?? 220;
    this.noise({ dur: 0.7, gain: 0.12, type: 'bandpass', f: f * 6, f1: f * 2, q: 2, attack: 0.15, bus: 'ui' });
    this.tone({ f, f1: f * 1.5, dur: 0.6, gain: 0.05, type: 'triangle', attack: 0.1, bus: 'ui' });
    this.tone({ f: f * 2, dur: 0.5, gain: 0.025, delay: 0.12, bus: 'ui' });
  }

  /** One recognisable cue per reality power. */
  power(kind: 'gravity' | 'phase' | 'link' | 'thermal' | 'rewind') {
    if (!this.ctx) return;
    this.count(`power:${kind}`);
    if (kind === 'gravity') {
      this.tone({ f: 90, f1: 360, dur: 0.6, gain: 0.12, type: 'sawtooth', attack: 0.05, bus: 'magic' });
      this.noise({ dur: 0.6, gain: 0.1, type: 'lowpass', f: 300, f1: 2400, bus: 'magic' });
    } else if (kind === 'phase') {
      this.tone({ f: 880, f1: 220, dur: 0.4, gain: 0.07, bus: 'magic' });
      this.tone({ f: 330, f1: 1320, dur: 0.4, gain: 0.05, delay: 0.2, bus: 'magic' });
    } else if (kind === 'link') {
      [1318.5, 1568, 2093].forEach((f, i) => this.tone({ f, dur: 0.5, gain: 0.04, delay: i * 0.06, bus: 'magic' }));
    } else if (kind === 'thermal') {
      this.noise({ dur: 0.9, gain: 0.12, type: 'highpass', f: 6000, f1: 2500, attack: 0.05, bus: 'magic' });
      this.tone({ f: 660, f1: 440, dur: 0.8, gain: 0.04, bus: 'magic' });
    } else {
      this.noise({ dur: 0.8, gain: 0.1, type: 'bandpass', f: 400, f1: 2400, q: 1.5, attack: 0.5, bus: 'magic' });
      [784, 659.25, 523.25].forEach((f, i) => this.tone({ f, dur: 0.3, gain: 0.05, delay: i * 0.12, bus: 'magic' }));
    }
  }

  /** A secret discovery: a slow bell chord. */
  discovery() {
    if (!this.ctx) return;
    this.count('discovery');
    [392, 493.88, 587.33, 783.99].forEach((f, i) => this.tone({ f, dur: 1.6, gain: 0.05, type: 'sine', delay: i * 0.18, attack: 0.05, bus: 'complete' }));
  }

  achievement(stars: number) {
    if (!this.ctx) return;
    this.count('achievement');
    [523.25, 659.25, 783.99].slice(0, Math.max(1, stars)).forEach((f, i) => this.tone({ f, dur: 0.35, gain: 0.08, type: 'triangle', delay: 0.9 + i * 0.11, bus: 'complete' }));
  }

  streak() {
    if (!this.ctx) return;
    this.count('streak');
    [392, 493.88, 587.33, 783.99, 987.77].forEach((f, i) => this.tone({ f, dur: 0.45, gain: 0.05, type: 'triangle', delay: 1.1 + i * 0.09, bus: 'complete' }));
    this.noise({ dur: 0.6, gain: 0.02, type: 'highpass', f: 6000, delay: 1.5, bus: 'complete' });
  }

  fragment(type: IslandType) {
    if (!this.ctx) return;
    this.count('fragment');
    const m = MATERIAL[type];
    this.tone({ f: m.click * 0.5, dur: 0.9, gain: 0.07, delay: 1.6, bus: 'complete' });
    this.tone({ f: m.click * 0.5 * 2.76, dur: 0.6, gain: 0.025, delay: 1.6, bus: 'complete' });
    this.noise({ dur: 0.5, gain: 0.05, type: 'bandpass', f: 500, f1: 3000, q: 1.5, delay: 1.5, bus: 'complete' });
  }

  /** World restored: a short original flourish over a soft chord; the ambience stays underneath. */
  complete() {
    if (!this.ctx || !this.gate('complete', 1500)) return;
    this.count('complete');
    this.duckFor(0.65, 2.2, 1.5);
    [587.33, 739.99, 880, 1174.66].forEach((f, i) => this.tone({ f, dur: 0.9, gain: 0.09, type: 'triangle', delay: i * 0.12, bus: 'complete' }));
    [293.66, 369.99, 440, 554.37].forEach((f) => this.tone({ f, dur: 2.4, gain: 0.035, delay: 0.5, attack: 0.3, bus: 'complete' }));
    this.noise({ dur: 0.8, gain: 0.03, type: 'highpass', f: 6000, delay: 0.45, bus: 'complete' });
  }

  // ── Debug / tests ─────────────────────────────────────────────────────────────
  /** Peak absolute sample of the last ~43 ms of final output (after the limiter). */
  peak(): number {
    if (!this.meter) return 0;
    const d = new Float32Array(this.meter.fftSize);
    this.meter.getFloatTimeDomainData(d);
    let p = 0;
    for (const v of d) p = Math.max(p, Math.abs(v));
    return p;
  }

  debug() {
    const c = this.ctx;
    const ear = this.ear.position;
    const p = new THREE.Vector3();
    return {
      state: this.unsupported ? 'unsupported' : c ? c.state : 'locked',
      muted: this.settings.muted,
      scene: this.scene,
      settings: { ...this.settings },
      buses: c ? Object.fromEntries(BUSES.map((b) => [b, +this.busLevel(b).toFixed(3)])) : {},
      master: c ? +this.master.gain.value.toFixed(3) : 0,
      ear: { x: ear.x, y: ear.y, z: ear.z },
      buffers: this.buffers.size,
      nodes: this.nodes,
      voices: [...this.emitters.values()].reduce((n, e) => n + [...e.layers.values()].filter((l) => l.src).length, 0),
      counts: { ...this.counts },
      emitters: [...this.emitters.values()].map((e) => {
        e.anchor.getWorldPosition(p);
        return {
          key: e.key,
          type: e.type,
          bus: e.bus,
          dist: +e.dist.toFixed(2),
          gain: +(distanceGain(p.distanceTo(ear)) * e.norm).toFixed(4),
          est: +e.est.toFixed(4),
          pan: +pan(ear, this.right, p).toFixed(3),
          occluded: e.occl,
          norm: +e.norm.toFixed(3),
          root: e.island ? (({ x, z }) => ({ x: +x.toFixed(2), z: +z.toFixed(2) }))(this.world?.view(e.island)?.root.position ?? { x: 0, z: 0 }) : null,
          y: +p.y.toFixed(2),
          pos: { x: +p.x.toFixed(2), z: +p.z.toFixed(2) },
          layers: Object.fromEntries([...e.layers.values()].filter((l) => l.target > 0).map((l) => [l.id, +l.target.toFixed(3)])),
        };
      }),
    };
  }
}

/** Second channel per island for machinery or magic. */
function fxBus(type: IslandType): Bus | null {
  if (type === 'watermill' || type === 'village') return 'mech';
  if (type === 'crystal' || type === 'frozen') return 'magic';
  return null;
}

const coarse = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

/** Each reality's signature pitch (Hz) for crossings. */
const REALITY_PITCH: Record<string, number> = { prime: 220, inverse: 277.18, cryo: 329.63, infernal: 146.83, quantum: 369.99, temporal: 196, eclipse: 164.81 };

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

