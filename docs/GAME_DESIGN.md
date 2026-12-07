# Game design

## Fantasy and loop
A broken world of floating islands. Each day brings one shattered world, the same for everyone. You restore it by rotating and moving islands until their resource terminals connect. Restored islands bloom from grey to full colour, wheels spin, water flows, the village lights up. Then you compare your solution with the community's.

Loop: **read the terminals → plan a chain → move or rotate → watch the flow → restore everything → compare in the World Archive**.

## Islands
| Island | Needs | Gives | Notes |
| --- | --- | --- | --- |
| Waterfall | — | water (side + straight down) | source; pours onto any island directly below |
| Volcano | — | heat (two opposite sides) | source; on hazard days scorches adjacent forest/farmland on vented sides |
| Glacier | heat | water | thaws into a river |
| Watermill | water | water (passes on) + power | |
| Forest | water | water (passes on) + timber | |
| Farmland | water | water (passes on) + food | |
| Desert oasis | water | minerals | |
| Village | water, power, food | — | timber optional (bonus) |
| Crystal spire | power | beams its relay input up to 4 slots across gaps | relay input optional |

## Rules (deterministic)
- Terminals connect when an output faces a matching input on the adjacent slot, or on the island directly below (D).
- Water flows down a cascade to lower levels and never uphill.
- An island is active when all its required inputs are supplied by active islands. Activation is computed as a least fixed point from the sources, so loops never power themselves and resources never duplicate.
- Scorched islands are inactive.

## Objectives
- Required: restore specific islands, or deliver a resource to an island.
- Optional (★): "every island alive", "nothing scorched", "within par".

## Daily puzzles
- 16 designed worlds plus a one-move tutorial. The order rotates from World #1 (2026-12-01 UTC); the same date always gives the same world.
- Each world is scrambled from a verified solved layout with a seeded random walk. An exhaustive BFS proves the exact par and counts every distinct solution: 1 to 2,408 per world. Configurations are compared by a canonical key that treats same-type islands and symmetric rotations as equal.
- Difficulty ramps over the week, from par 2–3 up to par 7, and adds hazards, cascades and crystal bridges.

## Scoring
1000 for restoring the world, +250 per optional objective, −40 per move over par, −150 per hint, minimum 100. "Flawless" means at or under par with no hints. Only the first completion of the day counts; replays are practice. Streaks count consecutive days. The leaderboard breaks ties by earlier completion time.

## Community: World Archive
Every distinct winning configuration becomes a numbered discovery, credited to its first discoverer, with a count of how many players built it. It's spoiler-gated until you solve the world. Players can inspect any discovery in 3D, post a score-only reply in the pinned daily thread through an explicit button, share, and subscribe.

## Accessibility and comfort
Resource icons have distinct shapes, not just colours. Reduced motion follows the OS setting or an in-game toggle. Sound is optional. Full keyboard control. Large touch targets. Text explains every island's needs on selection.
