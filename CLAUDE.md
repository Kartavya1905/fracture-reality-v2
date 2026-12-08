# FRACTURE V2: agent notes

Daily 3D puzzle for the Reddit Game of the Day Hackathon 2026 (deadline 2026-12-08, 6pm PST). **This is V2**, the parallel-realities development copy, on branch `feature/parallel-realities`. Devvit Web app `fracture-reality-v2` (version 0.0.1 uploaded 2026-12-07; Devvit created its own playtest sub r/fracture_reality__dev, with two underscores. Don't confuse it with V1's r/fracture_reality_dev). The stable V1 lives in `../FRACTURE` (app `fracture-reality`, r/fracture_reality_dev, git tag `fracture-v1-stable`).

## Hard rules
- Work only inside this folder. Never write to `../FRACTURE` (V1, read-only comparison only), never upload V2 as `fracture-reality`, and never install V2 to r/fracture_reality_dev (V1, one underscore). V2 is installed only in r/fracture_reality__dev. Redis keys use the `f:v2` prefix.
- `assets/references/*.png` is original artwork: read-only, never move or re-encode it.
- Never run `devvit publish` and never submit to App Review or Devpost. Use `devvit upload` and `devvit playtest` only.
- Ask the user before any public post, comment or other externally visible change.
- Never print, request or commit tokens or credentials. `.env*` is git-ignored.
- $0 budget: no paid APIs or assets, no runtime CDN, no runtime LLM.
- Commits use the repo-local noreply email that is already configured. Never use the personal Gmail.
- Don't claim something works until it has been run. Never fabricate device performance numbers.

## Commands
`npm run build` · `npm test` (Vitest) · `npm run test:e2e` (headless Edge, needs a build) · `npm run lint` · `npm run test:types` · `npm run models:check` · `npm run serve:local` (port 5417; e2e uses 5429, V1 uses 5317/5329). Blender 4.5: `blender -b --factory-startup -P scripts/blender/build_islands.py -- [--only a,b] [--no-render] [--hero]`. All levels: `npm run content` (rewrites `src/shared/puzzles/content.json`: 60 campaign, 60 daily, 10 architect, 8 survival; `REUSE=1` resumes from caches). `generated.json` + `generate-puzzles.ts` are the legacy v1 set, unused.

Windows tool PATH quirk: call node as `"C:\Program Files\nodejs\node.exe" --import tsx <file>` when `npx tsx` is unavailable.

## Architecture
- `src/shared/engine`: types, island port defs (`islands.ts`), least-fixed-point simulation (`sim.ts`), moves/replay/canonical keys (`moves.ts`), BFS solver (`solver.ts`), scoring (`score.ts`). Pure and deterministic; shared by client and server.
- `src/shared/puzzles`: `content.json` from `scripts/validation/generate-content.ts`; daily rotation from EPOCH 2026-12-01 (`daily.ts`). Engine v2 is capacity-based (integer amounts on links, see docs/GAME_DESIGN.md).
- `src/shared/progression.ts` (stars, gating, fragments, styles) and `src/shared/community.ts` (validator used by client and server). `src/server/core/modes.ts`: campaign/architect/survival completion, personal world, community library.
- `src/client/game/builder.ts`: boards for My World, Sandbox and the editor.
- `src/client/audio`: procedural sound library (`synth.ts`), pure audio rules (`profiles.ts`), spatial engine (`engine.ts`). Audio only reads simulation state. See docs/AUDIO.md.
- `src/server/core/game.ts`: all game logic over a `Store` interface (Redis in Devvit, `MemoryStore` in tests and the local harness). Idempotency uses `hSetNX`. Keys are prefixed `f:v2` (V2's own Redis; never V1 data).
- `src/client/game/main.ts`: modes (tutorial, daily, practice, inspect), HUD, results, archive. `src/client/rendering/world.ts`: scene, input, camera fit, picking.

## Parallel Realities (V2 expansion, see docs/PARALLEL_REALITIES.md)
- Engine: `Slot.r` = reality, `PuzzleDef.realities/rifts/powers/entangled`, laws in `src/shared/engine/realities.ts`, powers are moves with charges, temporal clock = `timeOf(state, made)`.
- Content: `node --import tsx scripts/validation/generate-realities.ts` writes `src/shared/puzzles/realities.json` (24 levels `r<c>-<n>` + dailies `rd-<n>`). Parallel: `ONLY=<chapter>` / `DAILY_ONLY=1 DAYS_LIST=..` (with `LEVEL_ONLY`, `SEED_FROM`, `PART`) write `scripts/validation/.realities-*.json`; `MERGE=1` joins them. From world #8 every daily world is a reality world (14-day cycle; `REALITY_FROM` in `daily.ts`).
- Level kind `realities` (server `modes.ts`), gating `realityUnlocked`, secrets via `recordSecrets` (hSetNX first discoverer).
- Client: `world.setActiveReality`, `setVision`, portals and twin threads in `world.ts`; switcher, powers, Vision and postcards in `main.ts` (`renderRealm`). Keys: 1/2/0 realities, V vision, G P L T B powers.

## Conventions
- Grid: x = east, z = south, north = -z. Rotation counts clockwise quarter turns; three.js `rotation.y = -rot·π/2`.
- Islands: 10×10, origin bottom-centre, top surface y = 2, slot spacing 12, level height 13 (an upper-tier island that hides a lower slot from the camera ghosts: `World.updateOcclusion`).
- GLB nodes: `static`, `port_<N|E|S|W|D>_<in|out>_<res>`, and animated groups `water_*`, `spin_<axis>_*`, `grow_*`, `glow_*`, `lava_*`, `float_*`, `ice_*`. If you change ports in `islands.ts`, mirror them in the Python `PORTS` dict and run `models:check`.
- Changing puzzles or the engine means regenerating the puzzle set and re-running the tests (they re-verify par). After `npm run content`, run `node --import tsx scripts/validation/fix-stars.ts` (par = fewest moves to 3 stars, impossible bonuses removed) and `scripts/validation/audit-stars.ts` (following the hints must give 3 stars in par moves on every star level).
