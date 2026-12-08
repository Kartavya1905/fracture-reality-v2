# FRACTURE V2: final report (2026-12-07)

## Deployment
| | |
|---|---|
| App | `fracture-reality-v2`, https://developers.reddit.com/apps/fracture-reality-v2 |
| Version | 0.0.1 (`devvit upload`; never published, not submitted to App Review) |
| Playtest | https://www.reddit.com/r/fracture_reality__dev (created by Devvit on first upload; two underscores) |
| Verified in Reddit | Yes, by the owner in a desktop browser: the signature challenge loads and plays (evidence `docs/evidence/reddit/`) |
| Not verified in Reddit | Reddit phone app, a finished result card, share sheet, the daily scheduler firing |

The planned sub `r/fracture_reality_v2_dev` does not exist on Reddit. Devvit created r/fracture_reality__dev and installed V2 there, and nothing else was installed. Installing runs `ensureDailyPost`, so the playtest sub holds the app's own daily post. No other posts were made.

## Tests
- `npm test`: 219 unit tests pass. Types and lint are clean.
- Full e2e (headless Edge): 137/137. Signature scenario: 17/17. Realities: 28/28. One earlier run of the realities scenario aborted at 21/22; it couldn't be reproduced in four reruns.
- `models:check`: 9/9. Star audit: 128 levels, no issues.
- Viewport QA at 360×800, 390×844, 430×932, 768×1024 and 1280×800: no overflow, no off-screen or undersized buttons, no overlapping panels (`docs/qa/viewport-qa.json`).

## Size and performance
- `game.js`: 1.05 MB (241 KB gzip). GLB models: 2.4 MB. Audio assets: 0 bytes (all sound is synthesised at runtime).
- Frame rate: only measured with headless software rendering (5–11 fps), so treat it as a lower bound. No real-device measurement was made, and none is claimed.

## Limitations
- The island models follow the reference layouts but are simpler than the art. The biggest gaps are crystal, frozen and volcano (`docs/qa/models-*.png`).
- Inside Reddit the postcard image can't be saved, so the app offers Copy result instead.
- Only the owner has played the V2 post. There is no community activity, and none was simulated.

## V1 preservation
- `../FRACTURE`: no file changes; git status is clean, HEAD aa87eb2, tag `fracture-v1-stable`.
- Reddit: r/fracture_reality_dev still has only `fracture-reality` v0.0.7 installed. No V1 commands were run, and V1's Redis, schedules and posts were not touched.
- V2 stores everything under the `f:v2` Redis prefix of its own app.

## Not done (by instruction)
No `devvit publish`, no App Review submission, no Devpost submission (draft in `docs/DEVPOST_V2.md`), no public demo post.
