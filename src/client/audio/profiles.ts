/**
 * Island audio profiles and the pure maths behind FRACTURE's soundscape.
 *
 * Nothing here touches Web Audio, so every rule is unit-tested in Node:
 * 1. Buses and which layers belong to them.
 * 2. Island profiles: simulation status → target gain per layer (dry channels stay silent).
 * 3. Chain reactions: the order in which newly restored islands come alive.
 * 4. Spatial maths: effective listener, distance gain, pan, duplicate normalisation, occlusion test.
 * 5. Surface materials for tactile interaction sounds.
 */
import type { IslandStatus, IslandType, Link, Resource, SimResult } from '../../shared/engine/types';
import type { LayerId } from './synth';

// ── 1. Buses ────────────────────────────────────────────────────────────────
export type Bus = 'env' | 'mech' | 'magic' | 'interact' | 'ui' | 'complete' | 'atmos';
/** Player-facing volume groups (settings sliders) and the buses each one drives. */
export type VolumeKey = 'master' | 'env' | 'interact' | 'effects' | 'atmos';
export const BUS_GROUP: Record<Bus, Exclude<VolumeKey, 'master'>> = {
  env: 'env',
  mech: 'effects',
  magic: 'effects',
  interact: 'interact',
  ui: 'interact',
  complete: 'interact',
  atmos: 'atmos',
};

export const LAYER_BUS: Record<LayerId, Bus> = {
  wind: 'env', leaves: 'env', birdsSparse: 'env', birds: 'env', falls: 'env', stream: 'env', splash: 'env', drip: 'env',
  fountain: 'env', village: 'env', bells: 'env', creak: 'env', sand: 'env', crops: 'env', field: 'env', iceWind: 'env',
  iceCrack: 'env', rumble: 'env', magma: 'env', crackle: 'env',
  wheel: 'mech', hum: 'mech', sparks: 'mech',
  crystalLow: 'magic', crystalHigh: 'magic', bridge: 'magic', air: 'interact',
};

export const LAYER_INFO: Record<LayerId, string> = {
  wind: 'Gentle wind (forest, village, watermill at rest)',
  leaves: 'Foliage rustle (forest, oasis)',
  birdsSparse: 'Occasional restrained bird calls',
  birds: 'Richer birdsong (restored forest)',
  falls: 'Cascading waterfall roar',
  stream: 'Flowing stream / irrigation channel (bubbling)',
  splash: 'Water splashing into a reservoir',
  drip: 'Dripping meltwater',
  fountain: 'Village fountain / desert oasis spring',
  village: 'Soft village activity (wood knocks, wordless murmur)',
  bells: 'Occasional distant bells (restored village)',
  creak: 'Wooden creaking (village and mill at rest)',
  sand: 'Dry sand moving in the wind',
  crops: 'Rustling crops',
  field: 'Open-field wind (farmland)',
  wheel: 'Waterwheel: paddles, splashes and gear ticks synced to the wheel',
  hum: 'Generator hum (watermill electricity, village power)',
  sparks: 'Restrained electrical transmission crackle',
  iceWind: 'Cold glacial wind with a faint whistle',
  iceCrack: 'Occasional subtle ice cracking',
  rumble: 'Deep volcanic rumble (high-passed: no boomy sub-bass)',
  magma: 'Bubbling, boiling magma',
  crackle: 'Lava crackle',
  crystalLow: 'Crystal resonance (low, inharmonic)',
  crystalHigh: 'Crystal harmonics and sparkles (powered)',
  bridge: 'Quantum bridge energy hum with a slow sweep',
  air: 'Air rushing past a carried island (drag)',
};

/** Which channel of an island a layer plays from: its body ('env') or its machinery/magic anchor ('fx'). */
export const FX_LAYERS = new Set<LayerId>(['wheel', 'hum', 'sparks', 'crystalLow', 'crystalHigh']);

// ── 2. Island profiles ──────────────────────────────────────────────────────
export type LayerMix = Partial<Record<LayerId, number>>;

const have = (s: IslandStatus | undefined, res: Resource) => s?.inputs.filter((f) => f.res === res).reduce((a, f) => a + f.have, 0) ?? 0;
const need = (s: IslandStatus | undefined, res: Resource) => s?.inputs.filter((f) => f.res === res).reduce((a, f) => a + f.need, 0) ?? 0;
const out = (s: IslandStatus | undefined, res: Resource) => s?.outputs.find((o) => o.res === res)?.amount ?? 0;
/** 0..1 for "how much of what it needs has arrived". */
const fill = (s: IslandStatus | undefined, res: Resource) => {
  const n = need(s, res);
  return n > 0 ? Math.min(1, have(s, res) / n) : have(s, res) > 0 ? 1 : 0;
};
/** Grows with flow but saturates, so 4 units is fuller than 1 without being four times louder. */
const flow = (units: number) => (units <= 0 ? 0 : Math.min(1, 0.45 + 0.18 * units));

/**
 * Target layer gains for one island, from the deterministic simulation.
 * Audio reads the simulation and never feeds back into it.
 */
export function islandMix(type: IslandType, s: IslandStatus | undefined): LayerMix {
  const on = !!s?.active && !s.scorched && !s.lost;
  const water = have(s, 'water');
  switch (type) {
    case 'forest':
      return on
        ? { leaves: 0.5, birds: 0.5 + (s?.thriving ? 0.15 : 0), wind: 0.2, stream: 0.4 * flow(water) }
        : { wind: 0.4, leaves: 0.22, birdsSparse: 0.3, stream: 0.3 * flow(water) };
    case 'waterfall': {
      const w = out(s, 'water');
      return { falls: 0.5 + 0.3 * flow(w), stream: 0.3 * flow(w), splash: 0.3 };
    }
    case 'village': {
      const wf = fill(s, 'water');
      const power = have(s, 'electricity') > 0;
      if (on) return { fountain: 0.35 * flow(water), village: 0.4 + (s?.thriving ? 0.15 : 0), bells: 0.32, hum: power ? 0.12 : 0, wind: 0.12 };
      return { wind: 0.32, creak: 0.3, fountain: 0.3 * wf, hum: power ? 0.14 : 0 };
    }
    case 'desert': {
      const oasis = fill(s, 'water');
      return { sand: 0.45 * (1 - 0.7 * oasis), wind: 0.3 * (1 - 0.5 * oasis), fountain: 0.32 * oasis, birdsSparse: on ? 0.35 : 0, leaves: on ? 0.2 : 0 };
    }
    case 'farmland':
      return on ? { field: 0.15, crops: 0.5, stream: 0.35 * flow(water) } : { field: 0.38, crops: 0.12, stream: 0.3 * flow(water) };
    case 'watermill': {
      const spin = on ? flow(water) : 0;
      const elec = out(s, 'electricity');
      return { creak: on ? 0 : 0.3, wind: on ? 0.05 : 0.15, wheel: 0.55 * spin, splash: 0.25 * spin, hum: elec > 0 ? 0.2 + 0.05 * Math.min(3, elec) : 0, sparks: elec > 0 ? 0.35 : 0 };
    }
    case 'frozen': {
      if (on) return { stream: 0.35 * flow(out(s, 'water')), drip: 0.35, iceWind: 0.1 };
      return { iceWind: 0.4, iceCrack: 0.35, crystalLow: 0.06 };
    }
    case 'volcano': {
      const heat = out(s, 'heat');
      return { rumble: 0.42, magma: 0.45 + (heat > 0 ? 0.15 : 0), crackle: 0.3 };
    }
    case 'crystal':
      return on ? { crystalLow: 0.3, crystalHigh: 0.38 } : { crystalLow: 0.1 };
  }
}

/** Water flowing between islands: an audible channel per wet link; dry or stalled links are silent. */
export function linkMix(l: Link): LayerMix {
  if (l.stalled || l.amount <= 0) return {};
  if (l.res === 'water' && l.kind !== 'bridge') return { stream: 0.18 + 0.1 * Math.min(3, l.amount) };
  if (l.kind === 'bridge') return { bridge: 0.45 };
  return {};
}

export const linkKey = (l: Link) => `${l.from}>${l.to}:${l.res}:${l.kind}`;

/** One-shot cue when an island changes state; null when nothing should sound. */
export type Transition = 'restore' | 'thaw' | 'freeze' | 'mill-start' | 'mill-stop' | 'crystal-on' | 'crystal-off' | 'village-bell' | 'power-on' | 'fade';
export function transition(type: IslandType, before: IslandStatus | undefined, after: IslandStatus | undefined): Transition | null {
  const was = !!before?.active && !before.scorched;
  const now = !!after?.active && !after.scorched && !after.lost;
  if (was === now) {
    if (type === 'village' && have(after, 'electricity') > 0 && have(before, 'electricity') === 0) return 'power-on';
    return null;
  }
  if (type === 'frozen') return now ? 'thaw' : 'freeze';
  if (type === 'watermill') return now ? 'mill-start' : 'mill-stop';
  if (type === 'crystal') return now ? 'crystal-on' : 'crystal-off';
  if (type === 'village' && now) return 'village-bell';
  return now ? 'restore' : 'fade';
}

// ── 3. Chain reactions ──────────────────────────────────────────────────────
/** Seconds between links of a chain (volcano → ice → mill → village). */
export const CHAIN_STEP = 0.38;

/**
 * Depth of each island in the flowing resource graph (sources = 0). Newly restored islands come
 * alive in this order, so a chain sounds (and blooms) one link after another instead of all at once.
 */
export function chainDepth(sim: SimResult): Map<string, number> {
  const live = sim.links.filter((l) => !l.stalled && l.amount > 0 && l.from !== l.to);
  const depth = new Map<string, number>(Object.keys(sim.islands).map((id) => [id, 0]));
  for (let pass = 0; pass < 24; pass++) {
    let changed = false;
    for (const l of live) {
      const d = (depth.get(l.from) ?? 0) + 1;
      if (d > (depth.get(l.to) ?? 0) && d < 24) {
        depth.set(l.to, d);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return depth;
}

/** Delay (s) before each island's new state is shown and heard; only islands that just switched on wait. */
export function chainDelays(prev: SimResult | null, sim: SimResult, instant = false): Map<string, number> {
  const delays = new Map<string, number>();
  if (instant || !prev) return delays;
  const depth = chainDepth(sim);
  const woke = Object.values(sim.islands).filter((s) => s.active && !s.scorched && !prev.islands[s.id]?.active);
  if (!woke.length) return delays;
  const base = Math.min(...woke.map((s) => depth.get(s.id) ?? 0));
  for (const s of woke) delays.set(s.id, Math.min(6, (depth.get(s.id) ?? 0) - base) * CHAIN_STEP);
  return delays;
}

// ── 4. Spatial maths ────────────────────────────────────────────────────────
export type V3 = { x: number; y: number; z: number };

/** Inverse-distance model shared with the PannerNodes (refDistance and rolloff below). */
export const REF_DISTANCE = 14;
export const ROLLOFF = 1.6;
/** The ear sits this far from the orbit target toward the camera: close enough that orbiting really changes the mix. */
export const EAR_FRACTION = 0.42;

/** Effective listening point between the orbit target and the camera (perspective dolly zoom moves it naturally). */
export function earPosition(camera: V3, target: V3, zoom = 1): V3 {
  const k = EAR_FRACTION / Math.max(0.25, zoom); // an optical zoom (orthographic camera) pulls the ear in too
  return { x: target.x + (camera.x - target.x) * k, y: target.y + (camera.y - target.y) * k, z: target.z + (camera.z - target.z) * k };
}

export const dist = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Web Audio 'inverse' distance model: gain = ref / (ref + rolloff · (max(d, ref) − ref)). */
export function distanceGain(d: number, ref = REF_DISTANCE, rolloff = ROLLOFF): number {
  const dd = Math.max(d, ref);
  return ref / (ref + rolloff * (dd - ref));
}

/** −1 (left) … +1 (right) for an emitter, given the ear and the camera's right vector. */
export function pan(ear: V3, right: V3, emitter: V3): number {
  const dx = emitter.x - ear.x, dy = emitter.y - ear.y, dz = emitter.z - ear.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  return (dx * right.x + dy * right.y + dz * right.z) / len;
}

/** Air absorption: distant sources lose high frequencies gently (Hz). */
export function airCutoff(d: number): number {
  return Math.max(2200, Math.min(18000, 18000 * Math.pow(28 / Math.max(28, d), 1.3)));
}

/** n islands of one type share loudness: each gets 1/√n, so two waterfalls are fuller, not twice as loud. */
export const duplicateGain = (n: number) => 1 / Math.sqrt(Math.max(1, n));

/** Does the segment from the ear to the emitter pass through an island's bounding sphere? */
export function occluded(ear: V3, emitter: V3, blockers: { c: V3; r: number }[]): boolean {
  const dx = emitter.x - ear.x, dy = emitter.y - ear.y, dz = emitter.z - ear.z;
  const len2 = dx * dx + dy * dy + dz * dz || 1;
  for (const b of blockers) {
    const t = Math.max(0, Math.min(1, ((b.c.x - ear.x) * dx + (b.c.y - ear.y) * dy + (b.c.z - ear.z) * dz) / len2));
    if (t < 0.08 || t > 0.85) continue; // the source's own island, or right at the ear
    const px = ear.x + dx * t - b.c.x, py = ear.y + dy * t - b.c.y, pz = ear.z + dz * t - b.c.z;
    if (px * px + py * py + pz * pz < b.r * b.r) return true;
  }
  return false;
}

// ── 5. Surface materials ────────────────────────────────────────────────────
/** Tactile tint per island: click brightness, body thump, grit (noise), ring (resonance), wet (water). */
export type Material = { name: string; click: number; body: number; grit: number; ring: number; wet: boolean };
export const MATERIAL: Record<IslandType, Material> = {
  forest: { name: 'earth and foliage', click: 1700, body: 150, grit: 0.5, ring: 0, wet: false },
  waterfall: { name: 'stone and water', click: 2300, body: 140, grit: 0.55, ring: 0.1, wet: true },
  village: { name: 'sandstone', click: 2200, body: 165, grit: 0.65, ring: 0.05, wet: false },
  desert: { name: 'dry sand', click: 3200, body: 150, grit: 0.9, ring: 0, wet: false },
  farmland: { name: 'packed earth', click: 1400, body: 125, grit: 0.45, ring: 0, wet: false },
  watermill: { name: 'wood and iron', click: 1200, body: 190, grit: 0.35, ring: 0.45, wet: false },
  frozen: { name: 'ice', click: 4200, body: 240, grit: 0.25, ring: 0.8, wet: false },
  volcano: { name: 'basalt', click: 900, body: 85, grit: 0.8, ring: 0.05, wet: false },
  crystal: { name: 'resonant crystal', click: 3600, body: 280, grit: 0.15, ring: 1, wet: false },
};
