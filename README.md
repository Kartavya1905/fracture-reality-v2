# FRACTURE: Parallel Realities

A daily 3D puzzle inside a Reddit post, built on Devvit Web and Three.js. **Two realities, one fractured universe.**

The world has shattered into floating islands, and in V2 it is also split in two. Two small worlds float side by side across a glowing fracture, each under its own law of nature. Rotate and move the islands until their terminals line up, so water, heat and power flow again: within one world, and across the rifts into the other. Fixing one reality can break the other.

| | |
| --- | --- |
| Play on Reddit | https://www.reddit.com/r/fracture_reality__dev/comments/1yfn3l6/fracture_world_8_frostfire_gate/ (playtest sub: https://www.reddit.com/r/fracture_reality__dev/) |
| App | https://developers.reddit.com/apps/fracture-reality-v2 (v0.0.1, private upload; not published, not in App Review) |
| Code | https://github.com/Kartavya1905/fracture-reality-v2 |

![Home screen: the signature challenge leads](docs/evidence/01-home.png)

## What makes it different

### Parallel realities and cross-dimensional dependencies
Every Parallel Realities level is two worlds in one 3D scene. **Rifts** join a side of a slot in one reality to a side of a slot in the other: whatever flows out of one end arrives at the other, as if the two islands were neighbours. Every one of these levels is proved **interconnected** by the solver: with the rifts and cross-reality powers removed, it has no solution. So you can't solve one world and then the other; they depend on each other.

![The Divided Kingdom: two realities across the fracture](docs/evidence/02-signature-challenge.png)

Seven laws are data in `src/shared/engine/realities.ts`:

| Law | Rule |
| --- | --- |
| Prime | Natural laws. Mills make at most 2 power. |
| Inverse | Gravity reversed: waterfalls pour up, cascades go one level up. |
| Cryogenic | Every spring is frozen; water only comes from glaciers melted by heat. |
| Infernal | Waterfalls give 1 less water; volcano vents burn forests, farms and villages they face. |
| Quantum | Crystals beam without power and reach twice as far. |
| Temporal | Marked ground collapses after a set number of moves. |
| Eclipse | A watermill makes at most 1 power. |

### The Butterfly Paradox
Heat can't be destroyed, only moved. On paradox levels, **Thermal Inversion** cools one reality, and the heat lands in the other: its frozen springs thaw (good), but its vents wake and burn what they face (bad). Before you commit, a forecast computed by the real engine lists what the power would change in *both* worlds.

![Butterfly Paradox forecast: cooling either world, and what happens to both](docs/evidence/11-butterfly-paradox-forecast.png)

![Cooling Infernal: the heat streams across the fracture into Cryogenic](docs/evidence/03-two-connected-realities-heat-crossing.png)

### Signature challenge: The Divided Kingdom
A hand-made two-reality level that teaches the paradox in six moves. It is open to everyone from the home screen, with no progression needed. Ember (Infernal) burns without water; Frost (Cryogenic) holds water it can't use. The plan: line both worlds up, cool Ember, then move Ember's farm onto the rift's landing spot and Frost's forest out of the path of the vent the heat just woke. `scripts/validation/signature-level.ts` checks with exhaustive search that:
- par is exactly 6;
- Thermal Inversion, the rift and the paradox are each required;
- cooling Frost instead is a dead end.

### Reality powers
Powers are moves with a charge budget, so the solver, hints and server replay treat them like any other move.

| Power | Key | Effect |
| --- | --- | --- |
| Gravity Flip | G | Reverse gravity in the reality you're viewing. |
| Phase Shift | P | Send the selected island to a slot in the other reality (swapping with any island there). |
| Quantum Link | L | Aim the selected crystal at any island in either reality. |
| Thermal Inversion | T | Cool the reality you're viewing: vents drop to 1 heat and stop burning. |
| Temporal Rewind | B | Turn the temporal clock back two turns. |

![Gravity Flip: the cyan sweep over the flipped reality](docs/evidence/04-gravity-flip.png)

### Quantum entanglement
Two islands in different realities can share one fate: turning one turns its twin, and moving one moves its twin by the same or a mirrored offset. If the twin can't follow, the move is rejected with a reason. While you drag, a violet ring shows where the twin will land, computed with the same `applyMove` the server uses.

![Dragging an entangled island: the violet ring marks where its twin lands](docs/evidence/06-entangled-preview.png)

### Temporal mechanics
On Temporal levels, marked ground crumbles after a set number of moves on a shared clock. Temporal Rewind turns the clock back two turns: pending collapses wait, but fallen islands stay lost and spent charges stay spent.

### Reality Vision
Press **V** to cycle the lenses: Normal, Resource, Hazard and Quantum. Each lens comes with a legend in words and icons for every reality, not colour alone. Resource shows how many islands are alive and what's short. Hazard shows what's cooled, overheated, burning, frozen, flooded or crumbling. Quantum shows the rifts, twins, crystals, reversed gravity and pending temporal events.

![Hazard Vision with its legend](docs/evidence/07-reality-vision-hazard-legend.png)

### Restoration
When a two-reality world is restored, each reality lights up in turn and energy crosses the rifts (about 2.4 s; tap, Skip or any key ends it, and Reduce motion replaces it with a short pause). The result card follows.

![Restoration: both realities alive again](docs/evidence/08-restoration-sequence.png)

![Result card for the signature challenge](docs/evidence/12-result-card.png)

### Community discoveries
- **The same world for everyone, every day (UTC).** From world #8, every daily world is a two-reality world, rotating through 14 reality dailies with no repeat inside a cycle.
- **World Archive.** Every distinct solution players find is recorded, with the first discoverer credited. It stays locked until you solve the world yourself.
- **Discovery Archive.** Six secret transformations (such as Obsidian Garden and World Harmony) can be found. Undiscovered ones show as silhouettes, and each discovered one names its real first finder. The server records a secret only from its own replay of a verified solve, and the first finder is claimed atomically (`hSetNX`), so exactly one player wins a race.
- **Daily ritual.** Streaks, a leaderboard, and a user-triggered, spoiler-free "comment my result" reply. Nothing is posted on a player's behalf automatically.

![Discovery archive: silhouettes and real first finders](docs/evidence/09-community-discovery-archive.png)

### Spatial audio that follows the camera
All sound is synthesised in the browser: 27 seeded procedural loops plus one-shots, with **0 bytes of audio files**. Every island is a positional sound source anchored to its real model (the waterfall's water, the volcano's crater, the mill's wheel). The listener sits between the orbit target and the camera, so orbiting swaps left and right, and zooming in makes the world louder. Islands hidden behind others are muffled. Gliding to the other reality crossfades the mix by distance, and each law and power has its own cue. See [docs/AUDIO.md](docs/AUDIO.md).

### Procedural Blender models
The nine islands (waterfall, forest, desert oasis, glacier, volcano, watermill, farmland, village, crystal spire) are original low-poly models generated by a Python script in Blender 4.5 (`scripts/blender/build_islands.py`) from my own concept art, and exported as GLB (2.4 MB in total). `npm run models:check` validates every terminal against the engine's port definitions.

### Phones
Phones get the same game, laid out for one hand. The layout is checked at 360×800, 390×844 and 430×932 for overflow, off-screen buttons and overlapping panels, and touch targets are at least 44 px.

<img src="docs/evidence/10-mobile-390x844.png" alt="The signature challenge on a 390×844 phone" width="300">

## How to play

| Action | Touch / mouse | Keyboard |
| --- | --- | --- |
| Select an island | Tap it | `[` `]` cycle |
| Turn 90° | **Left** / **Right** | `Q` / `R` |
| Move or swap | Drag it onto the destination, or press **Move** and tap the destination | `M`, arrow keys |
| Switch reality | Reality buttons (Infernal / Cryogenic / Both) | `1` `2` `0` |
| Reality Vision | **Vision** button | `V` |
| Powers | Power buttons | `G` `P` `L` `T` `B` |
| Undo / redo | Buttons | `Z` / `Y` |
| Hint | **Hint** | `H` |
| Orbit / zoom | Drag empty space, pinch / wheel | |
| Sound, volumes | Speaker button; sliders in Settings | |

Taps only ever select, so a stray tap never moves an island.

## Also in the game
- **Classic Fracture:** the original single-reality game with a 60-level campaign in six chapters and the 60 single-reality daily worlds.
- **Parallel Realities campaign:** 24 two-reality levels in six chapters (Two Skies, Crossing Currents, Upside Down, Bound Pairs, Borrowed Time, The Multiverse).
- **Architect** (10 blueprints) and **Survival** (8 levels) challenges, **My World** (a persistent personal board), a **Sandbox**, and a **community level editor** whose puzzles are proven solvable before they can be shared.

## How it's built
- Devvit Web 0.15 (Hono server, Redis, Scheduler), Three.js, Vite, TypeScript. No paid or external assets, no CDN at runtime, no runtime LLM.
- One deterministic simulation (`src/shared/engine`) is shared by the client and the server. The server replays every move list and never trusts a client-reported result.
- **Pars.** Breadth-first search gives the exact par for all 24 Parallel Realities levels, all 14 reality dailies, the signature level, the 60 single-reality dailies, the 8 Survival levels and 9 of the 10 Architect blueprints. For 17 of the 60 Classic campaign levels and 1 Architect blueprint the search hit its limit, so par comes from the best known solution and isn't proven optimal. On every star level, following the hints gives 3 stars in exactly par moves (`scripts/validation/audit-stars.ts`, 128/128).
- **Tests:** 219 unit and integration tests (Vitest) and a headless-browser end-to-end suite (139 checks, all passing on 2026-12-08) that plays through the real controls. See [docs/TEST_REPORT.md](docs/TEST_REPORT.md).

## Develop

Requires Node 24+. Blender 4.5 is needed only to rebuild the models.

```bash
npm install
npm run build          # client + server into dist/
npm run serve:local    # local harness on http://localhost:5417/game.html (in-memory store)
npm test               # unit + integration (Vitest)
npm run test:e2e       # headless Edge end-to-end against the local harness
npm run models:check   # validates the GLBs against the port definitions
```

On Reddit: `npx devvit login`, `npx devvit upload`, then `npx devvit playtest fracture_reality__dev`. This project never runs `devvit publish`.

## Screenshots
The images above are captured from the real game build (`npm run serve:local`) in headless Edge with software WebGL, by `scripts/validation/evidence.ts`; they are not concept art. A capture from the live Reddit post is in [docs/evidence/reddit/](docs/evidence/reddit/). See [docs/evidence/README.md](docs/evidence/README.md).

## Docs
[PARALLEL_REALITIES.md](docs/PARALLEL_REALITIES.md) (design) · [GAME_DESIGN.md](docs/GAME_DESIGN.md) · [AUDIO.md](docs/AUDIO.md) · [IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md) · [TEST_REPORT.md](docs/TEST_REPORT.md) · [SUBMISSION.md](docs/SUBMISSION.md)

## Credits
Game design, concept art and direction by Kartavya (GitHub: Kartavya1905). Built with Claude Code. The 3D models, code and audio are original to this project. Built on Reddit's Devvit Three.js template (BSD-3-Clause).
