import type { CrumbleEvent, Env, IslandType, Objective, PuzzleDef, PuzzleMode } from '../engine/types';

/**
 * Handcrafted SOLVED layouts. The generator scrambles each one, verifies it, and computes par.
 * Slot syntax "x,z" or "x,z,level". Island syntax "type x,z[,level] rot [F]" (F = fixed).
 * Coordinates: x east, z south, level = floating tier. Rotation = quarter turns clockwise.
 */
export type Template = {
  id: string;
  title: string;
  story: string;
  difficulty: 1 | 2 | 3 | 4;
  hazards?: boolean;
  slots: string[];
  islands: string[];
  required: Objective[];
  optional: Objective[];
  env?: Env;
  mode?: PuzzleMode;
  budget?: number;
  /** Survival: "move:x,z[,level]" crumbling schedule. */
  events?: string[];
  chapter?: number;
  teach?: string;
};

export const grid = (w: number, h: number, skip: string[] = []): string[] => {
  const out: string[] = [];
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) if (!skip.includes(`${x},${z}`)) out.push(`${x},${z}`);
  return out;
};

const act = (type: IslandType): Objective => ({ kind: 'activate', type });
const PAR: Objective = { kind: 'par' };
const ALL: Objective = { kind: 'harmony' };

export const TUTORIAL: Template = {
  id: 'tutorial',
  title: 'First Spring',
  story: 'Turn the forest so its channel faces the waterfall.',
  difficulty: 1,
  slots: ['0,0', '1,0', '2,0'],
  islands: ['waterfall 0,0 3 F', 'forest 1,0 3', 'desert 2,0 0 F'],
  required: [act('forest')],
  optional: [act('desert')],
};

export const TEMPLATES: Template[] = [
  {
    id: 'thaw',
    title: 'The Long Thaw',
    story: 'A frozen reservoir locks away the valley water. Bring the volcano’s heat to the ice.',
    difficulty: 1,
    slots: grid(3, 2),
    islands: ['volcano 0,0 0 F', 'frozen 1,0 0', 'forest 2,0 0'],
    required: [act('forest')],
    optional: [PAR],
  },
  {
    id: 'millrun',
    title: 'Mill Run',
    story: 'The wheel has not turned in an age. Route the falls through the mill and on to the fields.',
    difficulty: 1,
    slots: grid(2, 3),
    islands: ['waterfall 0,0 0 F', 'watermill 0,1 0', 'farmland 0,2 0'],
    required: [act('farmland')],
    optional: [act('watermill'), PAR],
  },
  {
    id: 'oasis',
    title: 'Return of the Oasis',
    story: 'The dunes remember water. Carry it through the forest to the dry basin.',
    difficulty: 1,
    slots: grid(3, 2),
    islands: ['waterfall 0,0 3 F', 'forest 1,0 0', 'desert 2,0 0'],
    required: [act('desert')],
    optional: [PAR],
  },
  {
    id: 'frostchain',
    title: 'Meltwater Terraces',
    story: 'Heat melts the glacier; its meltwater must feed the farms, then the mill below.',
    difficulty: 2,
    slots: grid(2, 4),
    islands: ['volcano 0,0 1 F', 'frozen 0,1 1', 'farmland 0,2 0', 'watermill 0,3 0'],
    required: [act('farmland'), act('watermill')],
    optional: [PAR],
  },
  {
    id: 'canal',
    title: 'The Long Canal',
    story: 'One spring, three thirsty lands. Line them up so the water runs all the way east.',
    difficulty: 2,
    slots: grid(4, 2),
    islands: ['waterfall 0,0 3 F', 'forest 1,0 0', 'watermill 2,0 3', 'desert 3,0 0'],
    required: [act('desert'), act('watermill')],
    optional: [PAR],
  },
  {
    id: 'cascade',
    title: 'Cascade',
    story: 'A spring floats above the world. Its falls pour onto whatever lies beneath.',
    difficulty: 2,
    slots: ['0,0', '1,0', '2,0', '1,1', '2,1', '1,2', '1,0,1'],
    islands: ['waterfall 1,0,1 0 F', 'forest 1,0 0', 'desert 2,0 0', 'farmland 1,1 0', 'watermill 1,2 0'],
    required: [act('desert'), act('watermill')],
    optional: [ALL, PAR],
  },
  {
    id: 'powerline',
    title: 'Power Line',
    story: 'The spire wakes when powered. Feed it water and it will throw the flow across the void.',
    difficulty: 2,
    slots: ['0,0', '1,0', '2,0', '0,1', '1,1', '0,2', '3,1'],
    islands: ['waterfall 0,0 0 F', 'watermill 0,1 0', 'farmland 0,2 0', 'waterfall 1,0 0', 'crystal 1,1 1', 'desert 3,1 0 F'],
    required: [act('desert')],
    optional: [act('farmland'), PAR],
  },
  {
    id: 'brightvillage',
    title: 'Lights of the Village',
    story: 'The village needs water, power and food at once. Every lane must meet at the square.',
    difficulty: 3,
    slots: grid(3, 3),
    islands: [
      'village 1,1 0 F',
      'waterfall 0,1 3',
      'watermill 1,0 1',
      'waterfall 2,0 1 F',
      'farmland 2,1 2',
      'waterfall 2,2 2 F',
      'forest 0,0 2',
    ],
    required: [act('village')],
    optional: [ALL, PAR],
  },
  {
    id: 'steamvalley',
    title: 'Steam Valley',
    story: 'The volcano scorches any forest or farm on its vented sides. Shield the green and still bring water.',
    difficulty: 3,
    hazards: true,
    slots: ['0,0', '1,0', '2,0', '0,1', '1,1', '2,1', '3,1', '0,2', '1,2'],
    islands: ['volcano 1,1 0 F', 'frozen 2,1 0', 'farmland 3,1 3', 'waterfall 0,0 0 F', 'watermill 0,1 0', 'forest 0,2 1'],
    required: [act('farmland'), act('forest'), { kind: 'noScorch' }],
    optional: [ALL, PAR],
  },
  {
    id: 'bridge',
    title: 'Quantum Bridge',
    story: 'A lone desert drifts beyond the gap. Only the crystal spire can reach it.',
    difficulty: 3,
    slots: ['0,3', '1,3', '2,3', '0,2', '1,2', '2,2', '1,0'],
    islands: ['waterfall 0,3 3 F', 'watermill 1,3 3', 'farmland 2,3 3', 'crystal 1,2 0', 'waterfall 0,2 3', 'desert 1,0 0 F'],
    required: [act('desert')],
    optional: [act('farmland'), PAR],
  },
  {
    id: 'frostfire',
    title: 'Frost and Fire',
    story: 'The volcano vents south. Put ice in its path, not crops.',
    difficulty: 3,
    hazards: true,
    slots: ['0,0', '1,0', '2,0', '0,1', '1,1', '2,1', '1,2', '2,2', '1,3'],
    islands: ['volcano 1,0 1 F', 'frozen 1,1 1', 'farmland 1,2 0', 'forest 1,3 1', 'desert 2,2 0'],
    required: [act('farmland'), act('forest'), { kind: 'noScorch' }],
    optional: [PAR],
  },
  {
    id: 'highland',
    title: 'Highland Falls',
    story: 'High falls spin the mill below; the mill powers a spire that bridges to the desert.',
    difficulty: 3,
    slots: ['0,0', '1,0', '2,0', '0,1', '1,1', '2,1', '0,3', '1,3', '1,0,1'],
    islands: ['waterfall 1,0,1 0 F', 'watermill 1,0 1', 'forest 0,0 2', 'crystal 1,1 2', 'waterfall 2,1 1', 'desert 1,3 0 F'],
    required: [act('desert'), act('forest')],
    optional: [PAR],
  },
  {
    id: 'glaciermill',
    title: 'Glacier Mill',
    story: 'Meltwater turns the mill that lights the village. Hanging falls water the fields.',
    difficulty: 3,
    slots: [...grid(4, 2), '1,0,1'],
    islands: [
      'volcano 0,1 0 F',
      'frozen 1,1 0',
      'watermill 2,1 3',
      'village 2,0 2 F',
      'waterfall 3,0 1 F',
      'waterfall 1,0,1 0 F',
      'farmland 1,0 0',
      'forest 3,1 0',
    ],
    required: [act('village')],
    optional: [ALL, PAR],
  },
  {
    id: 'festival',
    title: 'Harvest Festival',
    story: 'For the festival the village wants it all: water, power, food and fresh timber.',
    difficulty: 4,
    slots: [...grid(3, 3), '2,1,1'],
    islands: [
      'village 1,1 0 F',
      'forest 1,2 2',
      'waterfall 2,2 1 F',
      'farmland 2,1 2',
      'waterfall 2,1,1 0 F',
      'watermill 1,0 1',
      'waterfall 2,0 1 F',
      'waterfall 0,1 3 F',
      'desert 0,2 2',
    ],
    required: [act('village'), { kind: 'deliver', res: 'timber', to: 'village' }],
    optional: [ALL, PAR],
  },
  {
    id: 'crossing',
    title: 'Crystal Crossing',
    story: 'The village floats apart from its farms. Beam the harvest across the rift.',
    difficulty: 4,
    slots: ['0,0', '1,0', '2,0', '3,0', '4,0', '0,1', '1,1', '3,1', '3,1,1', '0,2'],
    islands: [
      'waterfall 0,0 0 F',
      'watermill 0,1 0',
      'crystal 1,1 1',
      'farmland 1,0 1',
      'waterfall 2,0 1 F',
      'village 3,1 0 F',
      'waterfall 3,1,1 0 F',
      'watermill 3,0 1',
      'waterfall 4,0 1 F',
    ],
    required: [act('village')],
    optional: [ALL, PAR],
  },
  {
    id: 'lavafields',
    title: 'Lava Fields',
    story: 'Melt the glacier for the farm, keep every green thing clear of the vents.',
    difficulty: 3,
    hazards: true,
    slots: ['0,0', '1,0', '2,0', '3,0', '0,1', '1,1', '2,1', '3,1', '0,2'],
    islands: ['volcano 1,1 0 F', 'frozen 2,1 0', 'farmland 3,1 3', 'waterfall 0,0 0 F', 'watermill 0,1 0', 'desert 0,2 1', 'forest 2,0 0 F'],
    required: [act('farmland'), act('desert'), { kind: 'noScorch' }],
    optional: [PAR],
  },
];

export function buildPuzzle(t: Template): PuzzleDef {
  const parsePos = (s: string) => {
    const [x, z, level] = s.split(',').map(Number);
    return { x: x!, z: z!, level: level ?? 0 };
  };
  const slots = t.slots.map((s, id) => ({ id, ...parsePos(s) }));
  const findSlot = (pos: string) => {
    const p = parsePos(pos);
    const s = slots.find((q) => q.x === p.x && q.z === p.z && q.level === p.level);
    if (!s) throw new Error(`${t.id}: no slot at ${pos}`);
    return s.id;
  };
  const counts: Record<string, number> = {};
  const islands = t.islands.map((spec) => {
    const [type, pos, rot, flag] = spec.split(' ');
    const n = (counts[type!] = (counts[type!] ?? 0) + 1);
    return {
      id: `${type}${n}`,
      type: type as IslandType,
      slot: findSlot(pos!),
      rot: Number(rot),
      ...(flag === 'F' ? { fixed: true } : {}),
    };
  });
  return {
    id: t.id,
    title: t.title,
    story: t.story,
    difficulty: t.difficulty,
    hazards: !!t.hazards,
    slots,
    islands,
    required: t.required,
    optional: t.optional,
    ...(t.env && t.env !== 'calm' ? { env: t.env } : {}),
    ...(t.mode && t.mode !== 'puzzle' ? { mode: t.mode } : {}),
    ...(t.budget !== undefined ? { budget: t.budget } : {}),
    ...(t.events?.length
      ? {
          events: t.events.map((e): CrumbleEvent => {
            const [mv, pos] = e.split(':');
            return { move: Number(mv), slot: findSlot(pos!) };
          }),
        }
      : {}),
    ...(t.chapter !== undefined ? { chapter: t.chapter } : {}),
    ...(t.teach ? { teach: t.teach } : {}),
  };
}
