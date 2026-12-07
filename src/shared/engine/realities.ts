/**
 * realities.ts: the data-driven laws of parallel realities and the helpers the simulation, move rules,
 * renderer, audio and UI share. Every law is a fixed set of numbers: nothing here is random.
 */
import type { BoardState, Power, PuzzleDef, RealityLaw, Slot } from './types';

export type LawSpec = {
  name: string;
  /** Accent colour (UI chips, portals) and sky/fog colour for the renderer. */
  color: string;
  sky: string;
  /** Tint mixed into island materials (null: natural palette). */
  tint: string | null;
  /** 1: water falls down. -1: water rises (pours and cascades go up a level). */
  gravity: 1 | -1;
  /** Added to every waterfall output (never below 0). */
  waterfall: number;
  /** Waterfalls are frozen solid and produce nothing; water must come from melted glaciers or other realities. */
  frozenSprings: boolean;
  /** Volcano vents scorch forests, farms and villages they face. */
  hazards: boolean;
  /** Most power a watermill can make. */
  powerCap: number;
  /** How far a crystal beam reaches. */
  beamRange: number;
  /** Crystals beam without electricity. */
  freeBeams: boolean;
  /** Ground here follows the puzzle's collapse schedule (survival-style events). */
  timed: boolean;
  /** One-line rule shown in the tutorial and the reality chip. */
  rule: string;
};

export const LAWS: Record<RealityLaw, LawSpec> = {
  prime: { name: 'Prime', color: '#d9b27a', sky: '#0b1326', tint: null, gravity: 1, waterfall: 0, frozenSprings: false, hazards: false, powerCap: 2, beamRange: 4, freeBeams: false, timed: false, rule: 'Natural laws: water falls, heat melts ice, mills make up to 2 power.' },
  inverse: { name: 'Inverse', color: '#4fd6e8', sky: '#0a1430', tint: '#6f8dff', gravity: -1, waterfall: 0, frozenSprings: false, hazards: false, powerCap: 2, beamRange: 4, freeBeams: false, timed: false, rule: 'Gravity is reversed: waterfalls pour up and streams cascade onto the island above.' },
  cryo: { name: 'Cryogenic', color: '#cfe8ff', sky: '#0d1a2a', tint: '#bfe3ff', gravity: 1, waterfall: 0, frozenSprings: true, hazards: false, powerCap: 2, beamRange: 4, freeBeams: false, timed: false, rule: 'Every spring is frozen solid: water only comes from glaciers melted by heat.' },
  infernal: { name: 'Infernal', color: '#ff6a2b', sky: '#1a0806', tint: '#ff7a4a', gravity: 1, waterfall: -1, frozenSprings: false, hazards: true, powerCap: 2, beamRange: 4, freeBeams: false, timed: false, rule: 'Scorching: waterfalls give 1 less water and volcano vents burn forests, farms and villages they face.' },
  quantum: { name: 'Quantum', color: '#b78cff', sky: '#120a26', tint: '#b78cff', gravity: 1, waterfall: 0, frozenSprings: false, hazards: false, powerCap: 2, beamRange: 8, freeBeams: true, timed: false, rule: 'Crystals beam without power and reach twice as far.' },
  temporal: { name: 'Temporal', color: '#c9a45a', sky: '#15110a', tint: '#d8bd7a', gravity: 1, waterfall: 0, frozenSprings: false, hazards: false, powerCap: 2, beamRange: 4, freeBeams: false, timed: true, rule: 'Time is unstable: marked ground collapses after a set number of moves.' },
  eclipse: { name: 'Eclipse', color: '#8fa3c8', sky: '#05070f', tint: '#7d8fb8', gravity: 1, waterfall: 0, frozenSprings: false, hazards: false, powerCap: 1, beamRange: 4, freeBeams: false, timed: false, rule: 'The sun is gone: a watermill makes at most 1 power, so villages need power from elsewhere.' },
};

export const POWERS: Record<Power, { name: string; key: string; rule: string }> = {
  gravity: { name: 'Gravity Flip', key: 'G', rule: 'Reverse gravity in the reality you are viewing: water pours and cascades the other way.' },
  phase: { name: 'Phase Shift', key: 'P', rule: 'Send the selected island to a slot in another reality (swapping with any island there).' },
  link: { name: 'Quantum Link', key: 'L', rule: 'Aim the selected crystal at any island, in any reality. It still carries only what feeds it, at most 2.' },
  thermal: { name: 'Thermal Inversion', key: 'T', rule: 'Cool the reality you are viewing: volcano vents drop to 1 heat and stop scorching; drought ends.' },
  rewind: { name: 'Temporal Rewind', key: 'B', rule: 'Turn the temporal clock back 2 turns: recent collapses are undone (fallen islands stay lost) and happen again later.' },
};

/** Thermal inversion: what cooling does, in numbers. */
export const COOLED = { volcanoHeat: 1, hazards: false, endsDrought: true } as const;

export const realityCount = (p: PuzzleDef) => Math.max(1, p.realities?.length ?? 1);
export const realityOf = (s: Slot) => s.r ?? 0;
export const lawOf = (p: PuzzleDef, r: number): RealityLaw => p.realities?.[r]?.law ?? 'prime';
export const isMulti = (p: PuzzleDef) => realityCount(p) > 1;

/** The effective law of reality r once the player's gravity flips and thermal inversions are applied. */
export function effectiveLaw(
  p: PuzzleDef,
  state: BoardState,
  r: number
): LawSpec & { cooled: boolean; flipped: boolean; baseHazards: boolean; overheated: boolean } {
  const base = LAWS[lawOf(p, r)];
  const flipped = !!((state.grav ?? 0) & (1 << r));
  const cool = state.cool ?? 0;
  const cooled = !!(cool & (1 << r));
  // Butterfly Paradox: heat removed from a cooled reality lands in every reality that is not cooled.
  const overheated = !!p.paradox && !cooled && (cool & ~(1 << r)) !== 0;
  return {
    ...base,
    gravity: (flipped ? -base.gravity : base.gravity) as 1 | -1,
    hazards: cooled ? COOLED.hazards : base.hazards || overheated,
    waterfall: cooled && COOLED.endsDrought ? Math.max(0, base.waterfall) : base.waterfall - (overheated ? OVERHEAT.drought : 0),
    frozenSprings: base.frozenSprings && !overheated,
    cooled,
    flipped,
    baseHazards: base.hazards,
    overheated,
  };
}

/** What displaced heat does to a reality that is not cooled (Butterfly Paradox levels only). */
export const OVERHEAT = { drought: 1 } as const;

/** Charges left for a power. */
export const chargesLeft = (p: PuzzleDef, state: BoardState, power: Power) => (p.powers?.[power] ?? 0) - (state.used?.[power] ?? 0);
