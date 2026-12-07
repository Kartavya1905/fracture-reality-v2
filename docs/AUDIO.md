# FRACTURE audio

A spatial soundscape that follows the camera and the simulation. Everything is original procedural synthesis: there are no audio
files, no recordings, no downloads, no paid services and nothing to license (see [AUDIO_MANIFEST.md](AUDIO_MANIFEST.md)).

## Files
| File | Role |
| --- | --- |
| `src/client/audio/synth.ts` | Pure, seeded generators for 27 loops plus the atmosphere, thaw and bell one-shots. Seamless loops, loudness-matched, soft-limited below 0.95. Low-frequency layers render at 16 kHz, the rest at 32 kHz. |
| `src/client/audio/profiles.ts` | Pure rules, unit-tested in Node: island profiles (simulation status → layer gains), link channels, state transitions, chain-reaction order, spatial maths (ear position, inverse distance, pan, air absorption, occlusion, duplicate normalisation), surface materials. |
| `src/client/audio/engine.ts` | `SpatialAudio`: one AudioContext and one three.js `AudioListener`, buses, `PositionalAudio` emitters, voice management, interaction cues, settings and lifecycle. |
| `scripts/validation/audio-report.ts` | Renders every asset, measures peak, RMS, seam and generation time, and writes the manifest. |

## Signal flow
Each layer is a looping BufferSource feeding a layer gain. Layer gains sum into the emitter's input gain (which carries duplicate normalisation, focus and occlusion). That goes through a low-pass filter (air absorption and occlusion), then a PannerNode (inverse model, ref 14, rolloff 1.6), then the emitter's bus.

The buses are `env`, `mech`, `magic`, `interact`, `ui`, `complete` and `atmos`. They feed the master gain, then a limiter (DynamicsCompressor at −12 dB, ratio 10, 3 ms attack), then the speakers.

The five sliders drive groups of buses: master; world sounds (`env`); machines & magic (`mech` + `magic`); interactions (`interact` + `ui` + `complete`); atmosphere (`atmos`). Mute sets master to 0 and suspends the context.

## Where sounds come from
- **Island bodies.** Every island has a body emitter, anchored to the real mesh centre found in its GLB:
  - the waterfall's `water_*` nodes;
  - the volcano's `lava_*` crater;
  - the frozen island's `ice_*`;
  - the top surface for the other types.
- **Machinery and magic.** The watermill and village get a second emitter on the `mech` bus, at the `spin_*` wheel and gears. The crystal and frozen islands get one on the `magic` bus, at the `glow_*` crystal. Anchors are children of the island body, so they move and turn with the island.
- **Links.** Wet links get a stream emitter at their midpoint, and quantum bridges get an energy hum. Both follow the islands every frame. A dry, stalled or broken link has no emitter, so it is silent.

## Camera-responsive mixing
- **The ear.** The listener sits on the line from the orbit target to the camera, at 42% of the camera's distance (`EAR_FRACTION`), and faces where the camera faces.
- **Orbiting** swings the ear around the world. Islands on the near side get louder and the far side quieter, and left and right swap. The e2e suite measures this on a real half-turn.
- **Zooming.** On this perspective camera, zooming dollies the camera, so the ear moves too: closer means louder. An orthographic camera's `zoom` would pull the ear in by the same factor (unit-tested).
- **Distance falloff is applied once,** by the PannerNode. The engine's own estimate is used only to decide which voices to virtualise, and never multiplies the signal.
- **Focus.** The selected island is 25% louder.
- **Occlusion.** Every 400 ms, a cheap ray-versus-sphere test checks whether another island sits between the ear and a source. If so, that source drops to 72% gain and its low-pass falls to 35%, so it still sounds alive.
- **Air absorption.** Distance alone rolls off the highs above about 2.2–18 kHz.

## Simulation-driven profiles
Audio reads the deterministic simulation (`SimResult`) and never writes to it. Target gains change only when the state changes, using `setTargetAtTime`. Loops are never restarted per frame.

| Island | At rest | Restored / supplied |
| --- | --- | --- |
| Forest | wind, light rustle, sparse birds | rich birdsong, healthy rustle, irrigation that scales with water (silent when dry), a growth chord |
| Waterfall | falls + stream + reservoir splash, louder with output | same |
| Village | wind, creaks; fountain as water arrives; hum and a power-on cue when electricity arrives | soft wordless activity, distant bells, fountain; a bell on restoration |
| Desert | dry wind and sand | the oasis spring rises gradually as it fills (slow fade) while the sand fades; birds and leaves |
| Farmland | open-field wind | crops, irrigation that scales with water |
| Watermill | creaks | a wheel loop locked to the model's wheel period (8 paddles, 4 gear ticks each), splashes, generator hum that scales with power, sparks. Start clunk; on stop the wheel winds down (pitch falls) as it fades |
| Frozen | glacial wind, occasional cracks, faint resonance | a one-shot thaw (fractures, then meltwater) only on the transition, then flowing water and drips; cracks stop once melted |
| Volcano | rumble (high-passed), bubbling magma, crackle; more magma while heat flows | same |
| Crystal | faint resonance | harmonic humming and sparkles; activation arpeggio; deactivation fall |
| Quantum bridge | none | an activation pulse, then a continuous hum at the bridge midpoint; fades out when interrupted |

**Chain reactions.** `chainDepth` orders the flowing graph (volcano → ice → mill → village). Islands that just came alive wait `depth × 0.38 s` before they bloom: the visual restore, their layers and their one-shot all fire together. Connection cues climb a soft pentatonic motif in the order the links appeared. Undo and reset are instant.

## Interaction cues
Each cue is a short node graph, tinted by the island's surface material: earth, stone and water, sandstone, sand, packed earth, wood and iron, ice, basalt, or crystal.

| Cue | When it plays |
| --- | --- |
| Select | One click per new selection; never on hover or a re-tap |
| Pickup | An airy lift plus stone separation |
| Drag | Air that follows the carried island's speed |
| Drop back | A soft return when the island floats home |
| Rotate | A grind for the 0.25 s turn, then a lock click |
| Snap | A low thump timed with the landing squash, splash for wet islands, ring for ice and crystal |
| Connection | Water onset, heat pulse, electric harmonic, food, crystal, timber, minerals or prosperity |
| Invalid | A muted knock, rate-limited |
| Undo / redo | A reverse whoosh / a forward one |
| Reset | The world dips and exhales |
| Hint | A chime |
| Achievement | Stars |
| Streak | A flourish |
| Fragment | A material reveal |
| Completion | One original flourish over a chord, with the ambience ducked to 65% underneath |

Camera movement makes no sound.

## Lifecycle and safety
- **Unlock.** No AudioContext exists until a real `pointerdown`, `keydown` or `touchend` inside the game, so scrolling past the post is silent.
- **Menus vs play.** Menus keep the atmosphere and duck the world to 15%; gameplay brings the world in.
- **Hidden or muted.** A hidden tab, `pagehide` or mute fades to 0, then suspends the context. Returning resumes it with a short fade-in, which avoids the pop some mobile web views make.
- **Level changes** dispose every emitter: layer sources, gains, panner and filter, plus anchor objects. The e2e suite checks the node count after repeated loads.
- **Failures.** Without Web Audio the state is `unsupported` and the game plays normally. Every public call is guarded so audio can never break gameplay.

## Performance
- One context and one listener.
- Decoded buffers are shared per layer and rendered lazily, one per idle slot, only for the layer types a world uses.
- Voices are capped at 28 by loudness; quiet or distant layers are virtualised and resume in phase.
- HRTF panning on desktop, equal-power on touch devices.
- Mixing runs at 5 Hz and occlusion at 2.5 Hz.

Bundle cost is code only (game.js grew by about 14 KB gzip). See [TEST_REPORT.md](TEST_REPORT.md) for measured numbers.

## Platform notes
I found no official Devvit documentation about audio in web views. Community reports say Web Audio must start from a user gesture in Devvit web views and that the CSP blocks external audio. FRACTURE needs neither. Locked-screen and background audio on iOS is unreliable, so we suspend.

## Manual listening checklist (needs a person with speakers)
1. Open the daily, tap once: soft atmosphere, then island ambience within a second.
2. Orbit slowly around the world. The island in front should come forward, and the sound should swap ears as you turn. Zoom in and out.
3. Restore something with water. The irrigation should start on the receiving island only after the link forms.
4. In a campaign level with a volcano, ice and a mill, watch the chain: the thaw, then the wheel spinning up, then the hum.
5. Turn, drag and drop, undo, redo, use a hint and reset. Every cue should be short and quiet, with no harsh alarms.
6. Finish a world: one flourish, ambience underneath, no clipping or distortion.
7. Mute, move each slider, then reload: the settings should stick.
8. On a phone in the Reddit app, lock and unlock the screen. Listen for any pop, and check that the sound resumes.
