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

export type Slot = { id: number; x: number; z: number; level: number };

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
};

export type GeneratedPuzzle = PuzzleDef & {
  par: number;
  /** Distinct canonical solved configurations reachable from the start, or -1 if not enumerated. */
  solutionCount: number;
  stateCount: number;
};

/** `rot` turns an island a quarter clockwise; `ccw: true` turns it counter-clockwise instead (one move either way). */
export type Move = { t: 'swap'; a: number; b: number } | { t: 'rot'; s: number; ccw?: true } | { t: 'wait' };

/** Mutable board state: island index -> slot (-1 = fell into the void) and rotation. */
export type BoardState = { slot: number[]; rot: number[] };

export type Link = {
  from: string;
  to: string;
  res: Resource;
  fromSide: PortSide;
  kind: 'adjacent' | 'cascade' | 'bridge';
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
};
