# Test report

Last full run: 2026-12-07 (UTC), Windows 11, Node 24.

| Suite | Command | Result |
| --- | --- | --- |
| Types | `npm run test:types` | clean |
| Lint | `npm run lint` | clean |
| Unit + integration | `npm test` | **40 / 40 pass** (engine 27, server 13) |
| Puzzle verification | `npm run puzzles` | 16 / 16 worlds + tutorial solvable, exact par proven by BFS |
| Model contract | `npm run models:check` | **9 / 9 GLBs pass** |
| End-to-end | `npm run build && npm run test:e2e` | **24 / 24 checks pass** |
| Reddit playtest | `devvit upload` + `devvit playtest` | **not yet run**: waiting on the developer's Devvit login |

## What is covered
**Engine** (`tests/engine.test.ts`): port rotation, adjacency propagation, mismatched resources, glacier and mill conversions, cascades (and no uphill flow), village multi-input, crystal power and 4-slot range, cycles that can't self-power, no resource duplication, disconnected islands, volcano hazards, determinism, move validation, undo/redo, canonical keys and encoding, solver par, scoring and streak rules.

**Server** (`tests/server.test.ts`, in-memory store with async yields): same daily world for every player, at least 14 puzzles with par re-verified, completion via move replay, rejection of unsolved or forged moves, idempotent completion, server-counted hint penalties, leaderboard order, **12 concurrent first-discovery claims → exactly one winner**, streaks across days, progress resume, spoiler gate, single daily-post claim, rate limiting.

**End-to-end** (`scripts/validation/e2e.ts`): real taps on projected island positions in headless Microsoft Edge against the local harness. It covers:
- desktop onboarding, the tutorial, and the handover to the daily world;
- undo and redo;
- a solve at par with a server-verified score and the Flawless badge;
- first-discovery credit, the World Archive and leaderboard, and inspecting a discovery;
- a hint from the local solver, drag-and-drop, practice reset, and the score staying locked after a reload;
- progress resuming after a reload;
- a mobile (390×844, touch) solve credited to the first discoverer, with the result card fitting the screen;
- no page errors.

Screenshots: `tests/screenshots/desktop-0[1-4]-*.png`, `mobile-0[1-3]-*.png`.

## Bugs found by testing and fixed
- The fatal "no WebGL" overlay always showed: CSS `display:grid` overrode `[hidden]`.
- The camera fit cropped wide boards on portrait phones. The search bound was too small, and the probe was clipped by the far plane.
- The island info card overlapped the coach panel on desktop, and island descriptions named fixed compass directions that went wrong after a rotation.
- The restore chime used the post-move state, so it never fired.
- Tutorial celebration particles carried into the daily world. The archive opened on top of the result card.
- The volcano lava streams floated off the cone (wrong tilt sign and radius).
- `.gitignore` had merged `.env*` and `*.blend1` into one pattern. An empty `.env` was untracked; nothing had been pushed.

## Not measured (and not claimed)
- **Real-device performance.** The e2e run reports about 60 fps, but that's headless software rendering on a desktop CPU, not a phone. The client has adaptive pixel ratio, shadow downgrade, pause when hidden, and WebGL context-loss handling, but none of it has been measured on a real phone yet.
- **Behaviour inside Reddit's webview** (sign-in, `showShareSheet`, comments posted as the user, scheduler firing). These need the Devvit playtest.
