# Test report

## V2: Parallel Realities (FRACTURE_V2 only), 2026-12-07

### Flagship pass (final regression, 2026-12-07)

| Suite | Command | Result |
| --- | --- | --- |
| Types, lint | `npm run test:types`, `npm run lint` | clean |
| Unit + integration | `npm test` | **219 / 219 pass** (adds the Butterfly Paradox, the 14-day reality rotation, the signature solver proof and a new player earning 3★ on `rs-1` through the server) |
| Models | `npm run models:check` | 9 / 9 islands pass, 2393 KB |
| Star audit | `audit-stars.ts` | 128 levels, 0 problems |
| End-to-end | `npm run test:e2e` | **139 / 139 checks pass** on 2026-12-08 (all V1 scenarios, realities, signature) |
| Signature scenario | `E2E_ONLY=signature` | 15 / 15: home hero, both worlds shown, forecast warns before committing, Vision legends (Resource, Hazard), restoration sequence, 3★ from the server, discovery archive |
| Viewport QA | `scripts/validation/viewport-qa.ts` | 360×800, 390×844, 430×932, 768×1024, 1280×800: no horizontal overflow, no off-screen buttons, no overlapping HUD panels, touch buttons ≥ 32px (the home footer links were raised to 44px and the HUD was narrowed at ≤380px after the first run), no page errors. Report: `docs/qa/viewport-qa.json` |

**Frame rate.** Headless Edge renders WebGL in software (SwiftShader). There the signature level ran at 5–11 fps, which is a floor for this laptop's CPU and not a device number. A sample in the desktop app's browser pane (AMD Radeon 610M) was throttled to 1–2 fps because the pane was not in the foreground, so it is not reported. **No real-device measurement was made.**

**Bundle.**
- `game.js`: 1.05 MB raw, 241 KB gzip.
- `client.js`: 17 KB.
- Island models: 2.4 MB of GLB across 9 islands.
- Hero image: 66 KB.
- Audio assets: **0 bytes**, since all sound is synthesised at runtime.

| Suite | Command | Result |
| --- | --- | --- |
| Types, lint | `npx tsc --build`, `npm run lint` | clean |
| Unit + integration | `npm test` | **198 / 198 pass** (adds `realities.test.ts` 17 and `realities-content.test.ts` 86; every V1 test unchanged) |
| Reality content | `generate-realities.ts` (parallel parts, `MERGE=1`) | 24 levels + 14 dailies, each with exact BFS par and a witness |
| End-to-end | `npm run build && npm run test:e2e` | **120 / 120 checks pass** (V1 scenarios plus the realities scenario) |

`tests/realities-content.test.ts` re-checks every shipped reality level: two realities with at least one rift, unsolved
start, the witness gives 3★ in exactly par, **interconnected** (search finds no solution with rifts, phase and links
removed), the chapter's power is **necessary** (no solution with zero charges; chapters 2, 3, 5, 6), entangled twins
live in different realities, the listed secrets equal what the witness shows, and the six secrets are all reachable.
Server: chapter gating (3 of 4), replay verification, locked and unsolved rejection, a reality level cannot be
submitted as campaign, four concurrent finders of one secret produce exactly one first discoverer, daily discoveries
only from a solved replay of that day's world. `REALITY_EVERY`: world #8 (2026-12-08) is a two-reality world.

The e2e realities scenario (headless Edge, keyboard and taps): the expansion menu (6 chapters, 6 secrets), r1-1 to
r2-1 solved with 3★ confirmed by the server and Next level each time, the switcher (chip per reality, Both, Vision),
switching reality, Vision cycling, power buttons with charges, then r3-1 (gravity), r4-1 (entanglement), r5-1
(rewind), r6-1 (quantum link) and r2-3 (thermal + phase) solved through the real controls. Screenshots
`desktop-11` to `desktop-15`. The phone layout of the switcher and powers was checked by screenshot (375×812).
Not measured: frame rate on real devices; audio by ear.

## V1 baseline

Last full run: 2026-12-07 (UTC), Windows 11, Node 24, after fixing pars and hints so every star level can be 3-starred (and, before it, level saves that survive server failures, the spatial audio system,, before it, two-way turning, tap-only selection, the Move button and drag-and-drop).

| Suite | Command | Result |
| --- | --- | --- |
| Types | `npm run test:types` | clean |
| Lint | `npm run lint` | clean |
| Unit + integration | `npm test` | **95 / 95 pass** (engine 27, capacity 12, content 12, modes 8, server 13, audio 17, records 6) |
| Content generation | `npm run content` | 60 campaign + 60 daily + 10 architect + 8 survival + tutorial, each replay-verified as it is written |
| Stars and hints | `node --import tsx scripts/validation/audit-stars.ts` | **128 / 128 levels pass**: on all 60 campaign and 8 survival levels, following the hints gives 3★ in exactly par moves; on all 60 daily worlds the hints finish and collect every bonus reachable within par + 6 |
| Model contract | `npm run models:check` | **9 / 9 GLBs pass** (2,393 KB) |
| End-to-end | `npm run build && npm run test:e2e` | **96 / 96 checks pass** (including 39 audio checks and 8 save-failure checks) |
| Audio assets | `node --import tsx scripts/validation/audio-report.ts` | 27 loops + 3 extras, peak ≤ 0.95, seamless; 0 bytes bundled (`docs/AUDIO_MANIFEST.md`) |
| Bundle | `vite build` | game.js 937 KB raw / 220 KB gzip (audio engine +14 KB gzip) (includes all level data); server 254 KB gzip |

## Expansion coverage
**Capacity** (`tests/capacity.test.ts`): pass-through amounts (3 → 2 → 1), desert shortage, mill power and pass-through, flooding when streams merge above 4, drought and monsoon, heat melting ice, heatwave scorching, no flow without a source (200 random worlds), conservation, villages missing a resource, survival crumbling and the solver, the architect budget and optimiser.

**Stars and hints** (`tests/content.test.ts`, `scripts/validation/audit-stars.ts`): every campaign, survival and tutorial stored solution earns 3★ in exactly par moves; par equals a fresh 3★ search on chapters 1–2; pressing Hint and following it gives 3★ in par moves on chapters 1–2 and every survival level (the audit covers all 128 levels). Fixed on 2026-12-07: hints used to aim only at a restored world, so they could finish within par but miss the bonus (2★). c2-8 needed 4 moves for 3★ with par 3. Survival s5, s6 and s8 had a harmony bonus that crumbling ground makes impossible. Hints found nothing on large chapter 4–6 levels and on daily d42, and some known-solution pars were longer than needed (c4-7, c4-9, c5-6, c5-7, c6-5, c6-9, c6-10).

**Content** (`tests/content.test.ts`): 6 named chapters × 10 levels, 3 to 18 islands, growing per chapter. Every campaign, daily, architect and survival level replays its stored solution from an unsolved start to a solved world. Mechanics appear gradually (mills from chapter 2, volcanoes from 3, crystals from 5), and at least 5 chapter-2 levels light a village. Fresh BFS confirms the exact pars of chapters 1–2. The architect optimum is reproduced by search, and no two shipped levels share island mix, layout and goals.

**Modes** (`tests/modes.test.ts`, in-memory store): level and chapter gating, stars, fragment unlocks, locked-level rejection, unsolved rejection, survival and architect scoring, the architect leaderboard, over-budget rejection, personal-world validation (locked fragment, locked style, shared slot). Community: editor output accepted by the shared validator, BFS par ≤ constructed par, rejection of unsolvable, trivial, sourceless and goal-less puzzles, then publish → list → play count → spoiler gate on solutions → completion → discovery → the 5-per-day quota (rejected drafts don't count).

**End-to-end** additions (`scripts/validation/e2e.ts`, headless Edge, real taps):
- returning players land on the home screen with the daily first; it shows Continue for a world in progress, and the home screen fits a 390×844 phone;
- campaign: 6 chapters, only level 1 open, solve, server stars, Next level, fragment granted after 2 levels;
- saves: with `/api/level` answering 503, a finished level is kept on the device, the result card says so, Next level is enabled and opens the next level, and the campaign menu keeps the progress. After a reload the queued result reaches the server;
- survival: Wait control and a solve through crumbling ground;
- architect: optimum solution, Finish, 3 stars, leaderboard;
- My World: place fragments, debounced save, persists across a reload;
- community: build in the editor, rotate, pick goals, scramble and test, publish, and see it in the library. A second player on a phone solves it, gets a new discovery, and explores solutions.

**Audio** (`tests/audio.test.ts` and the e2e `audio` scenario, real Web Audio in headless Edge):
- Library: every loop is deterministic, seamless, never above 0.95 and never silent.
- Profiles: all 9 types are distinct. Dry channels are silent; water scales with flow; the mill needs water and hums only with power; ice cracks only while frozen; the thaw plays only on the transition; crystals rise when powered; the village gains fountain, hum and bells; the oasis fills gradually; dry or stalled links are silent.
- Chain order: tested on a shipped volcano/ice/mill level.
- Spatial maths: levels reverse with the view, equal distances mix equally, no on/off switching, dolly and orthographic zoom, pan, elevation, duplicates, occlusion, air absorption.
- In the browser:
  - no AudioContext before a tap;
  - one emitter per island, with duplicates normalised;
  - a measured 175° orbit swaps left/right and near/far, and zooming in raises levels;
  - emitters stay on their islands through turns and moves;
  - one click per selection; grind and lock; distinct undo and redo; one invalid knock; pickup and snap on drag; hint chime; layers change on restore; connection cues; exactly one flourish;
  - output peak 0.12 with 25 voices (no clipping) and the voice cap respected;
  - mute suspends and unmute resumes; sliders drive the buses and persist across a reload;
  - a hidden tab suspends; menus keep only the atmosphere; three level round-trips with no node leak;
  - ~60 fps headless with audio on; the game plays without Web Audio;
  - a touch unlocks audio on mobile.
- Not verifiable here: how it sounds. This machine session has no speakers or listener.

Screenshots: `tests/screenshots/desktop-0[1-9]-*.png`, `desktop-1[0-2]-*.png`, `mobile-0[0-4]-*.png`.

## Bugs found by the expansion tests and fixed
- The tutorial started already solved under the capacity rules (forest pre-aligned). It now needs one rotation.
- Village levels could never be built: a village needs three separate water lines. The generator now plants a verified 3×3 village layout.
- The editor and My World terraces sat directly above ground slots, so taps hit the island below. The terraces now form a raised back row.
- The island card stretched to full height in build mode, and level results hid the Home button. Fixed.
- A rejected community draft used up the daily publish quota. The profile read the best score as the best streak.

## Original coverage (still passing)
**Engine** (`tests/engine.test.ts`): port rotation, adjacency propagation, mismatched resources, glacier and mill conversions, cascades (and no uphill flow), village multi-input, crystal power and 4-slot range, cycles that can't self-power, no resource duplication, disconnected islands, volcano hazards, determinism, move validation, undo/redo, canonical keys and encoding, solver par, scoring and streak rules.

**Server** (`tests/server.test.ts`, in-memory store with async yields): same daily world for every player, at least 14 puzzles with par re-verified, completion via move replay, rejection of unsolved or forged moves, idempotent completion, server-counted hint penalties, leaderboard order, **12 concurrent first-discovery claims → exactly one winner**, streaks across days, progress resume, spoiler gate, single daily-post claim, rate limiting.

**End-to-end** (`scripts/validation/e2e.ts`): real taps on projected island positions in headless Microsoft Edge against the local harness. It covers:
- desktop onboarding, the tutorial, and the handover to the daily world;
- undo and redo;
- a solve at par with a server-verified score and the Flawless badge;
- first-discovery credit, the World Archive and leaderboard, and inspecting a discovery;
- a hint from the local solver, selection-only taps (a second tap never moves an island), drag-and-drop onto a slot, empty-sky drags that only orbit, Left/Right turns and the Move button, practice reset, and the score staying locked after a reload;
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
- **Behaviour inside Reddit's webview**, beyond what's listed under "Inside Reddit" below: `showShareSheet`, comments posted as the user, the daily scheduler firing.

## Inside Reddit (2026-12-07)
- `fracture-reality-v2` v0.0.1 uploaded and installed in r/fracture_reality__dev (the playtest sub Devvit created). `devvit list installs` confirms it there, and V1's r/fracture_reality_dev still has only `fracture-reality` v0.0.7.
- The owner opened the V2 post in a desktop browser and played the signature challenge: the reality switcher, the Resource Vision legend, Thermal Inversion and the hints all worked (`docs/evidence/reddit/01-signature-in-reddit.webp`).
- Not checked inside Reddit: the Reddit phone app, a finished result card, the share sheet.
