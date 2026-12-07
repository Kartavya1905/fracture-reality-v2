export type Resource =
  | 'water'
  | 'heat'
  | 'electricity'
  | 'food'
  | 'timber'
  | 'minerals'
  | 'crystal'
  | 'prosperity';

/** Horizontal sides, clockwise from north. Grid: x grows east, z grows south. North = -z. */
export type Side = 0 | 1 | 2 | 3;
export type PortSide = Side | 'D';

export type IslandType =
  | 'forest'
  | 'waterfall'
  | 'village'
  | 'desert'
  | 'farmland'
  | 'watermill'
  | 'frozen'
  | 'volcano'
  | 'crystal';

export type PortDef = {
  side: PortSide;
  dir: 'in' | 'out';
  /** 'relay' inputs accept any resource (Crystal only). */
  res: Resource | 'relay';
  optional?: boolean;
  /** Outputs: base production (0 = passes on whatever flows through). Inputs: units needed. */
  amount?: number;
};

export type IslandDef = {
  type: IslandType;
  name: string;
  source: boolean;
  ports: PortDef[];
  /** Name of the resource this island produces, for UI. */
  produces: Resource[];
  blurb: string;
};

/** `r`: index into PuzzleDef.realities (absent = 0, the only reality of a classic puzzle). */
export type Slot = { id: number; x: number; z: number; level: number; r?: number };

// ── Parallel realities ──────────────────────────────────────────────────────
/** Physical law set of one reality. Parameters live in LAWS (realities.ts); everything is deterministic. */
export type RealityLaw = 'prime' | 'inverse' | 'cryo' | 'infernal' | 'quantum' | 'temporal' | 'eclipse';
export type Reality = { law: RealityLaw };
/**
 * A rift joins side `sa` of slot `a` to side `sb` of slot `b` (usually in another reality): an output on
 * one side feeds an input on the other side exactly as if the two slots were neighbours.
 */
export type Rift = { a: number; sa: Side; b: number; sb: Side };
/** Reality powers a puzzle can grant, each with a charge budget. */
export type Power = 'gravity' | 'phase' | 'link' | 'thermal' | 'rewind';
/**
 * Two islands bound across realities. Turning one turns the other (`rot`: same or opposite direction);
 * moving one moves the other by the same grid offset (`move: 'same'`) or the mirrored one (`'mirror'`, x negated).
 */
export type Entanglement = { a: string; b: string; rot: 'same' | 'opposite'; move: 'same' | 'mirror' };
/** Deterministic secret transformation a world can reach (see discoveries.ts). */
export type DiscoveryId = 'amethyst-oasis' | 'glacial-aurora' | 'enchanted-forest' | 'obsidian-garden' | 'skyfall-spring' | 'world-harmony';

export type IslandPlacement = {
  id: string;
  type: IslandType;
  slot: number;
  rot: number;
  fixed?: boolean;
};

export type Objective =
  | { kind: 'activate'; type: IslandType }
  | { kind: 'deliver'; res: Resource; to: IslandType }
  | { kind: 'harmony' }
  | { kind: 'par' }
  | { kind: 'noScorch' }
  | { kind: 'noFlood' }
  /** Total units of a resource produced by active islands. */
  | { kind: 'produce'; res: Resource; n: number }
  /** Every village receives water 2+, power 2+, food and timber. */
  | { kind: 'thrive' }
  /** Prosperity (architect score) of at least n. */
  | { kind: 'prosper'; n: number }
  /** Survival: outlast every crumbling event. */
  | { kind: 'survive' };

/** Environmental condition that changes production for a whole world. */
export type Env = 'calm' | 'drought' | 'monsoon' | 'heatwave';

/** Survival: after the player's Nth move (or wait), slot `slot` crumbles and any island on it falls. */
export type CrumbleEvent = { move: number; slot: number };

export type PuzzleMode = 'puzzle' | 'architect' | 'survival' | 'world';

export type PuzzleDef = {
  id: string;
  title: string;
  story: string;
  difficulty: 1 | 2 | 3 | 4;
  hazards: boolean;
  slots: Slot[];
  islands: IslandPlacement[];
  required: Objective[];
  optional: Objective[];
  env?: Env;
  mode?: PuzzleMode;
  /** Architect: hard move budget. */
  budget?: number;
  /** Survival: crumbling schedule. */
  events?: CrumbleEvent[];
  /** Campaign metadata. */
  chapter?: number;
  /** One-line teaching note for a newly introduced mechanic. */
  teach?: string;
  /** Parallel realities (absent: one prime reality). Slots say which reality they belong to. */
  realities?: Reality[];
  rifts?: Rift[];
  /** Charge budget per reality power. */
  powers?: Partial<Record<Power, number>>;
  entangled?: Entanglement[];
  /** Secret discoveries this puzzle advertises (each is solver-validated as reachable). */
  secrets?: DiscoveryId[];
  /**
   * Butterfly Paradox (heat is conserved across the fracture): Thermal Inversion pushes the heat it removes into
   * every reality that is not cooled. Those realities overheat: frozen springs thaw, vents scorch what they face and
   * waterfalls give 1 less water. Absent: cooling only affects the reality you cool.
   */
  paradox?: boolean;
};

export type GeneratedPuzzle = PuzzleDef & {
  par: number;
  /** Distinct canonical solved configurations reachable from the start, or -1 if not enumerated. */
  solutionCount: number;
  stateCount: number;
};

/** `rot` turns an island a quarter clockwise; `ccw: true` turns it counter-clockwise instead (one move either way). */
export type Move =
  | { t: 'swap'; a: number; b: number }
  | { t: 'rot'; s: number; ccw?: true }
  | { t: 'wait' }
  /** Phase Shift: move the island on slot a to slot b in another reality (swapping with any island there). */
  | { t: 'phase'; a: number; b: number }
  /** Gravity Flip: toggle gravity in reality r. */
  | { t: 'gravity'; r: number }
  /** Thermal Inversion: toggle the cooling law in reality r. */
  | { t: 'thermal'; r: number }
  /** Quantum Link: aim the crystal on slot a at the island on slot b, in any reality and at any range. */
  | { t: 'link'; a: number; b: number }
  /** Temporal Rewind: turn the temporal clock back two turns. */
  | { t: 'rewind' };

export const POWER_OF: Partial<Record<Move['t'], Power>> = { phase: 'phase', gravity: 'gravity', thermal: 'thermal', link: 'link', rewind: 'rewind' };

/**
 * Mutable board state: island index -> slot (-1 = fell into the void) and rotation. Parallel-reality puzzles add
 * bitmasks of realities with gravity flipped (`grav`) or thermal inversion on (`cool`), quantum links (crystal
 * island index -> target island index), charges spent per power and the temporal clock offset (`clock`, turns
 * rewound). All optional, so classic puzzles and saved states are unchanged.
 */
export type BoardState = { slot: number[]; rot: number[]; grav?: number; cool?: number; ql?: Record<number, number>; used?: Partial<Record<Power, number>>; clock?: number };

export type Link = {
  from: string;
  to: string;
  res: Resource;
  fromSide: PortSide;
  kind: 'adjacent' | 'cascade' | 'bridge' | 'rift' | 'quantum';
  /** Units carried; 0 when the connection exists but nothing flows. */
  amount: number;
  /** Part of a loop: loops never carry anything. */
  stalled?: boolean;
};

export type Flow = { res: Resource; have: number; need: number };

export type IslandStatus = {
  id: string;
  active: boolean;
  scorched: boolean;
  supplied: Resource[];
  missing: Resource[];
  flooded: boolean;
  lost: boolean;
  thriving: boolean;
  /** Per input: units received vs needed. */
  inputs: Flow[];
  /** Units produced per output resource. */
  outputs: { res: Resource; amount: number }[];
};

export type SimResult = {
  islands: Record<string, IslandStatus>;
  links: Link[];
  delivered: { res: Resource; to: string }[];
  objectives: { required: boolean[]; optional: boolean[] };
  solved: boolean;
  prosperity: number;
  produced: Partial<Record<Resource, number>>;
  /** Secret transformations the current world shows. */
  secrets?: DiscoveryId[];
};
