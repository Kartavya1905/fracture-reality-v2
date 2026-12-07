# Submission kit (manual: nothing here is posted automatically)

## Devpost text (draft)
**Name:** FRACTURE: Rebuild Reality
**Tagline:** A broken world. Infinite possibilities. One daily challenge.

**What it is.** FRACTURE is a daily 3D puzzle that lives inside a Reddit post. The world has shattered into floating islands: a waterfall, a forest, a desert oasis, a glacier, a volcano, a mill, farms, a village and a crystal spire. Rotate and move them until their terminals line up, and resources start to flow. Water runs through the forest to the oasis, volcanic heat thaws the glacier, the mill powers the village. Every island blooms from grey to full colour the moment it's restored.

**Why it belongs on Reddit.** Everyone gets the same world each day. Most worlds have more than one valid restoration, so the community maps them together: the World Archive records every distinct solution players discover and credits the first redditor to find each one. It's spoiler-locked until you solve it yourself. A daily leaderboard, streaks, and a one-tap, spoiler-free "comment my result" reply in the pinned thread turn each post into a small daily ritual.

**How it's built.** Devvit Web (Hono server, Redis, Scheduler) with Three.js. A deterministic resource simulation is shared by the client and server, and the server replays every move, so scores can't be forged. Puzzles are designed by hand and proven by an exhaustive solver that gives an exact par and counts every solution. All nine islands are original low-poly models generated procedurally in Blender from my own concept art. There's no paid or external content, and the audio is synthesised in the browser.

**Challenges.** Making a 3D puzzle readable on a phone (shape-coded terminal icons, ghost previews of new links, a camera that fits any board), and making community features safe (idempotent completion, atomic first-discoverer claims, user-triggered posting only).

**What's next.** More island types (bridges, wind), moderator-authored worlds, and weekly community challenges.

**Built with:** devvit, reddit, three.js, typescript, vite, hono, redis, blender, vitest, playwright

## Demo video script (about 2:30)
1. 0:00 Reddit feed → the FRACTURE post's splash (hero islands, World #, "Restore the world").
2. 0:10 Expand → tutorial: tap the forest, tap again to rotate, and the water flows; forest and oasis bloom.
3. 0:30 Today's world: read the objectives, select an island to show its card (needs/gives), drag it across the board: it lifts off and a beam with ghost connections previews the landing (taps only select, so nothing moves by accident).
4. 1:00 Solve with a rotation, a swap and a cascade; restoration bursts; the result card (score breakdown, streak, rank).
5. 1:30 First discovery: open the World Archive, then the leaderboard, then inspect another player's configuration.
6. 1:55 Comment my result → the score reply in the pinned thread. Share. Subscribe.
7. 2:10 Phone: the same post in the Reddit app, touch controls.
8. 2:25 Closing line: "A broken world. Infinite possibilities. One daily challenge."

Record only on the private playtest subreddit, with your own account.

## Checklist (developer)
- [ ] `npx devvit login` (browser authorisation)
- [ ] `npm run deploy` (private upload). **Do not** run `devvit publish`.
- [ ] `npx devvit playtest <test-subreddit>` and create today's post from the moderator menu
- [ ] Verify on desktop and the mobile app: splash, game, solve, result, archive, comment, subscribe, share
- [ ] Record the demo video; take gallery screenshots (desktop and mobile)
- [ ] Optional art from docs/ASSET_MANIFEST.md (cover, icon, banner)
- [ ] Devpost: paste the text above, add the video, screenshots, the repo link (if public) and the app or playtest link
- [ ] Submit before **2026-12-08, 6pm PST**

## Credits
Design, concept art, direction: Kartavya. Engineering pairing: Claude Code (Anthropic). Template: Reddit Devvit Three.js template (BSD-3-Clause). Libraries: three.js (MIT), Hono (MIT), Vite (MIT), Vitest (MIT), playwright-core (Apache-2.0, dev only). Tools: Blender (GPL; output models are original work).
