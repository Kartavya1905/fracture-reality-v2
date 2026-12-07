# FRACTURE: Rebuild Reality

A daily 3D environmental puzzle for Reddit, built on Devvit Web and Three.js.

The world has shattered into floating islands. Every island has terminals on its edges: water, heat, power, food, timber, minerals, crystal light. Rotate and move the islands so the terminals line up. Water runs from the waterfall through the forest to the desert, heat melts the glacier, the mill wakes, the village lights up. Each island restores to full colour the moment its needs are met.

Everyone on Reddit gets the same world each day (UTC). Solve it in as few moves as you can, then see how many distinct restorations the community found and whether you were the first to discover yours.

Resources have capacity: a waterfall gives 3 water, a forest drinks 1 and passes the rest, a mill turns 2 water into power, a village needs water, power and food at once, too much water floods a farm. Beyond the daily world there is a 60-level campaign in six chapters, Architect and Survival challenges, a persistent personal world built from fragments you earn, a sandbox, and a community library of player-made puzzles that are proven solvable before they can be shared. See [docs/GAME_DESIGN.md](docs/GAME_DESIGN.md).

## How to play

| Action | Touch / mouse | Keyboard |
| --- | --- | --- |
| Select an island | Tap it | `[` `]` cycle |
| Turn 90° | **Left** (counter-clockwise) / **Right** (clockwise) | `Q` / `R` |
| Move or swap | Drag it onto the destination, or select, press **Move** and tap the destination | `M`, arrow keys |
| Deselect | Tap empty sky | `Esc` |
| Undo / redo | Buttons | `Z` / `Y` |
| Hint (costs points in the daily) | **Hint** | `H` |
| Wait one turn (Survival) | **Wait** | `W` |
| Orbit / zoom | Drag empty space, pinch / wheel | |
| Sound on / off, volumes | Speaker button; sliders in Settings | |

Taps only select: tapping another island never moves the one you had selected. Dragging an island lifts it off the board: it follows your finger, leans as it flies, a beam shows where it will land (cyan: allowed, red: not) with the new connections previewed, and it lands with a bump. Dragging empty sky or an anchored island orbits the camera. Anchored islands (bronze chains) cannot move. A dashed ring on a terminal means that input is still unmet.

## Reddit-native features

- **One world per day** for everyone, posted automatically by the scheduler at 00:05 UTC (or by a moderator menu action).
- **World Archive**: every distinct solution players find is recorded, with the first discoverer credited. It stays hidden until you solve the puzzle (spoiler protection).
- **Daily leaderboard** and streaks, all scored on the server by replaying your moves.
- **Comment my result**: a user-triggered button posts a spoiler-free score reply under the pinned daily thread, as you. Nothing is posted automatically on a player's behalf.
- **Share** and **Subscribe** actions.

## Tech

- Devvit Web 0.15 (Hono server, Redis, Scheduler), Three.js r187, Vite, TypeScript.
- Nine original low-poly island models generated procedurally in Blender 4.5 (`scripts/blender/build_islands.py`) and exported as GLB. No external or paid assets, and no CDN at runtime.
- Deterministic graph simulation shared by the client and server (`src/shared/engine`). The server replays moves and never trusts a client-reported result.
- All levels come from `scripts/validation/generate-content.ts` (`npm run content`): a per-chapter spec, a simulated-annealing designer, objectives read off the designed world, a scramble with a known inverse, and BFS for exact par where it completes. `tests/content.test.ts` replays every stored solution.

## Develop

Requires Node 24+. Blender 4.5 is needed only to rebuild the models.

```bash
npm install
npm run build          # client + server into dist/
npm run serve:local    # local harness on http://localhost:5317/game.html (in-memory store)
npm test               # unit + integration (Vitest)
npm run test:e2e       # headless Edge end-to-end against the local harness
npm run models:check   # validates the GLBs against the port definitions
npm run content        # regenerates and re-verifies every level (campaign, daily, challenges)
npm run models         # rebuilds the GLBs in Blender (add -- --hero for the splash art)
```

On Reddit: `npx devvit login`, then `npx devvit upload` and `npx devvit playtest fracture_reality_dev`. This project never runs `devvit publish`.

## Layout

```
src/shared/engine     simulation, moves, solver, scoring (pure, shared)
src/shared/puzzles    templates, content.json (all levels), daily rotation
src/shared            progression (stars, unlocks), community puzzle validator
src/server            Devvit routes + server core (Redis-backed)
src/client            splash + game pages, Three.js renderer, UI
scripts/blender       procedural island models
scripts/validation    puzzle generator, model validator, e2e runner
scripts/dev           local harness
assets/references     original concept art (read-only)
docs/                 design, status, assets, tests, submission
```

## Credits

Game design, concept art and direction by Kartavya (GitHub: Kartavya1905). Built with Claude Code. The 3D models, code and audio are original to this project. Audio is a spatial soundscape synthesised at runtime with Web Audio, with no audio files at all (see docs/AUDIO.md). Built on Reddit's Devvit Three.js template (BSD-3-Clause).
