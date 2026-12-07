# Implementation status

Updated 2026-12-07 UTC. "Verified" means exercised by a test or a recorded run (see TEST_REPORT.md).

## Expansion (gameplay and content)
| Area | Status |
| --- | --- |
| Capacity simulation (engine v2) | ✅ verified: integer flows, pass-through amounts, shortages, floods, scorching, drought/monsoon/heatwave, stalled cycles, conservation, prosperity (`tests/capacity.test.ts`) |
| Campaign | ✅ 60 levels in 6 chapters, 3–18 islands, gradual mechanics, teaching tips, gating, stars. Every stored solution is replayed (`tests/content.test.ts`); played in the browser (e2e) |
| Daily Fracture | ✅ 60 generated worlds (two months), replay-verified, with exact BFS par and solution counts where the search completes. Primary action on the home screen; streaks, archive and leaderboard unchanged |
| Architect | ✅ 10 blueprints: move budget, prosperity score, stars against an exhaustive optimum, per-blueprint leaderboard (server + e2e) |
| Survival | ✅ 8 levels: timed crumbling ground, Wait move, amber/red warnings, falling islands (engine, server, e2e) |
| My World | ✅ persistent board in Redis. Fragments unlock from campaign and daily progress, plus 6 cosmetic styles; the server validates layouts (server + e2e reload) |
| Sandbox | ✅ every island type, any condition, local only. Built on the same board code as My World and the editor; no dedicated e2e scenario |
| Community | ✅ editor → goals → scramble → BFS → shared validator → publish (5/day) → library → play → discoveries → explore solutions → user-triggered invite comment. Covered by server tests and e2e; the comment is stubbed in the local harness |
| Start screen | ✅ desktop and phone layouts checked with screenshots |
| 3D | ✅ instanced rock-shard backdrop (one draw call), flow-weighted conduits, raised terraces in My World and the editor, colour styles, falling islands. Existing adaptive quality kept. No new Blender models |

## Platform (unchanged from v1 unless noted)
| Area | Status |
| --- | --- |
| Devvit app | `fracture-reality`, private uploads only, playtest r/fracture_reality_dev |
| Server routes | added `/api/profile`, `/api/level`, `/api/architect/:id`, `/api/world`, `/api/community…` beside the original daily routes; mirrored in the local harness |
| Models | 9 procedural GLBs (Blender 4.5), validated |
| Compliance | no paid or external assets, no runtime LLM, no automatic posting for users, no `devvit publish` |

## Known limitations
- Some daily and late-campaign pars come from the constructed solution because the exhaustive search did not finish. Players can sometimes beat those pars, and every level is always solvable within par.
- The daily rotation repeats after 60 days. `REUSE=1 DAYS=120 npm run content` extends it from the cache.
- Real-device frame rates are not measured. Headless software rendering reports about 60 fps, which says nothing about phones.
- Reddit-only behaviour (sign-in prompt, share sheet, comments posted as the user, scheduler) can only be checked in the playtest.
- A player who taps a second island while one is selected swaps the two (the documented control). Undo is one tap away.
