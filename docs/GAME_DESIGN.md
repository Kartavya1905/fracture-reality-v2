# Game design

## Fantasy and loop
A broken world of floating islands. You restore it by rotating and moving islands until their resource terminals connect and enough of each resource reaches the islands that need it. Restored islands bloom from grey to full colour, wheels spin, water flows, villages light up.

Loop: **read the terminals → count the flow → move or rotate → watch it propagate → restore → compare with the community**.

## Start screen
Daily Fracture is the large primary card (world number, title, status, streak). Below it: Campaign, Challenges (Architect, Survival), My World (with Sandbox), Community (play and create), plus World Archive, Settings and How to play. New players get the one-move tutorial first and then the daily.

## Capacity simulation (deterministic)
Links carry whole units. Every island has fixed production and consumption:

| Island | Needs | Produces / passes | Notes |
| --- | --- | --- | --- |
| Waterfall | — | 3 water (side) + 2 water (straight down) | drought −1, monsoon +1 |
| Volcano | — | 2 heat on each of two opposite sides | heatwave or hazard: scorches forest, farm, village it faces |
| Glacier | 1 heat | 2 water | |
| Watermill | 2 water | passes all water on, power = min(2, water ÷ 2) | |
| Forest | 1 water | drinks 1, passes the rest, 1 timber | |
| Farmland | 1 water | drinks 1, passes the rest, 1 food | floods above 4 water |
| Desert oasis | 2 water | 1 minerals | |
| Village | 1 water, 1 power, 1 food | — | timber optional; thriving with water 2+, power 2+, food, timber; floods above 4 |
| Crystal spire | 1 power | beams up to 2 units of its relay input across gaps | |

- Flow is computed in topological order from the sources. Edges inside a cycle are stalled, so loops never feed themselves and nothing is duplicated.
- An island is active when every required input has at least its need. Shortages, floods and scorching are shown on the island card (`have/need`) and as thinner, dimmer conduits.
- A village draws from three different sides, and pass-through islands only pass water straight on, so a living village always needs three separate water lines. The content generator plants a verified 3×3 village layout so chapter 2 onward reliably features them.
- Prosperity (architect score): glacier 1, mill 2, forest 1, farm 1, oasis 2, village 4, crystal 2 for each active island, +3 for a thriving village.

## Modes
- **Daily Fracture**: one world per UTC day, identical for everyone. From world #8 it is a two-reality world from a 14-day rotation (see PARALLEL_REALITIES.md); the 60 single-reality worlds (each replay-verified, with exact BFS par and a count of every distinct solution) remain as Classic Fracture. Score, streak, leaderboard, spoiler-gated World Archive of discoveries, share and an optional user-triggered comment.
- **Campaign**: 60 levels in six chapters (The Awakening, The Lost Kingdom, Fire and Frost, Mechanical Revolution, The Quantum Realm, The Final Fracture), 3 to 18 islands. Mechanics unlock chapter by chapter, with teaching tips on the levels that introduce them. A level opens when the previous one is done; a chapter opens after 7 levels of the previous one. Stars: 1 restored, 2 within par, 3 within par with every bonus. On star-rated levels (campaign, survival) par is the fewest moves to the 3-star world, so 3 stars is always possible; `scripts/validation/audit-stars.ts` checks every level. **Hint** shows the next move toward 3 stars: it follows the level's verified solution, or the nearest way back onto it, and only settles for a plain restore when the bonus is out of reach. Daily hints may spend up to 6 moves over par on a bonus, since a bonus (+250) outweighs six over-par penalties (−40 each).
- **Architect**: 10 blueprints with a move budget. Maximise prosperity, press Finish. Stars compare with the best layout an exhaustive search found; a per-blueprint leaderboard.
- **Survival**: 8 levels whose ground crumbles on a schedule. Red slots fall after your next move and take any island on them. Wait lets time pass.
- **My World**: a persistent personal board (stored in Redis). Fragments unlock from campaign progress (one per 2 levels) and daily restorations (one per 3); cosmetic styles (autumn, moonlit, golden, ember, aurora) from streaks, chapter 3 and stars. Place, move, rotate and store; it simulates live. No currency and nothing to buy.
- **Sandbox**: every island type, any condition, no goals, saved nowhere.
- **Community**: build a solved world in the editor, pick goals it already meets, and FRACTURE anchors the sources, scrambles the rest and searches for the shortest solution. The same validator runs on the client and the server: a puzzle is accepted only with a solution that replays from an unsolved start to a solved world. Players see par, plays and solves; after solving they can explore other players' distinct solutions and, if they choose, post an invitation comment as themselves. Limit: 5 published puzzles per player per day.

## Scoring (daily)
1000 for restoring, +250 per optional objective, −40 per move over par, −150 per hint, minimum 100. Only the first completion of the day counts; replays are practice.

## Accessibility and comfort
Resource icons have distinct shapes, not just colours. Reduced motion follows the OS setting or an in-game toggle. Sound is optional. Taps only ever select, so a stray tap never swaps islands. Moving is deliberate: drag the island (it lifts off, follows the finger, leans as it flies, a beam marks the landing spot in cyan or red and the new connections are previewed, then it lands with a bump), or select it, press **Move** and tap the destination. Islands turn both ways (**Left** / **Right**; each turn is one move, and par counts both directions). Full keyboard control (Q/R turn, M move, W waits in survival). Large touch targets. Every island card explains its needs with numbers.
