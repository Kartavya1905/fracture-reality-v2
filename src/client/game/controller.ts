import { applyMove, replay, validateMove } from '../../shared/engine/moves';
import { initialState, occupancy, simulate } from '../../shared/engine/sim';
import type { BoardState, GeneratedPuzzle, Move, SimResult } from '../../shared/engine/types';

export type ControllerEvent =
  | { type: 'state'; move: Move | null; undo: boolean }
  | { type: 'select'; slot: number | null }
  | { type: 'invalid'; reason: string };

/** Client game state: history with undo/redo. The simulation decides outcomes; views only render them. */
export class Controller {
  readonly puzzle: GeneratedPuzzle;
  readonly start: BoardState;
  history: Move[] = [];
  redoStack: Move[] = [];
  state: BoardState;
  sim: SimResult;
  selected: number | null = null;
  private listeners: ((e: ControllerEvent) => void)[] = [];

  constructor(puzzle: GeneratedPuzzle, saved: Move[] = []) {
    this.puzzle = puzzle;
    this.start = initialState(puzzle);
    try {
      this.state = replay(puzzle, this.start, saved);
      this.history = [...saved];
    } catch {
      this.state = this.start;
    }
    this.sim = simulate(puzzle, this.state, this.history.length, puzzle.par);
  }

  on(fn: (e: ControllerEvent) => void) {
    this.listeners.push(fn);
  }
  private emit(e: ControllerEvent) {
    for (const l of this.listeners) l(e);
  }

  get moves() {
    return this.history.length;
  }
  get solved() {
    return this.sim.solved;
  }

  islandAt(slot: number): number | undefined {
    return occupancy(this.state).get(slot);
  }
  isMovable(slot: number): boolean {
    const i = this.islandAt(slot);
    return i !== undefined && !this.puzzle.islands[i]?.fixed;
  }

  select(slot: number | null) {
    if (slot !== null && this.islandAt(slot) === undefined) slot = null;
    this.selected = slot;
    this.emit({ type: 'select', slot });
  }

  /** Result of a hypothetical move, for connection previews. */
  preview(m: Move): SimResult | null {
    if (validateMove(this.puzzle, this.state, m, this.moves)) return null;
    return simulate(this.puzzle, applyMove(this.puzzle, this.state, m, this.moves), this.moves + 1, this.puzzle.par);
  }

  /** Why a move is illegal, or null. */
  whyNot(m: Move) {
    return validateMove(this.puzzle, this.state, m, this.moves);
  }

  canMove(m: Move): boolean {
    return validateMove(this.puzzle, this.state, m, this.moves) === null;
  }

  play(m: Move): boolean {
    const err = validateMove(this.puzzle, this.state, m, this.moves);
    if (err) {
      const reason: Record<string, string> = { fixed: 'That island is anchored in place.', budget: 'No moves left in the budget.', crumbled: 'That ground has crumbled away.' };
      this.emit({ type: 'invalid', reason: reason[err] ?? 'Not a valid move.' });
      return false;
    }
    this.state = applyMove(this.puzzle, this.state, m, this.moves);
    this.history.push(m);
    this.redoStack = [];
    if (m.t === 'swap') this.selected = m.b;
    this.recompute();
    this.emit({ type: 'state', move: m, undo: false });
    return true;
  }

  undo() {
    const m = this.history.pop();
    if (!m) return;
    this.redoStack.push(m);
    this.state = replay(this.puzzle, this.start, this.history);
    this.recompute();
    this.emit({ type: 'state', move: m, undo: true });
  }

  redo() {
    const m = this.redoStack.pop();
    if (!m) return;
    this.state = applyMove(this.puzzle, this.state, m, this.moves);
    this.history.push(m);
    this.recompute();
    this.emit({ type: 'state', move: m, undo: false });
  }

  reset() {
    this.history = [];
    this.redoStack = [];
    this.state = this.start;
    this.selected = null;
    this.recompute();
    this.emit({ type: 'state', move: null, undo: true });
  }

  /** Shows a stored configuration (archive inspection); not a move. */
  load(state: BoardState) {
    this.state = state;
    this.selected = null;
    this.recompute();
    this.emit({ type: 'state', move: null, undo: true });
  }

  private recompute() {
    this.sim = simulate(this.puzzle, this.state, this.history.length, this.puzzle.par);
  }
}
