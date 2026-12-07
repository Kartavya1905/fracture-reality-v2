/**
 * Audio rules that do not need a browser: the procedural library, island profiles driven by the
 * real simulation, chain-reaction order and the spatial maths the engine uses.
 */
import { describe, expect, it } from 'vitest';
import {
  CHAIN_STEP, MATERIAL, airCutoff, chainDelays, chainDepth, distanceGain, duplicateGain, earPosition, islandMix, linkMix,
  occluded, pan, transition, type V3,
} from '../src/client/audio/profiles';
import { LAYERS, atmosphere, layerRate, melt, renderLayer, type LayerId } from '../src/client/audio/synth';
import { ISLAND_TYPES } from '../src/shared/engine/islands';
import { replay } from '../src/shared/engine/moves';
import { initialState, simulate } from '../src/shared/engine/sim';
import type { IslandStatus, IslandType, Link } from '../src/shared/engine/types';
import { CAMPAIGN } from '../src/shared/puzzles/daily';

const status = (over: Partial<IslandStatus> = {}): IslandStatus => ({
  id: 'x', active: false, scorched: false, supplied: [], missing: [], flooded: false, lost: false, thriving: false, inputs: [], outputs: [], ...over,
});
const water = (have: number, need = 1) => ({ inputs: [{ res: 'water' as const, have, need }] });

describe('procedural sound library', () => {
  const ids = Object.keys(LAYERS) as LayerId[];
  it('renders every loop deterministically, seamless, without clipping', () => {
    for (const id of ids) {
      const a = renderLayer(id);
      expect(a.length, id).toBe(Math.round(LAYERS[id].seconds * layerRate(id)));
      let peak = 0, step = 0, sq = 0;
      for (let i = 0; i < a.length; i++) {
        peak = Math.max(peak, Math.abs(a[i]!));
        sq += a[i]! * a[i]!;
        if (i) step += Math.abs(a[i]! - a[i - 1]!);
      }
      step /= a.length - 1;
      expect(peak, `${id} peak`).toBeLessThanOrEqual(0.95);
      expect(Math.sqrt(sq / a.length), `${id} silent`).toBeGreaterThan(0.005);
      expect(Math.abs(a[0]! - a[a.length - 1]!), `${id} seam`).toBeLessThan(Math.max(6 * step, 0.02));
    }
    const twice = renderLayer('falls');
    expect(renderLayer('falls')).toEqual(twice);
  });
  it('atmosphere is stereo and decorrelated; one-shots fade out', () => {
    const [l, r] = atmosphere();
    expect(l.length).toBe(r.length);
    expect(l).not.toEqual(r);
    const m = melt();
    expect(Math.abs(m[m.length - 1]!)).toBeLessThan(0.01);
  });
});

describe('island audio profiles follow the simulation', () => {
  it('all nine types have a distinct identity', () => {
    const sigs = ISLAND_TYPES.map((t) => JSON.stringify(Object.keys(islandMix(t, status({ active: true }))).sort()) + JSON.stringify(Object.keys(islandMix(t, status())).sort()));
    expect(new Set(sigs).size).toBe(9);
  });
  it('dry irrigation stays silent; water grows with flow but saturates', () => {
    expect(islandMix('forest', status()).stream ?? 0).toBe(0);
    expect(islandMix('farmland', status({ active: true })).stream ?? 0).toBe(0);
    const one = islandMix('farmland', status({ active: true, ...water(1) })).stream!;
    const three = islandMix('farmland', status({ active: true, ...water(3) })).stream!;
    expect(one).toBeGreaterThan(0);
    expect(three).toBeGreaterThan(one);
    expect(three).toBeLessThan(one * 3);
    const fallsLow = islandMix('waterfall', status({ active: true, outputs: [{ res: 'water', amount: 1 }] })).falls!;
    const fallsHigh = islandMix('waterfall', status({ active: true, outputs: [{ res: 'water', amount: 4 }] })).falls!;
    expect(fallsHigh).toBeGreaterThan(fallsLow);
  });
  it('the watermill turns only with water and hums only while it makes power', () => {
    const idle = islandMix('watermill', status());
    expect(idle.wheel ?? 0).toBe(0);
    expect(idle.creak).toBeGreaterThan(0);
    const run = islandMix('watermill', status({ active: true, ...water(2), outputs: [{ res: 'electricity', amount: 2 }] }));
    expect(run.wheel).toBeGreaterThan(0);
    expect(run.hum).toBeGreaterThan(0);
    expect(islandMix('watermill', status({ active: false, ...water(0) })).hum ?? 0).toBe(0);
  });
  it('frozen cracks only while frozen; melting is a one-shot on the thaw only', () => {
    expect(islandMix('frozen', status()).iceCrack).toBeGreaterThan(0);
    expect(islandMix('frozen', status({ active: true })).iceCrack ?? 0).toBe(0);
    expect(transition('frozen', status(), status({ active: true }))).toBe('thaw');
    expect(transition('frozen', status({ active: true }), status({ active: true }))).toBeNull();
    expect(transition('frozen', status({ active: true }), status())).toBe('freeze');
  });
  it('crystal resonance rises when powered; village fills in with water, power and restoration', () => {
    expect(islandMix('crystal', status({ active: true })).crystalHigh).toBeGreaterThan(0);
    expect(islandMix('crystal', status()).crystalHigh ?? 0).toBe(0);
    expect(islandMix('village', status()).fountain ?? 0).toBe(0);
    expect(islandMix('village', status(water(1, 2))).fountain).toBeGreaterThan(0);
    expect(islandMix('village', status({ inputs: [{ res: 'electricity', have: 1, need: 1 }] })).hum).toBeGreaterThan(0);
    const full = islandMix('village', status({ active: true, ...water(1) }));
    expect(full.bells).toBeGreaterThan(0);
    expect(full.village).toBeGreaterThan(0);
    expect(transition('village', status(), status({ active: true }))).toBe('village-bell');
  });
  it('the desert oasis replaces sand gradually as it fills', () => {
    const dry = islandMix('desert', status());
    const half = islandMix('desert', status(water(1, 2)));
    const full = islandMix('desert', status({ active: true, ...water(2, 2) }));
    expect(half.fountain!).toBeGreaterThan(0);
    expect(full.fountain!).toBeGreaterThan(half.fountain!);
    expect(full.sand!).toBeLessThan(dry.sand!);
  });
  it('dry, stalled or broken links are silent; bridges hum', () => {
    const l = (o: Partial<Link>): Link => ({ from: 'a', to: 'b', res: 'water', fromSide: 1, kind: 'adjacent', amount: 1, ...o });
    expect(linkMix(l({ amount: 0 }))).toEqual({});
    expect(linkMix(l({ stalled: true }))).toEqual({});
    expect(linkMix(l({})).stream).toBeGreaterThan(0);
    expect(linkMix(l({ kind: 'bridge', res: 'crystal' })).bridge).toBeGreaterThan(0);
  });
  it('a real chain wakes in dependency order, one link after another', () => {
    // A shipped campaign level with a volcano, ice and a mill, at its solved state.
    const lvl = CAMPAIGN.find((l) => ['volcano', 'frozen', 'watermill'].every((t) => l.islands.some((i) => i.type === t)))!;
    expect(lvl).toBeDefined();
    const sim = simulate(lvl, replay(lvl, initialState(lvl), lvl.solution), lvl.solution.length, lvl.par);
    expect(sim.solved).toBe(true);
    const depth = chainDepth(sim);
    const live = sim.links.filter((l) => l.amount > 0 && !l.stalled && l.from !== l.to);
    expect(live.length).toBeGreaterThan(1);
    for (const l of live) expect(depth.get(l.to)!).toBeGreaterThan(depth.get(l.from)!);
    expect(Math.max(...depth.values())).toBeGreaterThanOrEqual(2); // a chain, not a star
    const off = { ...sim, islands: Object.fromEntries(Object.entries(sim.islands).map(([k, v]) => [k, { ...v, active: false }])) };
    const d = chainDelays(off, sim);
    expect(d.size).toBeGreaterThan(0);
    for (const l of live) if (d.has(l.from) && d.has(l.to)) expect(d.get(l.to)!).toBeGreaterThanOrEqual(d.get(l.from)! + CHAIN_STEP - 1e-9);
    expect(chainDelays(off, sim, true).size).toBe(0); // undo/reset: instant
  });
});

describe('spatial maths', () => {
  const target: V3 = { x: 0, y: 0, z: 0 };
  const waterfall: V3 = { x: -24, y: 3, z: 0 };
  const volcano: V3 = { x: 24, y: 3, z: 0 };
  const camLeft: V3 = { x: -90, y: 70, z: 10 };
  const camRight: V3 = { x: 90, y: 70, z: 10 };
  const g = (cam: V3, at: V3, zoom = 1) => distanceGain(Math.hypot(...(['x', 'y', 'z'] as const).map((k) => earPosition(cam, target, zoom)[k] - at[k])));

  it('orbiting toward the waterfall makes it louder and the volcano quieter, and reverses', () => {
    expect(g(camLeft, waterfall)).toBeGreaterThan(g(camLeft, volcano) * 1.5);
    expect(g(camRight, volcano)).toBeGreaterThan(g(camRight, waterfall) * 1.5);
    expect(g(camLeft, waterfall)).toBeCloseTo(g(camRight, volcano), 6);
  });
  it('equally distant sources mix equally; gain falls smoothly with distance (no on/off switch)', () => {
    const top: V3 = { x: 0, y: 120, z: 0.01 };
    expect(g(top, waterfall)).toBeCloseTo(g(top, volcano), 6);
    let prev = distanceGain(0);
    for (let d = 0.5; d < 200; d += 0.5) {
      const v = distanceGain(d);
      expect(v).toBeLessThanOrEqual(prev);
      expect(prev - v).toBeLessThan(0.06); // continuous: no binary near/far switch
      prev = v;
    }
  });
  it('dolly zoom and orthographic zoom both pull the ear closer', () => {
    const near: V3 = { x: -45, y: 35, z: 5 };
    expect(g(near, waterfall)).toBeGreaterThan(g(camLeft, waterfall));
    expect(g(camLeft, waterfall, 2)).toBeGreaterThan(g(camLeft, waterfall, 1));
  });
  it('pan follows the camera: left becomes right after half an orbit', () => {
    const ear: V3 = { x: 0, y: 20, z: 40 };
    const right: V3 = { x: 1, y: 0, z: 0 };
    expect(pan(ear, right, waterfall)).toBeLessThan(-0.3);
    expect(pan(ear, right, volcano)).toBeGreaterThan(0.3);
    const ear2: V3 = { x: 0, y: 20, z: -40 };
    const right2: V3 = { x: -1, y: 0, z: 0 };
    expect(pan(ear2, right2, waterfall)).toBeGreaterThan(0.3);
  });
  it('elevation counts: a terrace island is a different distance from the ear', () => {
    const ground: V3 = { x: 0, y: 3, z: -12 };
    const terrace: V3 = { x: 0, y: 10, z: -12 };
    expect(g(camLeft, terrace)).not.toBeCloseTo(g(camLeft, ground), 4);
  });
  it('duplicates share loudness; distance dulls the highs; islands in the way occlude', () => {
    expect(2 * duplicateGain(2)).toBeLessThan(1.5);
    expect(4 * duplicateGain(4)).toBe(2);
    expect(airCutoff(120)).toBeLessThan(airCutoff(30));
    const ear: V3 = { x: 0, y: 5, z: 40 };
    expect(occluded(ear, { x: 0, y: 3, z: -20 }, [{ c: { x: 0, y: 3, z: 10 }, r: 5 }])).toBe(true);
    expect(occluded(ear, { x: 30, y: 3, z: -20 }, [{ c: { x: 0, y: 3, z: 10 }, r: 5 }])).toBe(false);
  });
  it('every island type has a surface material', () => {
    for (const t of ISLAND_TYPES as IslandType[]) expect(MATERIAL[t].click).toBeGreaterThan(0);
  });
});
