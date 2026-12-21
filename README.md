# Motion Fighter

A browser-based, side-view 2D fighting game you control with your body. Throw a punch in front
of your webcam and your fighter throws a punch.

**▶ Play the latest build:** https://chiruvarshith.github.io/motion-fighter/ (updates on every push to `main`)

**🧪 Tracking Lab (M1):** https://chiruvarshith.github.io/motion-fighter/lab.html: webcam body tracking, benchmarks and guided tests

> Status: **M1 tracking spike**. See [docs/PLAN.md](docs/PLAN.md) for the full plan and checklist.

## Requirements

- Node 22+ (see `.nvmrc`), pnpm 10 (`corepack enable`)
- A desktop browser with WebGL2 (Chrome / Edge recommended) and a webcam

## Getting started

```bash
pnpm install
pnpm dev          # game: http://localhost:5173, lab: http://localhost:5173/lab.html
```

## Scripts

| Command          | What it does                              |
| ---------------- | ----------------------------------------- |
| `pnpm dev`       | Dev server with hot reload                |
| `pnpm build`     | Type-check and build to `dist/`           |
| `pnpm preview`   | Serve the production build                |
| `pnpm typecheck` | TypeScript (app + node configs)           |
| `pnpm lint`      | ESLint, including architecture rules      |
| `pnpm format`    | Prettier write (`format:check` to verify) |
| `pnpm test`      | Unit tests (Vitest)                       |
| `pnpm test:e2e`  | Browser smoke tests (Playwright)          |
| `pnpm check`     | Everything CI runs except e2e             |

Local e2e runs use your installed Google Chrome (CI uses Playwright's bundled Chromium).
Set `PW_CHANNEL=chromium` to use the bundled browser after `pnpm exec playwright install chromium`.

## Project layout

```
src/
  core/         deterministic combat sim: no Phaser, no DOM, no wall-clock (lint-enforced)
  input/        InputCommand types, keyboard/gamepad adapters, input buffer
  tracking/     MediaPipe worker, filters, normalisation, calibration
  recognition/  features, per-move recognisers, arbiter, special gestures
  ai/           opponent AI (uses the same commands as the player)
  game/         Phaser scenes
  render/       custom rig, mirroring layer, VFX, camera effects
  ui/           HUD, menus, Move School overlays
  audio/  data/  save/
tools/          recorder/replayer, tuning panel, animation + hitbox editors
tests/          unit/ and e2e/
assets/         raw/ (not in git) and processed/
docs/           PLAN.md, adr/
server/         multiplayer (later)
```

## Conventions

- `@/` imports resolve to `src/`.
- Feature branches + PRs; CI must be green. Commit messages: `type(scope): summary`
  (`feat`, `fix`, `refactor`, `test`, `docs`, `chore`).
- Significant technical decisions get an ADR in `docs/adr/`.
- Tunable numbers live in `src/data`, not in logic.

## Privacy

Webcam video is processed locally in your browser and is never uploaded.
