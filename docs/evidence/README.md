# Evidence (FRACTURE V2)

Captured from the local V2 build (`npm run serve:local`, port 5417) in headless Edge with software WebGL. They are not
device captures. Regenerate with `node --import tsx scripts/validation/evidence.ts`. Moves are played through the QA
hook `__fracture.move`, which calls the same `tryMove` as the on-screen controls.

| File | Shows |
| --- | --- |
| 01-home.png | Home: the signature challenge leads, then today's daily, Parallel Realities, Classic Fracture |
| 02-signature-challenge.png | The Divided Kingdom at the start: both realities across the fracture |
| 03-two-connected-realities-heat-crossing.png | Thermal Inversion in Ember: the heat streams across the fracture into Frost |
| 04-gravity-flip.png | Gravity Flip cast: the cyan sweep over the flipped reality |
| 05-quantum-bridge.png | A crystal linked to an island in the other reality, restoration starting (the "still locked" toast is the server correctly refusing a save for a level the QA hook opened out of order) |
| 06-entangled-preview.png | Dragging an entangled island: the violet ring shows where its twin will land |
| 07-reality-vision-hazard-legend.png | Hazard Vision with its legend (cooled / overheated, in words and icons) |
| 08-restoration-sequence.png | The skippable restoration sequence after the result is saved |
| 09-community-discovery-archive.png | Discovery archive: silhouettes and real first finders only |
| 10-mobile-390x844.png | The signature challenge on an emulated 390×844 phone |
| 11-butterfly-paradox-forecast.png | Pressing Thermal Inversion: the forecast of what cooling each world does to both |
| 12-result-card.png | The signature result card: 3 stars at par 6 and the discoveries (local in-memory store, so this test user is the first finder) |
| page@*.webm | Recording of the e2e signature run (`RECORD=1 E2E_ONLY=signature`) |

Reddit captures (playtest on r/fracture_reality__dev, v0.0.1):

| File | Shows |
|---|---|
| reddit/01-signature-in-reddit.webp | The signature challenge running inside the Reddit post (owner's desktop browser, 2026-12-07): reality switcher, Resource Vision legend, Thermal Inversion power, hint |
