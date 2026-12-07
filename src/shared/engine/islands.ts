import type { IslandDef, IslandType, PortDef, PortSide, Side } from './types';

const N: Side = 0;
const E: Side = 1;
const S: Side = 2;
const W: Side = 3;

export const ISLANDS: Record<IslandType, IslandDef> = {
  waterfall: {
    type: 'waterfall',
    name: 'Waterfall',
    source: true,
    produces: ['water'],
    blurb: 'Endless spring: 3 water from its spillway and 2 poured straight down onto any island below.',
    ports: [
      { side: S, dir: 'out', res: 'water', amount: 3 },
      { side: 'D', dir: 'out', res: 'water', amount: 2 },
    ],
  },
  volcano: {
    type: 'volcano',
    name: 'Volcano',
    source: true,
    produces: ['heat'],
    blurb: 'Vents 2 heat from two opposite sides. Heat melts ice, but scorches forests, farms and villages it touches on hazard worlds.',
    ports: [
      { side: E, dir: 'out', res: 'heat', amount: 2 },
      { side: W, dir: 'out', res: 'heat', amount: 2 },
    ],
  },
  frozen: {
    type: 'frozen',
    name: 'Glacier',
    source: false,
    produces: ['water'],
    blurb: '1 heat melts the reservoir, releasing 2 water from the opposite side.',
    ports: [
      { side: W, dir: 'in', res: 'heat', amount: 1 },
      { side: E, dir: 'out', res: 'water', amount: 2 },
    ],
  },
  watermill: {
    type: 'watermill',
    name: 'Watermill',
    source: false,
    produces: ['electricity', 'water'],
    blurb: '2+ water flowing through turns the wheel: 1 power per 2 water (max 2). All the water continues on.',
    ports: [
      { side: N, dir: 'in', res: 'water', amount: 2 },
      { side: S, dir: 'out', res: 'water', amount: 0 },
      { side: E, dir: 'out', res: 'electricity', amount: 1 },
    ],
  },
  forest: {
    type: 'forest',
    name: 'Forest',
    source: false,
    produces: ['timber', 'water'],
    blurb: 'Drinks 1 water, passes the rest onward and sends 1 timber to a neighbour.',
    ports: [
      { side: W, dir: 'in', res: 'water', amount: 1 },
      { side: E, dir: 'out', res: 'water', amount: 0 },
      { side: S, dir: 'out', res: 'timber', amount: 1 },
    ],
  },
  farmland: {
    type: 'farmland',
    name: 'Farmland',
    source: false,
    produces: ['food', 'water'],
    blurb: 'Drinks 1 water, passes the rest onward and grows 1 food. More than 4 water floods it.',
    ports: [
      { side: N, dir: 'in', res: 'water', amount: 1 },
      { side: S, dir: 'out', res: 'water', amount: 0 },
      { side: E, dir: 'out', res: 'food', amount: 1 },
    ],
  },
  desert: {
    type: 'desert',
    name: 'Desert',
    source: false,
    produces: ['minerals'],
    blurb: 'The oasis needs 2 water to return, then yields 1 minerals.',
    ports: [
      { side: W, dir: 'in', res: 'water', amount: 2 },
      { side: E, dir: 'out', res: 'minerals', amount: 1 },
    ],
  },
  village: {
    type: 'village',
    name: 'Village',
    source: false,
    produces: ['prosperity'],
    blurb: 'Needs 1 water, 1 power and 1 food. Thrives with 2 water, 2 power and timber. More than 4 water floods it.',
    ports: [
      { side: W, dir: 'in', res: 'water', amount: 1 },
      { side: N, dir: 'in', res: 'electricity', amount: 1 },
      { side: E, dir: 'in', res: 'food', amount: 1 },
      { side: S, dir: 'in', res: 'timber', optional: true, amount: 1 },
    ],
  },
  crystal: {
    type: 'crystal',
    name: 'Crystal Spire',
    source: false,
    produces: ['crystal'],
    blurb: 'Once powered, it beams up to 2 units of whatever enters its relay terminal across gaps to the first island in line.',
    ports: [
      { side: S, dir: 'in', res: 'electricity', amount: 1 },
      { side: W, dir: 'in', res: 'relay', optional: true },
      { side: N, dir: 'out', res: 'crystal', amount: 2 },
    ],
  },
};

export const ISLAND_TYPES = Object.keys(ISLANDS) as IslandType[];

export const SIDE_VEC: Record<Side, [number, number]> = {
  0: [0, -1],
  1: [1, 0],
  2: [0, 1],
  3: [-1, 0],
};

export const SIDE_NAME: Record<Side, string> = { 0: 'north', 1: 'east', 2: 'south', 3: 'west' };

export function rotateSide(side: PortSide, rot: number): PortSide {
  if (side === 'D') return 'D';
  return (((side + rot) % 4) + 4) % 4 as Side;
}

export function opposite(side: Side): Side {
  return ((side + 2) % 4) as Side;
}

export function rotatedPorts(type: IslandType, rot: number): PortDef[] {
  return ISLANDS[type].ports.map((p) => ({ ...p, side: rotateSide(p.side, rot) }));
}

/** Rotation-independent identity of an island's effective port layout. */
export function portSignature(type: IslandType, rot: number): string {
  return rotatedPorts(type, rot)
    .map((p) => `${p.side}${p.dir[0]}${p.res}`)
    .sort()
    .join(',');
}

/** Islands that flood when they receive more than this much water. */
export const FLOOD_LIMIT: Partial<Record<IslandType, number>> = { farmland: 4, village: 4 };
/** Islands harmed by a volcano vent facing them on hazard worlds. */
export const HEAT_VULNERABLE: IslandType[] = ['forest', 'farmland', 'village'];
