# Implementation status

Updated 2026-12-08 UTC. "Verified" means exercised by a test or a recorded run (see TEST_REPORT.md).

## V2: Parallel Realities (this copy only; see PARALLEL_REALITIES.md)
| Area | Status |
| --- | --- |
| Engine | ✅ verified: realities, rifts, 7 data-driven laws, 5 powers with charges, atomic entanglement, temporal clock + rewind, cross-reality loops stalled, canonical keys, solver over powers (`tests/realities.test.ts`). All V1 levels and tests unchanged |
| Content | ✅ 24 two-reality levels in 6 chapters + 14 reality dailies (from world #8 every daily world, 14-day cycle; before that every 4th) + the signature level `rs-1`. Exact BFS par on all of them. Each one re-verified by tests: witness replays to 3★ in exactly par, interconnected (no solution without rifts/phase/link), chapter power necessary, every secret reachable (`tests/realities-content.test.ts`) |
| Server | ✅ level kind `realities`, gating, replay verification, secrets only from the server replay, first discoverer via `hSetNX` (concurrency test), daily discoveries |
| Client | ✅ both realities in 3D with camera glide, law plates and sky, portals, rift/quantum arcs, twin threads, switcher with pending dots, power buttons, Reality Vision (4 modes, with a legend), hints that jump to the right reality, phone layout. Played through the real controls in e2e (rifts, thermal, gravity, entanglement, link, phase, rewind) |
| Audio | ✅ crossing whoosh per law, one cue per power, discovery chord; spatial mix follows the camera between realities. ⚠️ not heard on a device |
| Restoration and postcards | ✅ the camera pulls back over every reality on a win (instant with Reduce motion). Then the skippable restoration sequence. Postcard image (3D snapshot + title, stars, secrets) only where the page can share or download a file; inside the embedded Reddit view, Copy result gives a text summary instead |
| Not built | Living worlds (optional) and a scripted multi-shot cinematic. The community editor still makes one-reality puzzles |

## Expansion (gameplay and content)
| Area | Status |
| --- | --- |
| Capacity simulation (engine v2) | ✅ verified: integer flows, pass-through amounts, shortages, floods, scorching, drought/monsoon/heatwave, stalled cycles, conservation, prosperity (`tests/capacity.test.ts`) |
| Campaign | ✅ 60 levels in 6 chapters, 3–18 islands, gradual mechanics, teaching tips, gating, stars. Every stored solution is replayed (`tests/content.test.ts`); played in the browser (e2e) |
| Daily Fracture | ✅ 60 single-reality worlds, replay-verified, exact BFS par on all 60. Since world #8 they are kept as Classic Fracture and the daily rotation is two-reality. Primary action on the home screen; streaks, archive and leaderboard unchanged |
| Architect | ✅ 10 blueprints: move budget, prosperity score, stars against an exhaustive optimum, per-blueprint leaderboard (server + e2e) |
| Survival | ✅ 8 levels: timed crumbling ground, Wait move, amber/red warnings, falling islands (engine, server, e2e) |
| My World | ✅ persistent board in Redis. Fragments unlock from campaign and daily progress, plus 6 cosmetic styles; the server validates layouts (server + e2e reload) |
| Sandbox | ✅ every island type, any condition, local only. Built on the same board code as My World and the editor; no dedicated e2e scenario |
| Community | ✅ editor → goals → scramble → BFS → shared validator → publish (5/day) → library → play → discoveries → explore solutions → user-triggered invite comment. Covered by server tests and e2e; the comment is stubbed in the local harness |
| Stars and hints | ✅ par on star levels is the fewest moves to 3 stars; Hint steers to the 3-star world along the level's verified solution (works on the largest levels); the daily hint spends up to 6 moves over par on a bonus. Audited on all 128 levels (`scripts/validation/audit-stars.ts`, unit tests) |
| Level saves | ✅ every campaign/survival/architect result is written to the device first (per Reddit account), then confirmed by the server. A refused or failed save is queued and replayed in order on the next load, before the next save, and when the connection returns; the result card says so. Next level opens from the result just earned, and a locked Next is greyed out with the reason (`src/client/game/records.ts`, unit + e2e) |
| Start screen | ✅ desktop and phone layouts checked with screenshots |
| 3D | ✅ instanced rock-shard backdrop (one draw call), flow-weighted conduits, raised terraces in My World and the editor, colour styles, falling islands. Existing adaptive quality kept. No new Blender models |

## Spatial audio
| Area | Status |
| --- | --- |
| Engine | ✅ one AudioContext and one three.js listener on an ear between the orbit target and the camera; PositionalAudio emitters anchored to real model nodes; 7 buses, limiter, voice cap, virtualisation, occlusion, air absorption (`docs/AUDIO.md`) |
| Island profiles | ✅ 9 distinct, driven by the simulation (water, heat, power, restoration), plus wet-link streams and quantum bridges. Unit-tested rules; e2e confirms layers change when a world is restored |
| Chain reactions | ✅ dependency-ordered stagger for visuals and sound together (unit-tested on a shipped volcano → ice → mill level) |
| Interaction cues | ✅ select, pickup, drag air, drop back, rotate + lock, snap, 8 connection types, invalid, undo, redo, reset, hint, achievement, streak, fragment, completion; material-tinted. Trigger counts are checked in e2e |
| Settings and lifecycle | ✅ HUD mute, 5 sliders, persistence, gesture-only unlock, suspend when hidden or muted, rebuild on level change without leaks, no-Web-Audio fallback (e2e) |
| Assets | ✅ 0 bytes bundled; all procedural and original (`docs/AUDIO_MANIFEST.md`). FFmpeg is not installed and was not needed |
| Listening quality | ⚠️ not verified by ear: this environment has no audio output. Measured peak, loudness, seams and spatial levels only. See the checklist in `docs/AUDIO.md` |

## Platform (unchanged from v1 unless noted)
| Area | Status |
| --- | --- |
| Devvit app | V2 is its own app `fracture-reality-v2` (Redis prefix `f:v2`), v0.0.1 uploaded 2026-12-07 and installed in r/fracture_reality__dev; the owner played the signature challenge inside Reddit. Private upload only, never published. V1 stays `fracture-reality` on r/fracture_reality_dev |
| Server routes | added `/api/profile`, `/api/level`, `/api/architect/:id`, `/api/world`, `/api/community…` beside the original daily routes; mirrored in the local harness |
| Models | 9 procedural GLBs (Blender 4.5), validated |
| Compliance | no paid or external assets, no runtime LLM, no automatic posting for users, no `devvit publish` |

## Known limitations
- For 17 of the 60 Classic campaign levels and 1 of the 10 Architect blueprints the exhaustive search hit its limit, so par is the best known solution, not a proven optimum. Players can sometimes beat those pars, and every level is always solvable within par. All dailies (60 single-reality, 14 two-reality), all 24 Parallel Realities levels, the signature level and the Survival levels have exact BFS pars.
- From world #8 the daily rotation cycles through 14 reality dailies, so a world returns every 14 days.
- Audio has not been heard on a real device, and the inline-feed vs expanded web-view behaviour in the Reddit apps is unverified. Locked-screen audio on iOS is unreliable, so we suspend.
- Real-device frame rates are not measured. Headless software rendering gives 5–60 fps depending on the scene, which says nothing about phones.
- Inside Reddit only the signature challenge on desktop has been checked (by the owner). The phone app, share sheet, comments posted as the user and the scheduler are still unchecked.

## Flagship pass (2026-12-07)
Done and tested:
- Butterfly Paradox.
- Signature challenge `rs-1`, open to everyone from the home hero.
- Reality-led daily from world #8 (14-day cycle). The 60 one-reality worlds are kept as Classic Fracture.
- Forecast across realities.
- Entanglement drag preview.
- Power sweeps and streams.
- Climate visuals.
- Reality Vision legend.
- Discovery archive (silhouettes, real first finders).
- Skippable restoration sequence.
- Copy-result text fallback.
- Narrow-phone HUD fix.

See PARALLEL_REALITIES.md ("Flagship pass") and TEST_REPORT.md.

**Model vs reference audit** (`docs/qa/models-*.png`, reference sheets beside the Blender previews):
- **What matches:** each GLB follows its reference layout:
  - pond and path forest;
  - cliff waterfall with a plunge pool;
  - courtyard village with a clock tower;
  - oasis with ruins;
  - cross-irrigated farmland;
  - watermill;
  - frozen lake;
  - volcano with lava cracks;
  - crystal altar.
- **What is simpler:** the GLBs are lower-detail. They have fewer props and flat materials.
- **Largest gaps:**
  - **crystal** (pale prisms instead of clustered faceted purple crystals);
  - **frozen** (white blocks instead of blue ice crystals);
  - **volcano** (no glowing crater pool; in game the lava glow is added at runtime by heat).
- These were left as they are. The models pass `models:check` and the mobile triangle budget, and rebuilding them the day before the deadline risked the verified gameplay.
- No new Photoshop assets are required. If time allows after submission, the three islands above should get a Blender pass first.
