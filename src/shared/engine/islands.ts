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
    blurb: 'Endless spring. Feeds water south and pours down onto any island directly below.',
    ports: [
      { side: S, dir: 'out', res: 'water' },
      { side: 'D', dir: 'out', res: 'water' },
    ],
  },
  volcano: {
    type: 'volcano',
    name: 'Volcano',
    source: true,
    produces: ['heat'],
    blurb: 'Vents heat east and west. Scorches neighbouring forests and farms on hazard days.',
    ports: [
      { side: E, dir: 'out', res: 'heat' },
      { side: W, dir: 'out', res: 'heat' },
    ],
  },
  frozen: {
    type: 'frozen',
    name: 'Glacier',
    source: false,
    produces: ['water'],
    blurb: 'Heat from the west melts the reservoir, releasing water east.',
    ports: [
      { side: W, dir: 'in', res: 'heat' },
      { side: E, dir: 'out', res: 'water' },
    ],
  },
  watermill: {
    type: 'watermill',
    name: 'Watermill',
    source: false,
    produces: ['electricity', 'water'],
    blurb: 'Water flowing north to south turns the wheel. Power leaves east; water continues south.',
    ports: [
      { side: N, dir: 'in', res: 'water' },
      { side: S, dir: 'out', res: 'water' },
      { side: E, dir: 'out', res: 'electricity' },
    ],
  },
  forest: {
    type: 'forest',
    name: 'Forest',
    source: false,
    produces: ['timber', 'water'],
    blurb: 'Irrigated from the west. Passes water east and sends timber south.',
    ports: [
      { side: W, dir: 'in', res: 'water' },
      { side: E, dir: 'out', res: 'water' },
      { side: S, dir: 'out', res: 'timber' },
    ],
  },
  farmland: {
    type: 'farmland',
    name: 'Farmland',
    source: false,
    produces: ['food', 'water'],
    blurb: 'Irrigated from the north. Passes water south and sends food east.',
    ports: [
      { side: N, dir: 'in', res: 'water' },
      { side: S, dir: 'out', res: 'water' },
      { side: E, dir: 'out', res: 'food' },
    ],
  },
  desert: {
    type: 'desert',
    name: 'Desert',
    source: false,
    produces: ['minerals'],
    blurb: 'Water from the west refills the oasis and uncovers minerals, sent east.',
    ports: [
      { side: W, dir: 'in', res: 'water' },
      { side: E, dir: 'out', res: 'minerals' },
    ],
  },
  village: {
    type: 'village',
    name: 'Village',
    source: false,
    produces: ['prosperity'],
    blurb: 'Needs water (west), power (north) and food (east). Timber from the south makes it thrive.',
    ports: [
      { side: W, dir: 'in', res: 'water' },
      { side: N, dir: 'in', res: 'electricity' },
      { side: E, dir: 'in', res: 'food' },
      { side: S, dir: 'in', res: 'timber', optional: true },
    ],
  },
  crystal: {
    type: 'crystal',
    name: 'Crystal Spire',
    source: false,
    produces: ['crystal'],
    blurb: 'Powered from the south, it beams whatever enters its west terminal north, across gaps, to the first island in line.',
    ports: [
      { side: S, dir: 'in', res: 'electricity' },
      { side: W, dir: 'in', res: 'relay', optional: true },
      { side: N, dir: 'out', res: 'crystal' },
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
