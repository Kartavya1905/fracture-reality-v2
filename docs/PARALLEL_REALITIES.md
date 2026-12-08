# FRACTURE 2.0: Parallel Realities

V2 only (`feature/parallel-realities`, app `fracture-reality-v2`). V1 is untouched.

## The idea

A level is two small worlds floating side by side, each under its own law of nature. Glowing **rifts** join a side of
one island slot to a side of a slot in the other reality: whatever flows out of one end arrives at the other, exactly
as if the two islands were neighbours. Nothing else crosses. Every expansion level is proved **interconnected**: with
the rifts (and the cross-reality powers) removed it has no solution, so the realities must be solved together.

## Laws (data, `src/shared/engine/realities.ts`)

| Law | Rule (exact numbers) |
| --- | --- |
| Prime | Natural laws. Mills make at most 2 power. |
| Inverse | Gravity reversed: waterfall pours and cascades go one level **up**. |
| Cryogenic | Waterfalls are frozen and produce nothing; water only comes from glaciers melted by heat. |
| Infernal | Waterfalls give 1 less water; volcano vents scorch forests, farms and villages they face. |
| Quantum | Crystals beam without power and reach 8 slots instead of 4. |
| Temporal | Ground collapses on a schedule, counted in clock turns. |
| Eclipse | A watermill makes at most 1 power. |

## Powers (moves with charge budgets)

| Power | Key | Effect |
| --- | --- | --- |
| Gravity Flip | G | Toggle gravity in the reality being viewed. |
| Phase Shift | P | Send the selected island to a slot in the other reality (swapping with any island there). Dragging an island onto the other reality does the same. |
| Quantum Link | L | Aim the selected crystal at any island in any reality. It still carries only what feeds it (at most 2). |
| Thermal Inversion | T | Cool the reality being viewed: vents drop to 1 heat and stop scorching; drought ends. |
| Temporal Rewind | B | The clock goes back two turns: pending collapses wait (fallen islands stay lost, charges stay spent). |

**Entanglement**: two islands in different realities share one fate. Turning one turns the other (same or opposite
direction); moving one moves the other by the same or mirrored offset. If the twin cannot follow, nothing happens
(the move is atomic and rejected with a reason).

## Conservation and determinism

Rifts and quantum links are ordinary edges in the same least-fixed-point flow solver as V1: every unit has one
source, outputs are capacity-limited, and any loop (including one that crosses realities) is stalled and carries
nothing. The state (placements, rotations, gravity and cooling bitmasks, quantum links, charges spent, clock) has a
canonical key, so search, replay, hints and server verification are deterministic.

## Content (`scripts/validation/generate-realities.ts` → `src/shared/puzzles/realities.json`)

Six chapters of four levels: Two Skies (rifts), Crossing Currents (Infernal, Eclipse, Thermal Inversion, Phase
Shift), Upside Down (Inverse, Gravity Flip), Bound Pairs (entanglement, Quantum), Borrowed Time (Temporal, Rewind),
The Multiverse (Quantum Link and combined laws). Fourteen advanced reality dailies join the daily rotation: world
4 was two-reality, and from world #8 every daily world is (see "Flagship pass").

Each level is generated and then validated:

1. A designer anneals a solved world using real moves (so entangled pairs stay consistent) and the chapter's powers.
2. Objectives are read off that world; the board is scrambled with legal moves and every power is reset.
3. Breadth-first search gives the exact 3-star par and the stored witness solution (used by hints).
4. Rejected unless: the start is unsolved; the world is interconnected (no solution without rifts, phase and links);
   the chapter's featured power is necessary (no solution with zero charges); for temporal levels, no solution without
   a rewind; for entanglement levels, the witness moves the entangled pair; par is in the chapter's range.

`tests/realities-content.test.ts` re-checks all of this for every shipped level.

## Secrets and the community

Six secret transformations are read off the simulation (`secretsOf` in `sim.ts`): Amethyst Oasis, Glacial Aurora,
Enchanted Forest, Obsidian Garden, Skyfall Spring, World Harmony. Each level lists the secrets its verified
witness solution reaches, and the merged set reaches all six. The server only records a secret from its own
replay of a verified, solved move list. A player's first sighting and the community's **first discoverer** are both
claimed with `hSetNX`, so concurrent completions race on one Redis field and exactly one player wins.

## Presentation

Both realities are real 3D islands in one scene; the camera frames the active one and glides between them (instant
with Reduce motion). Each reality has a glowing plate in its law colour; the page sky follows the active law. Portals
stand on every rift side, coloured by the reality they open onto; rift and quantum flows arc between realities.
Entangled twins are joined by a violet thread. Reality chips show a dot while a reality still has a dormant island.
**Reality Vision** (V): Normal, Resource (dormant islands greyed, all terminals shown), Hazard (scorched, flooded
and doomed islands red), Quantum (rifts, crystals and twins glow).

**Tiers without blind spots.** Levels sit 13 units apart (islands are up to ~7 tall), leaving a clear gap. Whenever
an upper island stands between the camera and a lower slot (island or empty drop spot), it fades to a see-through
ghost that casts no shadow, so both tiers read from any angle. Taps reach a solid island seen through a ghost; when a
tap covers both, the island whose top centre is nearer the pointer wins, so the ghost stays selectable.

Audio: island sounds are spatial, so gliding to another reality crossfades the mix by distance. Crossing plays a
whoosh at that reality's signature pitch; each power and each discovery has its own cue.

When a two-reality level is restored the camera pulls back to show every reality alive together before the result.

## Flagship pass (2026-12-07)

- **Butterfly Paradox** (`PuzzleDef.paradox`): Thermal Inversion conserves heat. Every reality that is not cooled, while
  another is, becomes *overheated*: its vents burn, its frozen springs thaw and its waterfalls lose 1 unit
  (`OVERHEAT`). The same action helps one world and harms the other.
- **Signature challenge** `rs-1` *The Divided Kingdom* (`scripts/validation/signature-level.ts` → `signature.json`).
  It is hand-designed and open to everyone from the home screen, with no progression needed. The solver proves:
  - exact par 6;
  - Thermal, the rift and the paradox are each required;
  - cooling Frost instead is unsolvable;
  - the harm costs exactly one move.
- **Reality-led daily:** from world #8 every daily world is a two-reality world, cycling through 14 dailies with no
  repeat inside a cycle (deterministic, `dailyPuzzle`). The 60 single-reality worlds stay as **Classic Fracture**.
- **Forecast:** before a gravity or thermal power, a card lists what it does in *every* reality, computed by
  `applyMove` + `simulate` (law lines, then the islands that start or stop burning, thaw, freeze, come alive or go dormant).
- **Entanglement preview:** while dragging an entangled island, the real `applyMove` result places a violet ring
  where its twin will land, with a status line ("Its twin moves too, mirrored").
- **Power effects:** law-coloured sweep rings (gravity cyan, rewind gold, thermal), particle streams across the
  fracture (heat, phase, link). They are skipped with Reduce motion.
- **Climate visuals:** frozen springs render as ice, vents glow by heat (cooled 0.25, normal 1, overheated 1.9).
- **Reality Vision legend:** each lens lists, per reality, in words and icons:
  - Resource: alive count, shortfalls by resource;
  - Hazard: cooled, overheated, burning vents, frozen springs, scorched, flooded, crumbling;
  - Quantum: rifts, entangled, crystals, reversed gravity, pending temporal events.
- **Discovery archive:** undiscovered secrets show as silhouettes. Each entry says who found it first
  (`firstFinders`, read from the server's `hSetNX` records) or that no one in this community has found it yet.
- **Restoration sequence:** after the result is saved, each reality lights up in turn and energy crosses the
  rifts (about 2.4 s). Tap, Skip or any key ends it, and Reduce motion replaces it with a 0.4 s pause. Where an image
  postcard cannot be saved (the embedded Reddit view), **Copy result** gives a text summary.
