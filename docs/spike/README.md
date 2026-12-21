# M1 spike reports

Reports downloaded from the Tracking Lab (`/lab.html`, "Download full report") go here as
`m1-spike-report-<date>.json`.

They contain **only body-point numbers** (no images or video): environment info, benchmark
results, guided-test scores and the landmark recordings of each guided test.

**The raw `.json` files are git-ignored** because this repo is public and the recordings are
body-movement data of whoever ran the tests. They stay on the local machine; only the
summaries below are committed.

## 2026-12-21 · Benchmark #1 (M1 MacBook, FaceTime HD camera, Chrome 158)

Camera 1280×720 @ 30 fps. Each row: 8 s measured after 3 s warm-up.

| Model    | Runs on    | Delegate | Hands   | Tracking fps | Skipped /s | Pose ms p50/p95 | Hands ms | Latency ms p50/p95 | Page fps |
| -------- | ---------- | -------- | ------- | ------------ | ---------- | --------------- | -------- | ------------------ | -------- |
| lite     | main       | GPU      | off     | 30.1         | 0.0        | 16.1 / 21.4     | –        | 30 / 36            | 56.6     |
| lite     | worker     | GPU      | off     | 25.2         | 5.0        | 17.8 / 24.3     | –        | 25 / 41            | 60.0     |
| full     | main       | GPU      | off     | 30.0         | 0.0        | 18.2 / 22.2     | –        | 25 / 29            | 60.0     |
| **full** | **worker** | **GPU**  | **off** | **29.8**     | **0.0**    | **17.7 / 21.9** | –        | **30 / 34**        | **60.0** |
| heavy    | worker     | GPU      | off     | 23.6         | 6.2        | 31.3 / 34.0     | –        | 34 / 50            | 59.6     |
| lite     | worker     | GPU      | always  | 20.5         | 9.5        | 11.6 / 20.9     | 19.7     | 39 / 55            | 60.0     |
| full     | worker     | GPU      | always  | 17.1         | 12.6       | 16.4 / 24.9     | 20.8     | 52 / 65            | 60.0     |
| full     | worker     | GPU      | gated   | 20.4         | 9.5        | 17.8 / 23.2     | 20.3     | 40 / 67            | 60.0     |
| lite     | worker     | CPU      | off     | 28.9         | 0.7        | 27.0 / 28.5     | –        | 32 / 34            | 60.0     |

**Takeaways**

- Speed and delay pass easily: full model in a worker keeps up with the 30 fps camera, with
  ~30 ms capture→result (target ≤ 100 ms) and the page at a steady 60 fps.
- Full costs the same as lite on this GPU, so **full is the default** (more accurate).
  Heavy can't keep up (23.6 fps) and gains little for a side-view game.
- The lite/worker row's dropped frames and 93 % "body seen" look like the warm-up / stepping
  into frame, not the model (full/worker right after it had no drops).
- **Hands + pose in the same worker drops tracking to 17–20 fps**: ~18 ms + ~20 ms doesn't fit
  in a 33 ms frame. "Gated" didn't help, because in a fighting stance the fists are _always_
  above the shoulders. For M8 specials: run hands in a **second worker in parallel**, or
  only during a special-move window.
- CPU fallback (lite) still runs at ~29 fps: a usable fallback for machines without WebGL2.
- Guided tests: not run yet. Player feedback (below) came first.

## 2026-12-21 · Player feedback on the rough detectors

- Left and right punches get mixed up.
- Bringing a hand up to the face (without punching) is counted as a punch.
- Accuracy needs to improve overall.
- No forward/backward movement exists yet.

Causes and fixes: see the M1 section of `docs/PLAN.md`.
