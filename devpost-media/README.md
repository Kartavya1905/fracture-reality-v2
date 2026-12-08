# Devpost media

Captured on 2026-12-08 by `scripts/validation/devpost-media.ts` from the **local production build** (`npm run serve:local`, port 5417). It is not a Reddit capture: Claude's browsers can't open reddit.com.

How they were made:
- **Browser:** headless Microsoft Edge on the real GPU (ANGLE Direct3D 11, AMD Radeon 610M). The game ran at 140–165 fps, so its adaptive quality kept full resolution and shadows.
- **Size:** desktop shots are a 1200×800 page at device scale 1.5, giving 1800×1200 PNGs (3:2). The phone shot is a 390×844 page at device scale 3, giving 1170×2532 (portrait). The phone is emulated, not a real device.
- **Gameplay:** moves are the levels' verified solutions, played through the QA hook `__fracture.move`, which calls the same `tryMove` as the on-screen controls. Powers and Vision use their real keys (T, V), and the entanglement shot is a real mouse drag.
- **Data:** the server is the local in-memory store, with one test player, `u/playtester`. The "first found by u/playtester (you!)" and "First in the whole community!" lines are real results of that local run, not Reddit community data.
- **Camera:** the Vision shots orbit the camera 18° so the legend panel doesn't cover the Cryogenic world.

`screenshots/` holds all captures (the 12 requested plus `04b_heat_crossing` and `10b_result_card`). `final-gallery/` holds the 8 picked for Devpost, numbered in upload order.
