# Implementation status

Updated 2026-12-07 UTC. "Verified" means it was exercised by a test or a recorded run (see TEST_REPORT.md).

| Phase | Status |
| --- | --- |
| 0 Environment | ✅ Node 24, Devvit CLI 0.15.4, Blender 4.5 (winget), Three.js template integrated manually (`devvit init` needs the web wizard) |
| 1 Architecture | ✅ shared pure engine, server core behind a `Store` interface, Devvit routes as thin adapters |
| 2 Islands (Blender) | ✅ 9 procedural GLBs, validated (9/9). Six are under the 5k-triangle target (deliberate) |
| 3 Three.js engine | ✅ verified by e2e: touch and mouse taps, drag-and-drop, 90° rotation, move/swap, undo/redo/reset, hints. Implemented but not covered by automated tests: orbit/pinch, ghost link previews, reduced-motion toggle |
| 4 Simulation | ✅ verified: least-fixed-point, cycle-safe, deterministic, replayed on the server |
| 5 Daily puzzles | ✅ 16 worlds + tutorial, exact par and solution counts by BFS. The rotation repeats after 16 days |
| 6 Scoring / streaks | ✅ verified |
| 7 World Archive | ✅ verified locally: discoveries, first discoverer, leaderboard, spoiler gate, inspect, share, comment/subscribe buttons |
| 8 Redis / Scheduler | ✅ code complete, logic verified against the in-memory store, including concurrency. ⏳ live Redis and cron need the playtest |
| 9 Design system | ✅ midnight #0B1426, ivory/sand/cyan/emerald/amber/amethyst, serif headings, responsive desktop and phone |
| 10 Performance | ✅ code paths (adaptive DPR, shadow downgrade, visibility pause, context loss, 183 KB gz JS, 2.4 MB models). ⏳ not measured on a real device |
| 11 Tests | ✅ 40 unit/integration, 24 e2e, model and puzzle validators |
| 12 Compliance | ✅ no paid or external assets, no runtime LLM, no automatic posting for users, `publish` script removed |
| 13 Deploy / playtest | ⏳ **blocked on the developer**: `npx devvit login` (browser authorisation) |
| 14 Submission docs | ✅ README, docs/SUBMISSION.md (draft Devpost text, demo script, checklist). Devpost is submitted manually by the developer |

## Next steps
1. The developer completes `npx devvit login` in a terminal.
2. `npm run deploy` (types + lint + `devvit upload`, private), then `npx devvit playtest <test-subreddit>` (under 200 members).
3. Moderator menu → "FRACTURE: post today's world". Then verify on desktop and the Reddit mobile app: splash, expand to game, solve, result, archive, comment button (posts as you), subscribe, share.
4. Record the demo video (script in SUBMISSION.md) and submit on Devpost manually.

## Known limitations
- A player who taps a second island while one is selected swaps the two (that's the documented control). Undo is one tap away.
- The archive lists only the configurations players have actually found. For worlds with huge solution spaces (Cascade: 2,408) it is never "complete", by design.
- Practice mode and the tutorial run offline. Daily scoring needs the server.
