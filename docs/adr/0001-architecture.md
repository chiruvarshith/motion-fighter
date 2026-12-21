# 0001: Core architecture

- Status: accepted
- Date: 2026-12-21

## Context

Motion Fighter is a webcam-controlled 2D fighting game. Body tracking is noisy and adds
latency; combat must still feel precise, be tunable, testable, and later work online.
See `docs/PLAN.md` §3 for the full reasoning.

## Decision

1. **Stack:** Phaser 3, TypeScript (strict), Vite, pnpm. MediaPipe Tasks Vision for tracking
   (added in M1). Vitest for unit tests, Playwright for browser smoke tests.
2. **One abstract input layer.** Motion tracking, keyboard, gamepad and AI all produce the same
   `InputCommand`s plus a cosmetic `PostureState`. Gameplay only ever sees commands.
3. **Two control channels.** A strict _action channel_ (fixed move list, defined poses) drives
   gameplay. A _mirroring channel_ copies the player's body onto the avatar for visuals only and
   never changes game state.
4. **Deterministic sim in `src/core`.** Fixed 60 Hz tick (`FixedStep`), seeded RNG, no Phaser, no
   DOM, no wall-clock reads. Enforced by ESLint (`no-restricted-imports`,
   `no-restricted-properties` on `src/core/**`). Phaser only renders sim state.
5. **Data-driven content.** Moves, characters, specials, AI profiles and levels live in
   `src/data` as typed data, not code.
6. **Custom cutout-bone rig** for animation (no Spine), with our own editor tooling.
7. **Privacy:** webcam video never leaves the device.

## Consequences

- Combat can be built and tested with a keyboard before tracking is ready.
- Sim bugs are reproducible from recorded inputs; rollback netcode stays possible.
- Some extra plumbing: sim state must be mapped to render objects each frame (with
  interpolation via `FixedStep.alpha`).
- We own the animation runtime and editor, which is more work than Spine but has no licence cost
  and fits the mirroring layer exactly.
