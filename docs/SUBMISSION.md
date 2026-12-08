# Submission kit: FRACTURE V2 (manual; nothing here is posted or submitted automatically)

## Links
| | |
| --- | --- |
| Playtest subreddit | https://www.reddit.com/r/fracture_reality__dev/ |
| Demo post | *Fill in: the direct URL of the FRACTURE post in r/fracture_reality__dev (open the post, copy its address).* |
| App | https://developers.reddit.com/apps/fracture-reality-v2 (v0.0.1, private upload; not published, not in App Review) |
| Code | https://github.com/Kartavya1905/fracture-reality-v2 |

## Devpost text (draft)
**Name:** FRACTURE: Parallel Realities
**Tagline:** Fix one world, break the other. A two-reality 3D puzzle, new every day on Reddit.

**What it is.** FRACTURE is a daily 3D puzzle inside a Reddit post. The world has shattered into floating islands (waterfalls, forests, an oasis, glaciers, volcanoes, a mill, farms, a village, crystal spires), and it has split into two realities floating side by side across a glowing fracture. Each reality runs under its own law of nature: Infernal vents burn what they face, Cryogenic springs are frozen solid, Inverse gravity pours water upward, and so on (seven laws). Rotate and move the islands until their terminals line up, so water, heat and power flow again, within each world and across the rifts that join them. The solver proves that every two-reality level is interconnected: neither world can be restored alone.

**The Butterfly Paradox.** Heat can't be destroyed, only moved. Cool one reality with Thermal Inversion, and the heat lands in the other: its frozen spring thaws, but its volcano wakes and burns the forest beside it. Every power shows a forecast, computed by the same engine the server uses, of what it would change in *both* worlds before you commit. So you don't trial-and-error the paradox, you plan it.

**The signature challenge: The Divided Kingdom.** The first thing on the home screen, open to everyone without any progression. Ember burns without water; Frost holds water it can't use. One rift joins them. The answer: line both worlds up, cool Ember, then move Ember's farm onto the rift's landing spot and Frost's forest out of the path of the vent the heat just woke. Exhaustive search confirms:
- par is exactly 6;
- the power, the rift and the paradox are each required;
- cooling the wrong world is a dead end.

**Also bending reality.** Five powers: Gravity Flip, Phase Shift (send an island into the other world), Quantum Link (aim a crystal across the fracture), Thermal Inversion and Temporal Rewind. Entangled twins move together across realities, with a live preview of where the twin will land. Temporal levels crumble on a shared clock. Reality Vision lenses (Resource, Hazard, Quantum) explain both worlds in words and icons. When both worlds are restored, each one lights up in turn and energy crosses the rifts.

**Why it belongs on Reddit.**
- **One world for everyone, every day:** from world #8, every daily is a two-reality world, rotating through 14 reality dailies.
- **The World Archive:** every distinct solution the community finds, with its first discoverer credited, locked until you solve it yourself.
- **The Discovery Archive:** six hidden transformations shown as silhouettes until someone finds them. It names each real first finder, recorded only from the server's own replay of a verified solve.
- **The daily ritual:** streaks, a leaderboard and a user-triggered, spoiler-free "comment my result".

**How it's built.**
- **Stack:** Devvit Web (Hono, Redis, Scheduler) with Three.js.
- **One shared engine:** a deterministic engine runs on both the client and the server, and the server replays every move, so scores can't be forged. Powers are ordinary moves with charges, so the solver, hints and server all reason about them the same way.
- **Proven levels:** breadth-first search gives the exact par for all 24 Parallel Realities levels, all 14 reality dailies and the signature level.
- **Original assets:** the nine islands are original low-poly models generated procedurally in Blender from my own concept art.
- **Audio:** fully synthesised spatial audio that follows the camera, with 0 bytes of audio files. There are no paid or external assets.

**Challenges.**
- **Readability:** making two worlds readable on a phone, so islands are framed by their footprint, upper tiers ghost when they'd hide a lower island, and every forecast says in words what changes in each world.
- **Teaching:** making a paradox teachable in six moves.
- **Fairness:** keeping community records honest, with idempotent completion and atomic first-discoverer claims.

**What's next.** Two-reality puzzles in the community editor, richer island models (crystal, glacier and volcano first) and weekly multiverse challenges.

**Built with:** devvit, reddit, three.js, typescript, vite, hono, redis, blender, vitest, playwright

## Demo video script (about 2:30)
1. **0:00** The Reddit post in the feed → open it. Home screen: "The Divided Kingdom" leads.
2. **0:10** Open the signature challenge. Two realities across the fracture. Say it: "Ember burns without water. Frost holds water it can't use."
3. **0:25** Switch realities (Infernal / Cryogenic / Both). Turn on Resource Vision: the legend shows what each world is short of.
4. **0:40** Press Thermal Inversion with nothing prepared → the forecast: cooling Ember sends the heat to Frost, the spring thaws but the forest burns. Choose **Not yet**. "Fix one world, break the other."
5. **1:00** Plan it: three turns line both worlds up, then cool Ember. The heat streams across the fracture and Frost's spring thaws.
6. **1:25** Move the farm onto the rift's landing spot and the forest out of the vent's path → the restoration sequence → the result card: 3 stars at par 6, discoveries.
7. **1:45** The Discovery Archive (silhouettes and real first finders) and today's two-reality daily world.
8. **2:00** Quick cuts: Gravity Flip sweep, an entangled twin's violet landing ring, Quantum Vision.
9. **2:15** The same post on a phone in the Reddit app.
10. **2:25** Closing line: "Two realities. One fractured universe. A new world every day."

Record only in r/fracture_reality__dev with your own account. Don't stage fake community activity: the archive shows only what real players found.

## Checklist (owner)
- [ ] Open r/fracture_reality__dev and copy the direct URL of the FRACTURE post into the Links table above and into Devpost.
- [ ] Work through the manual checks in `docs/FINAL_REPORT_V2.md` (phone, audio, sharing).
- [ ] Record the demo video (script above) and take gallery screenshots, or use `docs/evidence/`.
- [ ] GitHub repo settings: description, website and topics (values in `docs/FINAL_REPORT_V2.md`).
- [ ] Devpost: paste the text above, add the video, screenshots, the repo link and the post link.
- [ ] Submit before **2026-12-08, 6pm PST**. Don't run `devvit publish`.

## Credits
Design, concept art, direction: Kartavya. Engineering pairing: Claude Code (Anthropic). Template: Reddit Devvit Three.js template (BSD-3-Clause). Libraries: three.js (MIT), Hono (MIT), Vite (MIT), Vitest (MIT), playwright-core (Apache-2.0, dev only). Tools: Blender (GPL; the output models are original work).
