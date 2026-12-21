# 0002: Body tracking setup

- Status: **proposed** (waiting for real-webcam measurements from the Tracking Lab)
- Date: 2026-12-21

## Context

Milestone M1 has to show that browser webcam tracking is fast and reliable enough for a
fighting game: ≥ 25 fps tracking, ≤ 150 ms from a move starting to the game knowing about it,
and punches detected reliably (plan §2, risks R1, R2, R3, R6).

The Tracking Lab (`/lab.html`) measures this and records data. This ADR is filled in from its
reports.

## What is already decided (from building the lab)

- **Library:** `@mediapipe/tasks-vision` 1.5, WASM runtime self-hosted from our own site
  (copied from the npm package by `scripts/copy-mediapipe-wasm.mjs`). Model files load from
  Google's official model storage, pinned to version 1.
- **Worker support:** module workers need the ES-module WASM loader. The main thread needs the
  classic loader. Each model (pose, hands) needs its own loader URL, because browsers cache
  ES-module imports and the second model would otherwise fail with "ModuleFactory not set".
- **Frame flow:** `requestVideoFrameCallback` per camera frame. One frame in flight at a time;
  frames arriving while busy are dropped, so delay never piles up. Worker mode copies frames
  with `createImageBitmap` (about 0.2–0.3 ms on the M1).
- **Punch signal:** 3D elbow angle from world landmarks. A naive 2D reach measure misses punches
  aimed at the camera (foreshortening), as shown in the unit tests.
- **Block pose** must be distinct from the normal fight stance.

## To decide from the measurements

| Question           | Options                    | Data needed                           |
| ------------------ | -------------------------- | ------------------------------------- |
| Default pose model | lite / full / heavy        | Benchmark fps + latency vs recall     |
| Run tracking on    | worker / main thread       | Benchmark page fps + long tasks       |
| Hands              | off / gated / always       | Hands cost; needed for specials in M8 |
| Player stance (D8) | facing camera / angled 45° | Guided tests recall, 3D vs 2D         |
| GO / NO-GO         |                            | All of the above                      |

## Measurements

**Benchmark #1** (M1 MacBook, FaceTime HD 720p @ 30 fps, Chrome 158), full table in
`docs/spike/README.md`:

- full model · worker · GPU: **29.8 fps**, pose 17.7 ms (p95 21.9), capture→result **30 ms**
  (p95 34), page 60 fps, no long tasks. Lite costs the same here; heavy only reaches 23.6 fps.
- Hands every frame in the same worker: 17–20 fps. Gating by "hands above shoulders" doesn't
  help in a fighting stance.
- CPU fallback (lite): 28.9 fps.

**Speed and delay pass the M1 bar.** Detection accuracy: playtest round 1 found misfires
(hand-to-face counted as a punch, left/right mix-ups); detectors reworked (punch v2, smoothing,
arm arbitration). Guided-test numbers pending.

## Decision

_Pending._

## Consequences

_Pending._
