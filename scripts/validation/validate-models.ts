/**
 * validate-models.ts: checks every exported island GLB against the gameplay contract.
 *
 *   npm run models:check
 *
 * 1. Parses each public/models/<type>.glb (header + JSON chunk; no three.js needed).
 * 2. Computes world-space bounds from accessor min/max through each node's TRS chain.
 * 3. Asserts: ~10 x 10 footprint, bottom-centre origin, a 'static' mesh, at least one
 *    animated group, one port_<side>_<dir>_<res> node per TS port definition placed on
 *    the matching edge, and the triangle / file-size budget.
 * 4. Prints a table and exits non-zero on any failure.
 */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ISLANDS } from '../../src/shared/engine/islands';
import type { IslandType } from '../../src/shared/engine/types';

// ── 1. Minimal GLB reader ───────────────────────────────────────────────────
type Vec3 = [number, number, number];
type Mat4 = number[];
type GNode = { name?: string; mesh?: number; children?: number[]; translation?: Vec3; rotation?: [number, number, number, number]; scale?: Vec3; matrix?: Mat4 };
type Gltf = {
  nodes: GNode[];
  meshes: { primitives: { attributes: { POSITION: number }; indices?: number; mode?: number }[] }[];
  accessors: { count: number; min?: number[]; max?: number[] }[];
  scenes: { nodes: number[] }[];
  scene?: number;
};

function readGlb(path: string): Gltf {
  const buf = readFileSync(path);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB');
  const len = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a) throw new Error('first chunk is not JSON');
  return JSON.parse(buf.subarray(20, 20 + len).toString('utf8')) as Gltf;
}

// ── 2. Transform helpers (column-major, like glTF) ──────────────────────────
function compose(n: GNode): Mat4 {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
function mul(a: Mat4, b: Mat4): Mat4 {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return o;
}
function apply(m: Mat4, [x, y, z]: Vec3): Vec3 {
  return [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!];
}

// ── 3. Per-island checks ────────────────────────────────────────────────────
const ROOT = join(import.meta.dirname, '..', '..');
const ANIMATED = /^(water|spin_[xyz]|grow|glow|lava|float|ice)_/;
const BUDGET = { minTris: 3000, targetTris: 5000, maxTris: 15000, maxBytes: 600 * 1024 };
const EDGE = 4; // a terminal must sit beyond this distance from the centre on its side

type Row = { type: string; tris: number; kb: number; size: string; minY: number; ports: string; animated: number; errors: string[]; notes: string[] };
const rows: Row[] = [];

for (const type of Object.keys(ISLANDS) as IslandType[]) {
  const file = join(ROOT, 'public', 'models', `${type}.glb`);
  const errors: string[] = [];
  const notes: string[] = [];
  let g: Gltf;
  try {
    g = readGlb(file);
  } catch (e) {
    rows.push({ type, tris: 0, kb: 0, size: '-', minY: 0, ports: '-', animated: 0, errors: [`unreadable: ${(e as Error).message}`], notes });
    continue;
  }
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let tris = 0;
  let staticMinY = Infinity; // the origin check uses the foundation only; streams may pour below
  const world = new Map<number, Mat4>();
  const walk = (i: number, parent: Mat4) => {
    const n = g.nodes[i]!;
    const m = mul(parent, compose(n));
    world.set(i, m);
    if (n.mesh !== undefined) {
      for (const p of g.meshes[n.mesh]!.primitives) {
        const acc = g.accessors[p.attributes.POSITION]!;
        if ((p.mode ?? 4) === 4) tris += (p.indices !== undefined ? g.accessors[p.indices]!.count : acc.count) / 3;
        if (!acc.min || !acc.max) continue;
        for (const x of [acc.min[0]!, acc.max[0]!]) for (const y of [acc.min[1]!, acc.max[1]!]) for (const z of [acc.min[2]!, acc.max[2]!]) {
          const v = apply(m, [x, y, z]);
          if (n.name === 'static') staticMinY = Math.min(staticMinY, v[1]);
          for (let k = 0; k < 3; k++) {
            min[k] = Math.min(min[k]!, v[k]!);
            max[k] = Math.max(max[k]!, v[k]!);
          }
        }
      }
    }
    for (const c of n.children ?? []) walk(c, m);
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const r of g.scenes[g.scene ?? 0]!.nodes) walk(r, identity);

  const w = max[0] - min[0];
  const d = max[2] - min[2];
  if (w < 9.6 || w > 11.6 || d < 9.6 || d > 11.6) errors.push(`footprint ${w.toFixed(2)} x ${d.toFixed(2)} (expected ~10 x 10)`);
  // 0.25 tolerance: the waterfall's downward-outlet nozzle protrudes 0.2 below the base.
  if (Math.abs(staticMinY) > 0.25) errors.push(`origin: foundation bottom at y=${staticMinY.toFixed(2)} (expected 0)`);
  const cx = (max[0] + min[0]) / 2;
  const cz = (max[2] + min[2]) / 2;
  if (Math.abs(cx) > 0.6 || Math.abs(cz) > 0.6) errors.push(`not centred: (${cx.toFixed(2)}, ${cz.toFixed(2)})`);

  const names = g.nodes.map((n) => n.name ?? '');
  if (!names.includes('static')) errors.push("missing 'static' mesh");
  const animated = names.filter((n) => ANIMATED.test(n)).length;
  if (!animated) errors.push('no animated groups');

  // Port nodes must match the simulation's definitions, on the right edge.
  // glTF is Y-up with north = -Z (Blender +Y exports as -Z).
  const expected = ISLANDS[type].ports.map((p) => {
    const side = typeof p.side === 'number' ? (['N', 'E', 'S', 'W'] as const)[p.side] : p.side;
    return `port_${side}_${p.dir}_${p.res}`;
  });
  for (const want of expected) {
    const idx = names.indexOf(want);
    if (idx < 0) {
      errors.push(`missing ${want}`);
      continue;
    }
    const [x, y, z] = apply(world.get(idx) ?? identity, [0, 0, 0]);
    const side = want.split('_')[1];
    const ok = side === 'N' ? z < -EDGE : side === 'S' ? z > EDGE : side === 'E' ? x > EDGE : side === 'W' ? x < -EDGE : y < 1.5;
    if (!ok) errors.push(`${want} not on its edge (${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)})`);
  }
  const extra = names.filter((n) => n.startsWith('port_') && !expected.includes(n));
  if (extra.length) errors.push(`unexpected ports: ${extra.join(', ')}`);

  tris = Math.round(tris);
  const bytes = statSync(file).size;
  if (tris < BUDGET.minTris || tris > BUDGET.maxTris) errors.push(`triangles ${tris} outside ${BUDGET.minTris}-${BUDGET.maxTris}`);
  else if (tris < BUDGET.targetTris) notes.push(`${tris} tris is under the 5k detail target (lean for mobile)`);
  if (bytes > BUDGET.maxBytes) errors.push(`file ${Math.round(bytes / 1024)} KB > ${BUDGET.maxBytes / 1024} KB`);

  rows.push({ type, tris, kb: Math.round(bytes / 1024), size: `${w.toFixed(1)}x${(max[1] - min[1]).toFixed(1)}x${d.toFixed(1)}`, minY: min[1], ports: `${expected.length}/${expected.length - errors.filter((e) => e.startsWith('missing port')).length}`, animated, errors, notes });
}

// ── 4. Report ───────────────────────────────────────────────────────────────
console.log('type        tris    KB  size (w x h x d)   animated  status');
for (const r of rows) {
  console.log(`${r.type.padEnd(10)} ${String(r.tris).padStart(5)} ${String(r.kb).padStart(5)}  ${r.size.padEnd(17)} ${String(r.animated).padStart(8)}  ${r.errors.length ? 'FAIL' : 'ok'}`);
  for (const e of r.errors) console.log(`    ✗ ${e}`);
  for (const n of r.notes) console.log(`    · ${n}`);
}
const failed = rows.filter((r) => r.errors.length);
const total = rows.reduce((a, r) => a + r.kb, 0);
console.log(`\n${rows.length - failed.length}/${rows.length} islands pass · ${total} KB total`);
if (failed.length) process.exit(1);
