# FRACTURE V2: final report (updated 2026-12-08)

## Links
| | |
| --- | --- |
| Playtest subreddit | https://www.reddit.com/r/fracture_reality__dev/ (created by Devvit on the first upload; two underscores) |
| Demo post | https://www.reddit.com/r/fracture_reality__dev/comments/1yfn3l6/fracture_world_8_frostfire_gate/ (posted by the app account u/fracture-reality-v2 when it was installed, 2026-12-08 03:2x UTC, which was already world #8) |
| App | https://developers.reddit.com/apps/fracture-reality-v2 (URL printed by `devvit upload`) |
| Code | https://github.com/Kartavya1905/fracture-reality-v2 (`main` = V2) |

## Deployment
- Version **0.0.1** (`devvit upload`, 2026-12-07). Never published, not submitted to App Review. No app code has changed since, so no re-upload was needed for the 2026-12-08 documentation pass.
- Installed only in r/fracture_reality__dev (`devvit list installs`). Installing runs `ensureDailyPost`, so the sub holds the app's own daily post. No other posts were made.
- Verified inside Reddit by the owner, in a desktop browser: the post loads, and the signature challenge plays (reality switcher, Resource Vision legend, Thermal Inversion, hints). Evidence: `docs/evidence/reddit/01-signature-in-reddit.webp`.

## Tests (2026-12-08)
- Types and lint clean. `npm test`: 219/219. `models:check`: 9/9 (2.4 MB).
- End-to-end suite (headless Edge, full run on the production build): **139/139**, no page errors.
- Star audit: 128/128 levels. Viewport QA at 360×800, 390×844, 430×932, 768×1024 and 1280×800: no overflow, off-screen buttons or overlaps.
- Production build: `game.js` 1.05 MB (241 KB gzip). Audio assets: 0 bytes.

## Limitations
- Pars: 17 of 60 Classic campaign levels and 1 of 10 Architect blueprints have a best-known par (search limit reached), not a proven optimum. All dailies, all Parallel Realities levels, the signature level and the Survival levels have exact pars.
- Frame rate measured only with headless software rendering (5–60 fps depending on the scene). No real-device measurement.
- Audio has never been heard by a person on a device; only measured (peak, loudness, seams, spatial levels).
- The island models are simpler than the concept art (largest gaps: crystal, frozen, volcano).
- Inside Reddit, the postcard image can't be saved, so Copy result gives a text summary.
- The community editor makes single-reality puzzles only.
- Only the owner has played V2 on Reddit. No community activity exists, and none was simulated.

## Manual checks for the owner
Tick these on Reddit (r/fracture_reality__dev). Desktop first, then the Reddit phone app.
1. **Post URL.** Done: recorded above. Paste it into Devpost.
2. **Signature without progression.** With a second Reddit account that has never played, or after asking a friend: the home screen shows The Divided Kingdom and it opens straight away.
3. **Full completion.** Finish The Divided Kingdom: the restoration sequence plays (tap skips it), then the result card shows the stars and moves.
4. **Community archive.** On the result card press Levels: the Discovery archive lists your finds as "First found by u/… (you!)", and the rest as silhouettes.
5. **Persistence.** Reload the post: the signature card on the home screen says Restored with your stars.
6. **Daily world.** Today's daily opens and is a two-reality world.
7. **Phone.** In the Reddit app: the game fits the screen, buttons are reachable, drag and rotate work, and it feels smooth. Note the phone model.
8. **Sound (listen with headphones).**
   - The first tap starts a soft atmosphere, and island sounds come in within a second.
   - Orbit the camera half a turn: the sounds swap from left to right.
   - Zoom in: louder. Zoom out: quieter.
   - Switch reality: a whoosh, and the mix moves to the other world.
   - Use Thermal Inversion: its own cue plays.
   - The speaker button mutes everything. The Settings sliders change their groups, and the setting is kept after a reload.
   - Nothing clicks, pops or distorts.
9. **Sharing.** On the result card, press Copy result and paste it somewhere (the text should be spoiler-free). If Share or Comment my result appears, try it once on the playtest sub only.
10. **Reduce motion.** Turn it on in Settings: the restoration becomes a short pause.

## GitHub repository settings (set them in the repo's About panel; Claude has no GitHub API access here)
- **Description:** Daily two-reality 3D puzzle for Reddit (Devvit Web + Three.js): fix one world, break the other.
- **Website:** https://www.reddit.com/r/fracture_reality__dev/
- **Topics:** `devvit`, `reddit`, `threejs`, `puzzle-game`, `webgl`, `typescript`, `vite`, `blender`, `procedural-audio`, `hackathon`

## V1 preservation
- `../FRACTURE`: no file changes, git status clean, HEAD aa87eb2, tag `fracture-v1-stable`.
- Reddit: r/fracture_reality_dev still has only `fracture-reality` v0.0.7. No V1 commands were run, and V1's Redis, schedules and posts were not touched.

## Not done (by instruction)
No `devvit publish`, no App Review submission, no Devpost submission, no public demo post beyond the app's own install post.
