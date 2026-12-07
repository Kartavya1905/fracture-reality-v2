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
  | { kind: 'noScorch' };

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
};

export type GeneratedPuzzle = PuzzleDef & {
  par: number;
  /** Distinct canonical solved configurations reachable from the start, or -1 if not enumerated. */
  solutionCount: number;
  stateCount: number;
};

export type Move = { t: 'swap'; a: number; b: number } | { t: 'rot'; s: number };

/** Mutable board state: island index -> slot and rotation. */
export type BoardState = { slot: number[]; rot: number[] };

export type Link = {
  from: string;
  to: string;
  res: Resource;
  fromSide: PortSide;
  kind: 'adjacent' | 'cascade' | 'bridge';
};

export type IslandStatus = {
  id: string;
  active: boolean;
  scorched: boolean;
  supplied: Resource[];
  missing: Resource[];
};

export type SimResult = {
  islands: Record<string, IslandStatus>;
  links: Link[];
  delivered: { res: Resource; to: string }[];
  objectives: { required: boolean[]; optional: boolean[] };
  solved: boolean;
};
