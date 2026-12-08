# Devpost draft: FRACTURE V2 (manual, nothing is submitted automatically)

**Name:** FRACTURE: Parallel Realities
**Tagline:** Two realities. One fractured universe. A new world every day.

## What it is
FRACTURE is a daily 3D puzzle inside a Reddit post. The world has shattered into floating islands: waterfalls, forests, an oasis, glaciers, volcanoes, a mill, farms, a village and crystal spires. Rotate and move them until their terminals line up, and water, heat and power begin to flow again.

In V2 the world is split in two. Most daily worlds are now **two realities shown side by side across a glowing fracture**. Each has its own physical law (an Infernal world where vents burn, a Cryogenic one where springs are frozen, a Verdant one, a Drowned one and more). Rifts carry resources across the fracture, and five powers bend the laws:

- **Gravity Flip** reverses how water falls in one reality.
- **Phase Shift** moves an island into the other reality.
- **Quantum Link** aims a crystal at an island in either world.
- **Thermal Inversion** cools one reality.
- **Rewind** undoes a step on the temporal clock.

## The signature challenge: The Divided Kingdom
The first thing a new player sees is a hand-made level that teaches the core idea in about six moves. Ember burns without water; Frost holds water it cannot use. **Heat cannot be destroyed, only moved.** Cool Ember and the heat lands in Frost: its frozen spring thaws (good) but its volcano wakes and burns the forest beside it (bad). Before you commit a power, the game shows what it will do in *both* worlds. So you plan the paradox: turn Frost's vent away first, then cool Ember.

An exhaustive solver checks the level. It proves:
- the exact par (6 moves);
- that the power, the rift and the paradox are all required;
- that cooling the wrong world is unsolvable.

## Why it belongs on Reddit
- **The same world for everyone, every day.** The schedule is deterministic, and a new two-reality world comes up each day without repeats over a 14-day cycle.
- **The World Archive** records every distinct solution the community finds and credits the first redditor to find each one. It stays locked until you solve the world yourself.
- **The Discovery Archive** lists the hidden transformations the laws allow. Undiscovered ones show only as silhouettes, and the first finder of each is remembered. All of these records come from the server's own replay of real solves, never from seeded activity.
- **The daily ritual.** Streaks, a leaderboard and a spoiler-free "comment my result" reply.

## How it's built
- **Stack:** Devvit Web (Hono server, Redis, Scheduler) with Three.js.
- **One shared engine:** a deterministic simulation used by both the client and the server. The server replays every move, so scores can't be forged.
- **Two realities, one board:** every island, rift and power is a move in the same engine, and the BFS solver proves par for every level.
- **Previews from the real engine:** the forecast and the entanglement preview run the same `applyMove`/`simulate` the server uses, so what you see before committing is exactly what will happen.
- **Original assets, no external content:** the nine islands are original low-poly models built procedurally in Blender from my own concept art, and all audio is synthesised in the browser.

## Also in the game
- **Classic Fracture:** the original 60-level single-reality campaign.
- **Parallel Realities:** 24 levels in five chapters.
- **Architect** and **Survival** challenges, a community level editor, and My World.

## Accessibility
- Reality Vision lenses (Resource, Hazard, Quantum) come with a legend in words and icons, not colour alone.
- Reduced motion is respected: restoration and power effects shorten or skip.
- Touch targets are at least 44px on phones.

## Challenges
Making two worlds readable on a phone. The two realities stack along the camera's view, upper tiers ghost when they would hide a lower island, and the forecast and entanglement previews say in words what a move will change in each world.

## Built with
devvit, reddit, three.js, typescript, vite, hono, redis, blender, vitest, playwright

## Links (fill in after verification)
- App: https://developers.reddit.com/apps/fracture-reality-v2 (v0.0.1, uploaded 2026-12-07; not published, not in App Review)
- Playtest: https://www.reddit.com/r/fracture_reality__dev (app fracture-reality-v2 v0.0.1, https://developers.reddit.com/apps/fracture-reality-v2)
- Video: docs/evidence (local recording of the signature challenge; re-record on Reddit for submission)
