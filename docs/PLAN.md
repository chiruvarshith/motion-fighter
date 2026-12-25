# Motion Fighter: Master Plan & Development Checklist

> A browser-based, side-view 2D fighting game controlled with your body through a webcam.
> You throw a punch, your fighter throws a punch. _Real Steel_ shadow-boxing feel, with the polish of a traditional 2D fighter.

**Status:** game **paused** at training arena v2 (punch v3 awaiting a live test) · **Sign Translator planning** in [`sign/PLAN.md`](sign/PLAN.md) · **Last updated:** 2026-12-25
**Current focus:** the **Sign Translator** (S1), planning first. The game's next focus, when it resumes, is the single-player **level-based campaign**.
**Decided (2026-12-21):** pick-a-character campaign · fixed, taught move list · explicit movement gestures + full cosmetic mirroring · custom rig (no Spine) · own git repo at `~/Documents/motion-fighter`.

---

## 0. How to use this document

- Work **top to bottom, one milestone at a time**. Don't start a milestone until the previous one's **exit criteria** are met.
- Tick `- [x]` as items are done. Every milestone ends with a **playtest + review** step.
- Anything marked **🔶 DECISION** needs your answer before that milestone starts (collected in §13).
- Anything marked **🎨 HF** is an asset we make with **Higgsfield**.
- Anything marked **💡 NEW** is an idea added beyond the original brief. Cut freely.

---

## 1. Vision in one paragraph

Stand in front of the webcam, raise your guard, and fight. The game reads your body (punches, kicks, blocks, leans, crouches, jumps and special gestures) and turns them into **polished, authored fighting animations**, while your real posture (lean, guard height, crouch depth) **subtly drives the fighter in real time**. You pick a fighter (Fire Warrior, Shadow Ninja, Lightning Warrior, …), learn its fixed move list, and climb a ladder of increasingly difficult opponents. Each victory earns a **power-up or a new special attack** for that fighter, which you learn by performing its gesture.

### Control philosophy (decided)

The player must feel in **complete control** of the avatar, but gameplay stays precise. So there are **two separate channels**:

1. **Mirroring channel (cosmetic, everything):** small hops, head movement, arm movement while idle, shifting weight, leaning. The avatar copies all of it, **with no gameplay effect**.
2. **Action channel (gameplay, strict):** a **fixed, pre-defined move list**. Each action (right punch, left kick, block, walk forward, …) has a specific pose/motion that must be matched. Only then does the authored animation play and the action count in the fight. Example: a block only happens when the defined block pose is held; just raising your hands a bit is only mirrored.

All actions are **taught to the player before their first fight** and listed in an always-available move list. It must feel like a real fighting game, not a webcam demo.

### Design pillars (used to judge every feature)

1. **Responsive:** a move must start on screen within ~150 ms of the player starting it.
2. **Readable:** both the player and the opponent's attacks are clearly telegraphed; every hit/block/dodge has clear feedback.
3. **Fair:** hits are earned. Spacing, timing, blocking and dodging matter; flailing doesn't win.
4. **Physical but playable:** sessions are tiring by nature, so fights are short, there are rest beats, and nothing needs a huge room.
5. **Polished:** hit-stop, particles, sound, screen shake, and smooth animation from day one of real art.

### One app, several motion experiences (decided 2026-12-22)

Motion Fighter is the first part of a **single application** that hosts several experiences built on the same webcam body/hand tracker (`src/tracking/`), all running privately in the browser:

| Experience                    | What it is                                            | When                                             |
| ----------------------------- | ----------------------------------------------------- | ------------------------------------------------ |
| **Motion Fighter** (the game) | This plan                                             | Now (main focus)                                 |
| **Sign Translator**           | Live sign language → English text (later also speech) | After the game is well along (see **S1** in §11) |
| More later                    | New ideas get added here as their own experience      | —                                                |

The tracking, smoothing, recording and replay tools are shared; each experience has its own screens and logic. The title screen becomes a **home menu** listing them.

---

## 2. The big technical risks (and how we beat them)

These are why the plan starts with a **feasibility spike** before any real game code.

| #   | Risk                                                                          | Why it matters                                       | Mitigation                                                                                                                                                                                      |
| --- | ----------------------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | **Latency** (camera ≈33 ms + inference ≈20–40 ms + recognition ≈60–120 ms)    | Fighting games live on timing                        | Detect moves at their **onset** (velocity spike), not completion; attack animations start with very short startup; AI attacks are telegraphed longer; **retroactive defence window** (see §6.6) |
| R2  | **Punching _toward_ the camera foreshortens the arm** in 2D                   | "Arm extension" looks like "arm shortening"          | Use MediaPipe **world landmarks** (3D, metres) for elbow angle and wrist depth; test "face camera" vs "angled stance" in the spike and pick from data                                           |
| R3  | **False positives** (scratching your nose = block; adjusting glasses = punch) | Breaks trust instantly                               | Per-move state machines with min velocity + min duration + required pre-pose; "fight stance" gating; idle false-positive rate measured on recordings                                            |
| R4  | **Lighting / background / camera quality variance**                           | Players' rooms differ                                | Setup screen with framing, lighting and distance checks; confidence thresholds; graceful "tracking lost" pause                                                                                  |
| R5  | **Room space**: full body needs ~2–3 m from camera                            | Many players can't                                   | Distance guide during setup; **upper-body (seated) mode** where kicks map to alternative gestures                                                                                               |
| R6  | **Performance**: Pose + Hand models together are heavy                        | Must hold 60 fps render                              | Run tracking in a **Web Worker**; run Hand Landmarker **only when needed** (gated); use lite models on weak machines                                                                            |
| R7  | **Art quality & consistency** with AI-generated assets                        | AI can't produce consistent frame-by-frame animation | AI for **character designs, body parts, backgrounds, VFX, references**; motion comes from a **skeletal rig**, not AI frames                                                                     |
| R8  | **Fatigue**                                                                   | Players tire in 3–5 minutes of real fighting         | Short rounds, stamina design that rewards technique over spam, rest screens between levels                                                                                                      |
| R9  | **Scope creep**                                                               | Huge vision                                          | Strict milestones, playable build at every milestone, "later" bucket                                                                                                                            |

---

## 3. Architecture (decided up front for quality)

### 3.1 Key principles

1. **One abstract input layer.** Motion tracking, keyboard and gamepad all produce the same `InputCommand`s (`PUNCH_LEAD`, `KICK_HIGH_REAR`, `BLOCK`, `DODGE_BACK`, `SPECIAL(id)`, …) plus a small continuous `PostureState` (lean, guard height, crouch depth).
   - We can build and test combat **with a keyboard** while tracking is still being tuned.
   - The AI opponent uses the exact same commands.
   - Online multiplayer later only has to send commands, never video.
2. **Deterministic combat simulation, separate from Phaser.** A pure TypeScript sim running at a **fixed 60 Hz tick**. Phaser only _renders_ the sim state. It can be unit-tested, replayed, and later supports rollback netcode.
3. **Data-driven content.** Moves, characters, specials, AI profiles and levels are JSON/TS data files, not code. Tuning means editing data.
4. **Recordable everything.** Landmark streams and input commands can be recorded and replayed, so recognisers get regression tests and bugs are reproducible.
5. **Privacy by design.** Video never leaves the device. Said clearly on screen.

### 3.2 Pipeline

```
Webcam ──► Tracking Worker (MediaPipe Pose [+ Hand, gated]) ──► Landmarks @ ~30 Hz
   ──► Filtering (One-Euro filter, confidence checks)
   ──► Normalisation (body-relative coords, scaled by shoulder width / torso length, mirror-corrected)
   ──► Feature extraction (joint angles, velocities, accelerations, relative positions)
   ──► Ring buffer (~1 s history of features)
   ──► Recognisers (one state machine per move: idle → wind-up → strike → recovery)
   ──► Intent arbiter (priorities, conflicts, debouncing, cooldowns)
   ──► InputCommand stream + PostureState  ◄── Keyboard / Gamepad / AI also feed here
   ──► Combat Sim (fixed 60 Hz, deterministic)
   ──► Renderer (Phaser 3): skeletal rig + live-posture layer + VFX + HUD + audio
```

### 3.3 Proposed tech stack

| Area                | Choice                                                                                  | Notes                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Engine              | **Phaser 3**                                                                            | Rendering, scenes, audio, input fallback                                              |
| Language            | **TypeScript (strict)**                                                                 |                                                                                       |
| Build               | **Vite**                                                                                |                                                                                       |
| Tracking            | **@mediapipe/tasks-vision**: Pose Landmarker (+ Hand Landmarker / Gesture Recognizer)   | GPU delegate, in a Web Worker                                                         |
| Animation           | **Custom cutout-bone rig in TypeScript** (decided)                                      | Bones + part sprites, keyframe clips in JSON, two-bone IK, layered blending; see §5.1 |
| Tests               | **Vitest** (sim, recognisers on recorded clips) + **Playwright** (smoke tests)          |                                                                                       |
| Quality             | ESLint + Prettier + TypeScript strict + GitHub Actions CI                               |                                                                                       |
| Dev tools           | Tweakpane / lil-gui tuning panel, in-game debug overlay                                 |                                                                                       |
| Save                | IndexedDB (via `idb-keyval`)                                                            | Campaign progress, settings, calibration                                              |
| Multiplayer (later) | Socket.IO for lobby/signalling + **WebRTC data channel** for gameplay, rollback netcode | Higgsfield "game" websites with realtime rooms are an alternative host                |

### 3.4 Folder structure

```
motion-fighter/
  src/
    core/          # deterministic combat sim (no Phaser, no DOM)
      sim/  moves/  physics/  rng/
    input/         # InputCommand types, keyboard, gamepad, input buffer
    tracking/      # MediaPipe worker, filters, normalisation, calibration
    recognition/   # feature extraction, per-move recognisers, arbiter, specials
    ai/            # opponent AI (same command interface)
    game/          # Phaser scenes: Boot, Setup, Menu, Map, Fight, Results
    render/        # rig, live-posture layer, VFX, camera effects
    ui/            # HUD, menus, tutorial overlays
    audio/
    data/          # characters, moves, specials, levels, AI profiles (JSON/TS)
    save/
  tools/           # landmark recorder/replayer, tuning panel, hitbox editor
  tests/           # unit + recorded-clip regression tests
  assets/          # source art (raw), processed atlases, audio
  docs/            # ADRs (architecture decisions), design notes
  server/          # (later) multiplayer
```

---

## 4. Motion recognition design

### 4.1 Calibration (every session, ~10 seconds)

- Player stands in **fight stance**; we record baseline hip height, shoulder width, torso length, arm/leg lengths, neutral lean.
- All thresholds are **relative to the player's body** (works for kids, adults, near or far from camera).
- Stores handedness (orthodox/southpaw) and play mode (full body or seated).

### 4.2 Starting recognition rules (tuned in M1/M4)

_S = shoulder width, T = torso length (from calibration). All values are starting points._

| Action                   | Main signals                                               | Trigger                                                                                                                                                                | Anti-false-positive                                                                                |
| ------------------------ | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **Straight punch L/R**   | wrist speed, 3D elbow angle (world landmarks), wrist depth | elbow opens from <110° to >150° within ~250 ms, with wrist speed > threshold                                                                                           | wrist above hip; must start from guard zone                                                        |
| **Hook** 💡              | wrist lateral arc, elbow stays bent                        | lateral wrist speed with elbow 70–120°                                                                                                                                 |                                                                                                    |
| **Uppercut** 💡          | upward wrist velocity from low position                    | wrist rises > 0.6 S fast                                                                                                                                               |                                                                                                    |
| **Low kick L/R**         | ankle lift, knee angle                                     | ankle rises > 0.4 S above baseline, below knee height of standing leg                                                                                                  | both ankles must have been grounded just before                                                    |
| **High kick L/R**        | ankle height vs hip                                        | ankle reaches ≥ hip height                                                                                                                                             |                                                                                                    |
| **Block (high)**         | both wrists near face, forearms vertical                   | held ≥ 120 ms                                                                                                                                                          | released when wrists drop below chin                                                               |
| **Low block**            | crouch + guard                                             | crouch state + block pose                                                                                                                                              |                                                                                                    |
| **Crouch / duck**        | hip drop                                                   | hips drop > 25 % T vs baseline                                                                                                                                         |                                                                                                    |
| **Jump**                 | hip vertical velocity, ankles                              | hips rise > 15 % T fast                                                                                                                                                |                                                                                                    |
| **Lean / sway (dodge)**  | shoulder midpoint vs hip midpoint angle                    | lean > ~15° away from the opponent = back-sway dodge; lean sideways = slip                                                                                             | short hold required                                                                                |
| **Walk forward/back**    | step direction + hip midpoint X vs calibrated centre       | defined **step gesture**: one step toward the opponent's side = walk forward, step away = walk back, hold the stepped position = keep walking, return to centre = stop | small weight shifts and hops are mirrored only; the step must clear a minimum distance and be held |
| **Dash forward/back** 💡 | two quick steps in the same direction                      | double step within ~400 ms                                                                                                                                             |                                                                                                    |
| **Special gestures**     | multi-step templates (pose + hand sign + motion)           | see §7                                                                                                                                                                 | gated by "special stance"                                                                          |

### 4.3 Recognition quality rules

- Recognise **sequences**, not frames: every recogniser is a state machine over the 1-second feature buffer.
- **Lead vs rear hand** mapping, not "left/right on screen". Fixes mirroring and side-switching.
- Every detection carries a **confidence** and an **onset timestamp**.
- Arbiter rules: one attack at a time per limb; block beats punch when both hands are up; specials beat normals when a special template completes.
- Metrics we track (on a labelled recording set):
  - **Recall** per move ≥ 95 %
  - **False positives** while idle/walking < 1 per minute
  - **Onset-to-command latency** ≤ 120 ms (p90)

### 4.4 Dev tooling for recognition (built early, saves weeks)

- **Debug overlay:** skeleton, joint angles, velocities, live recogniser states, last detections.
- **Recorder / replayer:** save landmark streams as JSON clips, replay them through the pipeline without a camera.
- **Labelled test set:** clips of each move (and of "doing nothing": talking, scratching, drinking water) used in automated regression tests.
- **Tuning panel:** live sliders for every threshold, export to data file.

---

## 5. Hybrid animation design

Three layers blended per fighter. This is how the two control channels (§1) show on screen: L1 is the **action channel**, L2 is the **mirroring channel**.

| Layer                  | Content                                                                                                                     | Source                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **L0: Base**           | idle stance, walk, crouch, jump                                                                                             | authored clips                                                                                                         |
| **L1: Actions**        | attacks, blocks, dodges, hit reactions, knockdowns, specials, victory/defeat                                                | authored clips (with startup / active / recovery frames that match the sim's frame data)                               |
| **L2: Live mirroring** | torso lean, head offset, arm positions (via two-bone IK), guard height, small hops, crouch depth, torso twist, weight shift | **driven by the player's real body**, applied additively / via IK. Purely visual: never changes hitboxes or game state |

- **Influence weight curve:** L2 is strong during idle and walking, fades to ~0 during authored attacks and hit reactions, and blends back during recovery. That keeps it responsive without breaking polished animations.
- **Latency hiding:** attack clips have short startup (2–4 frames) because recognition has already spent time; anticipation is shown through the L2 posture layer (the player's own wind-up is visible).
- **Placeholder first:** until real art exists, fighters are a procedural capsule/stick rig drawn with Phaser Graphics, so every mechanic is built and tuned before art.

### 5.1 Custom rig system (decided: no Spine)

- **Runtime:** bone hierarchy (root → hips → spine → chest → neck/head, shoulders → upper arm → forearm → hand, hips → thigh → shin → foot), each bone with a part sprite, pivot, draw order.
- **Clips:** keyframes per bone (rotation, offset, scale, sprite swap, draw-order swap), easing curves, events (e.g. `hit_active`, `sfx`, `vfx`), stored as JSON.
- **Blending:** crossfades between clips, layered tracks (L0/L1/L2), per-bone layer masks (e.g. upper body attacks while legs walk).
- **IK:** two-bone IK for arms and legs, used by the mirroring layer and for foot planting.
- **Tooling (we build it):** a small in-browser **animation editor**: load a character's parts, pose bones, set keyframes on a timeline, scrub, preview with onion skin, overlay a reference video frame, export JSON. Also a **hitbox editor** bound to clip frames.
- **Pose-capture helper** 💡: since we already track the body, the editor can **capture a pose from the webcam** as a starting keyframe, then we polish it by hand. Fast way to block out clips.

- 💡 **Player ghost:** a small skeleton (not video) of the player in the HUD corner for feedback. Optional live camera thumbnail toggle.

---

## 6. Combat design

### 6.1 Core resources

| Resource                  | Purpose                                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Health**                | Lose it all = round lost                                                                                                                                |
| **Stamina**               | Every attack costs stamina; regenerates quickly when not attacking. Empty = slower and weaker attacks. **Stops flailing**, rewards deliberate technique |
| **Focus (special meter)** | Builds by landing hits, blocking and perfect parries; specials consume it                                                                               |
| **Cooldowns**             | Each special has its own cooldown                                                                                                                       |

### 6.2 Move data (per move)

`startup / active / recovery frames`, `damage`, `chip damage`, `stamina cost`, `hit level (high/mid/low)`, `hitboxes per frame`, `hitstun`, `blockstun`, `knockback`, `cancel windows`, `can be parried`, `sfx/vfx ids`.

### 6.3 Hit levels and defence

| Attack                       | Beaten by                                                |
| ---------------------------- | -------------------------------------------------------- |
| High (jab, cross, high kick) | Block, crouch/duck, back-sway                            |
| Mid (body hooks, front kick) | Block, back-sway                                         |
| Low (low kick, sweep)        | Jump, low block, step back                               |
| Projectile special           | Block (with chip), jump, or a character-specific counter |

### 6.4 Hit feedback (game feel)

Hit-stop (freeze 3–8 frames scaled by damage), screen shake, impact flash, particles, distinct SFX for hit/block/parry, knockback, stagger, knockdown + wake-up, slow-motion on the final KO hit.

### 6.5 Advanced systems

- 💡 **Perfect block / parry:** block within ~150 ms before impact → opponent staggers, counter window opens.
- 💡 **Combos from movement sequences:** jab → jab → cross, or cross → low kick, recognised as strings with bonus damage.
- 💡 **Form grading:** fast, full-extension strikes are graded ("Clean!", "Perfect form!") for slightly higher damage. Rewards real technique.
- **Auto-lunge:** attacks step the fighter slightly forward, so the player doesn't have to physically walk much.

### 6.6 💡 Retroactive defence window (latency forgiveness)

Because a block or dodge is detected ~100 ms after the player actually starts it, in **single-player** the sim keeps a short history. If a hit lands and a block/dodge is then detected with an **onset timestamp before the impact**, the hit is converted into a block/dodge. This makes defence feel fair despite camera latency. (Online play uses rollback, which handles it naturally.)

### 6.7 Match structure

Best of 3 rounds, 60-second round timer, KO or time-out (more health % wins), round transitions with short rest beats.

---

## 7. Special attack system

- A **special** = gesture template + effect + data (`damage`, `focus cost`, `cooldown`, `range`, `startup`, `vfx`, `sfx`, `counter rules`).
- **Gesture templates** are multi-step sequences, for example:
  - **Fireball:** both hands raised near chest → thrust forward together.
  - **Shadow Teleport:** forearms crossed at chest → rapidly separated → reappear behind opponent.
  - **Lightning Call:** one arm straight up + hand sign (two fingers) → arm brought down.
- **Special stance gating:** the Hand Landmarker only runs when a template's first step is detected (e.g. hands raised), saving performance and reducing false triggers.
- Implementation path: hand-written template state machines first → later 💡 **DTW (dynamic time warping) template matching** so new specials can be defined by _recording_ a gesture.
- 💡 **"Learn the move" trial:** when a special is unlocked, the player must perform its gesture 3 times correctly in the dojo to master it. Doubles as gesture calibration for that player.
- 💡 **Custom gesture remap** (later): players re-record a special's gesture if the default is hard for them.

---

## 8. Campaign / level mode (current main focus)

### 8.1 Structure (decided: pick a character)

- The player **picks a character** at the start: **Fire Warrior**, **Shadow Ninja**, **Lightning Warrior** (more later). Each has its own fighting style, stats, fixed move list and **special-attack tree**.
- **Before the first fight**, the chosen character's **Move School** teaches every action in its move list (mandatory the first time, replayable any time).
- Each character starts with its basic moves and **one** special; the rest of its specials and power-ups are **unlocked by winning levels**.
- The ladder is split into **chapters** (arenas/themes), each **3–4 normal fights + 1 boss**. Opponents are generic fighters plus the _other_ playable characters as rivals and bosses.
- MVP: **1 character, ≈ 10 levels**. Then add the other characters, and grow to ≈ 20–25 levels.
- Progress is saved **per character**. Shown on a **level map** with locked/unlocked/completed nodes and star ratings.

Example unlock path for Fire Warrior: start with _Fireball_ → level 3 _Flame Uppercut_ → level 5 boss _Fire Wall_ → level 8 _Phoenix Dive_ → final boss _Inferno_ (ultimate).

### 8.2 Rewards

| Win type                                                      | Reward                                                                                                                               |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Normal fight                                                  | **Pick 1 of 3 power-ups** (e.g. +10 % punch damage, faster stamina regen, longer parry window, extra focus on hit, small life-steal) |
| Boss fight / milestone levels                                 | **New special attack** from the character's tree (learned via the gesture trial) + chapter badge                                     |
| Star challenges (no damage taken, win < 30 s, land 3 parries) | Cosmetic unlocks / upgrade points                                                                                                    |

### 8.3 Difficulty curve

Each level is harder than the last through **AI profile + stats + new mechanics**:

| Knob                     | Early           | Late                                                                         |
| ------------------------ | --------------- | ---------------------------------------------------------------------------- |
| AI reaction time         | 600 ms          | 250 ms (never below what a human on camera can answer)                       |
| Block / dodge chance     | 10 %            | 55 %                                                                         |
| Aggression               | low             | high, with pressure strings                                                  |
| Uses specials            | never           | smartly, with feints                                                         |
| Reads player habits 💡   | no              | yes (punishes repeated moves)                                                |
| Opponent stats           | low HP / damage | higher                                                                       |
| New mechanic per chapter | —               | blocker, low-kick specialist, projectile zoner, teleporter, multi-phase boss |
| Arena hazards 💡         | none            | e.g. fire vents, lightning strikes (telegraphed)                             |

**Fairness rule:** AI attack telegraphs stay readable at every level. Late difficulty comes from _decisions_, not superhuman speed.

### 8.4 Opponent AI

- Utility-based AI (or behaviour tree) that scores options: approach, retreat, attack, block, dodge, special, bait.
- Driven entirely by an **AI profile data file** per opponent.
- Uses the same `InputCommand` interface as the player.
- Training dummy modes: stationary, blocking, attacking on a timer (for the dojo).

---

## 9. Higgsfield asset plan 🎨

| Asset                            | Higgsfield use                      | Notes                                                                                                                                     |
| -------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Art direction / mood boards      | Image generation                    | Settle on an **original look** (Shadow Fight 2 inspires the genre; we stay visually distinct, not a silhouette clone)                     |
| Character designs & turnarounds  | Nano Banana / GPT Image             | Hero + every opponent and boss                                                                                                            |
| **Body-part sheets** for the rig | Image generation, then slicing      | Separate head, torso, upper/lower arms, hands, legs, feet. Your existing ricksclips skill already has slicing/puppet tooling we may reuse |
| **Animation reference videos**   | Video (Seedance)                    | "Fighter performs a spinning kick" clips used as rotoscope reference when keyframing                                                      |
| Arena backgrounds                | Image generation                    | Split into 3–4 **parallax layers** (sky / far / mid / foreground)                                                                         |
| VFX sprite sheets                | Spritesheet generation              | Fire, lightning, shadow smoke, hit sparks, dust                                                                                           |
| UI art                           | Image generation                    | Logo, power-up icons, level map, badges                                                                                                   |
| Music                            | Audio generation                    | Menu, map, per-chapter fight themes, boss theme                                                                                           |
| SFX                              | Audio generation                    | Punches, kicks, blocks, whooshes, specials, crowd                                                                                         |
| Announcer voice                  | ⚠️ Higgsfield isn't a TTS tool      | Separate TTS service or record it ourselves                                                                                               |
| Trailer / devlog content 💡      | Video tools + your YouTube pipeline | A dev-log series is natural content for this channel workspace                                                                            |

Rules: keep an **asset log** (prompt, model, date, file) for every generated asset; check licensing terms; keep raw generations in `assets/raw/` and processed files in `assets/processed/`.

---

## 10. Quality standards (apply throughout)

- **Definition of Done** for any feature: works with motion AND keyboard · has tests where logic exists · tunable values in data, not code · no console errors · holds 60 fps on the target machine · reviewed.
- **Performance budget:** render 60 fps; tracking ≥ 25 fps; sim tick < 2 ms; motion-to-screen ≤ 150 ms target / 200 ms max.
- **Target platform (v1):** desktop/laptop, Chrome & Edge; Firefox/Safari checked later. 🔶 DECISION on mobile.
- **Git workflow:** feature branches, small commits, PR review, CI must be green (lint, types, tests, build).
- **ADRs:** every major technical decision gets a short note in `docs/adr/`.
- **Playtests:** at the end of every milestone, at least one session with someone who hasn't played it. Write down what confused them.
- **Safety & comfort:** play-space check, "clear the area" warning, distance warning if too close to screen, break reminders, optional warm-up.

---

## 11. Milestones & checklist

### M0: Foundations & decisions

- [x] Answer the blocking 🔶 decisions in §13 (D1, D2, D3, D7). The rest are not needed for M0/M1
- [x] Create own repo at `~/Documents/motion-fighter` (git init) and move this plan into it as `docs/PLAN.md`
- [x] Public GitHub repo: https://github.com/chiruvarshith/motion-fighter
- [x] Auto-deploy a playable build to GitHub Pages on every green push to `main`: https://chiruvarshith.github.io/motion-fighter/
- [x] Scaffold Vite + TypeScript (strict) + Phaser 3
- [x] ESLint, Prettier, Vitest, Playwright, path aliases (`@/` → `src/`)
- [x] GitHub Actions CI: typecheck → lint → format → unit tests → build, then e2e smoke test
- [x] Folder structure from §3.4; `docs/adr/0001-architecture.md`
- [x] README with setup steps
- [x] Check machine baseline (see below)
- [x] Lint rule enforcing sim purity in `src/core` (no Phaser, DOM layers, `Math.random`, `Date.now`)
- [x] `FixedStep` 60 Hz sim clock with unit tests

**Baseline dev/target machine (2026-12-21):** Apple M1, 8 GB RAM, macOS 13, built-in FaceTime HD camera (720p), Chrome. If tracking holds 25+ fps here, mid-range laptops will be fine. Note: Playwright's bundled Chromium no longer supports macOS 13, so local e2e runs use the installed Chrome.

- **Exit:** empty Phaser scene runs, CI green.

### M1: Tracking feasibility spike (GO / NO-GO gate)

**Tool built:** the **Tracking Lab** at [`/lab.html`](https://chiruvarshith.github.io/motion-fighter/lab.html) (code in `src/lab/`, `src/tracking/`, `src/recognition/spike/`).

- [x] Webcam access, permission flow, device picker, resolution choice, friendly camera errors
- [x] MediaPipe Pose Landmarker lite / full / heavy, GPU with automatic CPU fallback
- [x] Tracking in a Web Worker **or** on the main thread (switchable, to compare)
- [x] Skeleton overlay coloured by landmark confidence, flashes the limb that triggered
- [x] Latency measurement: camera capture → result, and capture → on screen
- [x] Hand Landmarker alongside Pose: off / only when hands raised / every frame
- [x] Punch detection two ways: **3D** (world landmarks, elbow angle) and naive **2D** (image reach), to answer R2
- [x] Rough first kick (low/high) and block detectors, thresholds tunable live
- [x] Benchmark that tries 9 model / thread / hands / delegate combinations automatically
- [x] Guided tests (idle, punches facing + angled, kicks, blocks) scoring recall, false positives and move→detect delay
- [x] Report: copyable summary + full JSON with body-point recordings (first labelled clips for M2)
- [x] Unit tests for detectors (incl. the foreshortening case) + browser tests with a fake camera
- [x] **You:** benchmark #1 on the M1 laptop (results in `docs/spike/README.md`): **speed and delay pass**
- [x] Playtest feedback round 1 → fixes (see below): smoothing, punch detector v2, arm arbitration, left/right check
- [x] Step-to-walk movement prototype (forward / back / stop) + live movement bar + guided tests
- [x] ~~Guided-test round with the new detectors~~ → replaced (D11): calibrating before seeing an avatar was hard, so tuning now happens **in the training arena**, watching the fighter copy you. The lab stays as a diagnostics tool.
- [x] Playtest round 2 (2026-12-21): left/right punches still mixed up; side fighter glitchy; converting the front view to a side view doesn't work well → v2 below (D12, D13)
- [ ] **You:** in the training arena, press **Teach your moves (3 min)**, download the recording and send it (ideally one facing the camera and one angled)
- [ ] Find the real cause of the left/right mix-ups from the recording (`pnpm replay <file>`), fix, and keep the recording as a regression test
- [ ] Tune thresholds from that; decide facing vs angled stance (D8) and default model/mode
- [ ] Finalise `docs/adr/0002-tracking.md` with the numbers and the GO / NO-GO call

**Early numbers (Chrome fake camera on the M1, 20 fps source, no person):** lite pose model ≈ 15–18 ms per frame on GPU, hand model ≈ 11–13 ms, capture → result ≈ 35–45 ms. In worker mode the page stays at 60 fps with no long tasks. Real-camera numbers are still needed.

**Playtest round 1 (2026-12-21): what was wrong and what changed**

| Problem you saw                               | Cause                                                                                                                           | Fix                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hand brought near the face counted as a punch | Only the elbow angle was checked, and 3D landmarks jitter a few cm per frame (looks like >1 m/s at 30 fps), worst near the face | **One-Euro smoothing** on all landmarks; **punch v2** needs the fist to travel from guard (≤ 65 % of arm length) to nearly full reach (≥ 88 %) quickly, moving _away from the shoulder_ over 2+ frames, ending at chest height or above. Bringing a hand to the face _shortens_ the reach, so it can't fire |
| Left and right punches mixed up               | When one arm punches, the body twists and the guard arm moves too; both could fire                                              | **Arm arbitration**: one punch per frame (the faster arm), and the other arm is ignored for 200 ms after a punch. Plus a **left/right check** in Calibration in case a camera mirrors the image                                                                                                             |
| Moving forward/back did nothing               | Not built yet (planned for M5)                                                                                                  | Pulled forward: **step sideways to walk** (hips, so leaning doesn't move you), with a dead zone, hold time and live movement bar                                                                                                                                                                            |

Each fix has a unit test reproducing the problem.

**Lessons so far:**

- The normal fight stance (fists up by the chin) looks like a block. **Block needs its own distinct pose** (fists together, covering the face). This affects the move-list design.
- Kick height must be judged at the top of the lift, not when the kick is first detected.
- MediaPipe in a module worker needs a separate loader URL per model (browser caches ES-module imports).
- Hands and pose in one worker don't fit in a 33 ms frame (17–20 fps), and "only when hands raised" gating doesn't help in a fighting stance. Specials (M8) need hands in a parallel worker or only during a special-move window.

- **Exit:** ≥ 25 fps tracking, ≤ 150 ms latency, punches detected reliably. Otherwise adjust design before continuing.

### Training arena prototype (pulled forward from M3–M5, 2026-12-21)

Open the game → **Start training** (works with camera or keyboard).

- [x] Side-view placeholder fighter rig (10 bones, near/far limbs, feet stay on the floor) — `src/render/rig.ts`
- [x] ~~Mirroring channel v1: 3D pose projected onto the side view~~ → removed in v2. It relied on depth (distance from the camera), the noisiest thing the tracker estimates, so limbs jittered and snapped
- [x] Authored punch / kick / block / walk animations blended over the mirrored pose, timed by frame data so the pose peaks on the hit frame — `src/render/actionClips.ts`
- [x] Deterministic training sim: walking, spacing, move frame data, 8-frame input buffer, auto-lunge, hits, knockback, dummy HP, KO and reset — `src/core/combat/` (unit tested)
- [x] Motion and keyboard both produce the same commands (A/D walk, J/K punch, U/I kick, Shift = high, Space block)
- [x] Hit-stop, screen shake, hit sparks, damage numbers, dummy wobble/flash, HP bar
- [x] Camera thumbnail (mirrored, with skeleton) so you can compare yourself with the fighter; movement bar; detection feed with delay
- [x] Standing spot set automatically once you stand still for 0.7 s (C to reset)
- [x] Browser test: walk up and hit the dummy with the keyboard

**v2 after playtest round 2 (D12, D13):**

- [x] **Front copy** (left panel): a mirror-image figure drawn straight from the camera's 2D points, no conversion, so it shows exactly what's tracked. Orange glove = your left hand, blue = your right, in both views; the glove glows when that hand's punch is recognised — `src/render/frontCopyView.ts`
- [x] **Side fighter follows only what a front camera sees reliably**: crouch, hop, sideways lean (as forward/back lean) and each hand's height, all from 2D image points and eased; everything else is smooth authored animation — `src/input/posture.ts`, `src/render/posturePose.ts`
- [x] **Teach your moves** (≈3 min, on a beat, pauses when you leave the view): idle, 10 right / 10 left / 12 mixed punches, low kicks both legs, high kicks, blocks, steps. Live per-rep dots (correct / wrong side / missed), results table with a left/right punch confusion table, download / copy summary. Recording = body points only, stays local until you send it — `src/recognition/teach/`, `src/ui/teachOverlay.ts`
- [x] `pnpm replay <recording> [--set punch3d.extendedReach=0.85]` re-scores a recording with the current or changed detectors (live vs replay), for tuning on real movements
- [x] Browser test: camera screen, teach session start/pause/stop

**Playtest round 3 (2026-12-22):** front copy showed only head + shoulders and the side fighter didn't follow. Cause: hips out of view (close to the camera / sitting) made the posture reader drop everything, and the front copy hid every unsure point.

- [x] Arms are read even when the hips are out of view (hip position estimated from shoulder width); crouch / lean / hop only with hips in view
- [x] Front copy draws unsure points faded instead of hiding them, anchors on the shoulders when the feet aren't visible, and says **"Step back"** when your legs are out of view
- [x] Side fighter's arm **reaches** as far as the punch detector measures your reach, and its **knee lifts** with yours (so the avatar shows what the detector sees)

**Playtest round 4 (2026-12-22):** real punches didn't make the fighter punch. Cause, reproduced in a test: MediaPipe squashes depth, so a punch straight at the camera is reported at ~half its real length and speed (reach 0.74 of arm length vs the 0.88 needed, 0.66 m/s vs 1.5); and fists near the face got low confidence, which reset the detector.

- [x] **Punch v3**: fires on either trigger: (A) reach, with lower bars (0.82 of arm length, 1.0 m/s) or (B) **elbow snap** (elbow from bent ≤ 110° to straight ≥ 135° at ≥ 300°/s while the fist moves forward), which survives squashed depth. Earlier false-alarm tests (hand to face, face jitter, arm drop, other arm moving) still pass
- [x] Arms usable at tracker confidence ≥ 0.3 (was 0.5)
- [x] **Missed punches are explained** in the move feed, e.g. "✗ right punch not counted: arm not straight enough (120°, needs 135°)" or "too slow"

### M2: Motion input pipeline

- [ ] One-Euro filter on landmarks; confidence handling; "tracking lost" event
- [ ] Mirror correction and lead/rear limb mapping
- [ ] Calibration flow (stance capture, body measurements, stored per session)
- [ ] Normalised feature extraction (angles, velocities, accelerations)
- [ ] 1-second ring buffer
- [ ] Recogniser framework (state-machine base class, confidence, onset timestamp)
- [ ] Intent arbiter
- [ ] `InputCommand` + `PostureState` types, input buffer (leniency ~6 frames)
- [ ] Keyboard + gamepad adapters producing the same commands
- [ ] **Landmark recorder / replayer** tool
- [ ] **Debug overlay** + **tuning panel**
- [ ] Record first labelled clip set (each basic move ×20, plus idle "noise" clips)
- [ ] Regression tests running recognisers over recorded clips
- **Exit:** commands produced from motion and keyboard; recordings replay deterministically.

### M3: Combat sim core (can overlap M2, uses keyboard)

- [ ] Fixed 60 Hz deterministic tick, seeded RNG
- [ ] Fighter state machine (idle, walk, crouch, jump, attack, block, hitstun, blockstun, knockdown, KO)
- [ ] Move data format (§6.2) + first moves: jab, cross, low kick, high kick
- [ ] Hitboxes / hurtboxes per frame; hit detection; range
- [ ] Damage, chip damage, hitstun, blockstun, knockback, pushback
- [ ] Health + stamina systems
- [ ] Placeholder capsule/stick rig renderer in Phaser
- [ ] Stationary training dummy
- [ ] Hitbox debug view
- [ ] Unit tests for sim (hits, blocks, frame timing)
- **Exit:** with keyboard, hit a dummy with 4 moves; frame data respected; tests pass.

### M4: ⭐ FIRST PROTOTYPE: motion fights the dummy

_(This is your original "first prototype" list, items 1–6.)_

- [ ] Wire motion `InputCommand`s into the sim
- [ ] Left/right punch recognisers tuned to targets (§4.3 metrics)
- [ ] Left/right, high/low kick recognisers tuned
- [ ] Attack animations triggered from recognition (placeholder rig)
- [ ] Basic hit-stop, shake, hit spark, punch SFX (placeholder)
- [ ] Dummy reacts (hit reaction, health bar)
- [ ] Measure: recall, false positives, latency. Record in docs
- [ ] Playtest with 2+ people of different heights
- **Exit:** "Throw a punch, the fighter punches, the dummy gets hit" feels immediate and reliable.

### M5: Defence & movement

- [ ] Block (high) and low block
- [ ] Crouch / duck, jump
- [ ] Lean/sway dodge, slip
- [ ] Walk forward/back via the defined step gesture + dash (double step) + auto-lunge on attacks
- [ ] Mirroring channel v1: avatar copies lean, head, idle arms, small hops with no gameplay effect
- [ ] Check that mirrored movements never trigger actions (test clips of "fidgeting while in stance")
- [ ] Hit levels (high/mid/low) and their counters (§6.3)
- [ ] Perfect block / parry + counter window
- [ ] Retroactive defence window (§6.6)
- [ ] Dummy modes: attacks on timer, blocks, mixed
- [ ] Extend recording set + regression tests for all new moves
- [ ] False-positive pass ("normal person behaviour" clips)
- **Exit:** can defend against a timed-attack dummy using only the body.

### M6: Art, hybrid animation & game feel

- **Target look (your request, 2026-12-21):** detailed, attractive, hand-drawn-quality 2D fighters at the level of commercial fighting games (Street Fighter / Tekken-class polish, in 2D), with our **own original** characters and style. Stick figures are only for the trial phase. Movement must look smooth and flowing: authored animation carries the quality, your body only nudges it.
- [ ] 🎨 Art direction locked (mood board, palette, style guide)
- [ ] 🎨 Hero character design + turnaround
- [ ] 🎨 Hero body-part sheet → sliced into parts
- [ ] Custom rig runtime: bones, parts, clips JSON, crossfades, layered tracks, per-bone masks, two-bone IK (§5.1)
- [ ] Animation editor tool (timeline, keyframes, onion skin, reference-video overlay, export) + webcam pose-capture helper
- [ ] Hitbox editor bound to clip frames
- [ ] Hero clips: idle, walk, crouch, jump, jab, cross, hook, uppercut, low kick, high kick, block (high/low), sway, slip, hit reactions (high/mid/low), knockdown, wake-up, victory, defeat
- [ ] 🎨 Seedance reference videos for complex moves
- [ ] Live mirroring layer (L2) on the real rig, IK-driven arms, + influence weight curve
- [ ] 🎨 First arena with parallax layers
- [ ] 🎨 VFX: hit sparks, block sparks, dust, trails
- [ ] 🎨 SFX set v1; music for fight + menu
- [ ] Polish game feel: hit-stop tuning, camera zoom/shake, KO slow-mo
- **Exit:** a screenshot or clip looks like a real fighting game.

### M7: Opponent AI & full match loop

- [ ] AI framework (utility AI) using `InputCommand`s
- [ ] AI profile data format (§8.3 knobs)
- [ ] 3 difficulty profiles to start
- [ ] Round system: best of 3, timer, KO, time-out, round transitions
- [ ] HUD: health, stamina, focus, timer, round markers, combo/feedback text
- [ ] Pause on tracking lost; pause menu
- [ ] Results screen
- [ ] 🎨 First opponent character (design + parts + clips)
- **Exit:** full best-of-3 fight against an AI that feels fair.

### M8: Special attack system

- [ ] Hand Landmarker integration with gating (special stance)
- [ ] Gesture template framework (multi-step, timed)
- [ ] Focus meter + per-special cooldowns
- [ ] Projectile system (spawn, travel, collide, block chip, clash)
- [ ] Special 1: **Fireball** (gesture, sim, 🎨 VFX, SFX)
- [ ] Special 2: **Shadow Teleport**
- [ ] Special 3: **Lightning Call** (with hand sign)
- [ ] "Learn the move" gesture trial
- [ ] Special false-positive and recall tests
- [ ] AI can use and counter specials
- **Exit:** all three specials trigger reliably by gesture and look spectacular.

### M9: Campaign / level mode

- [ ] Character select screen (1 character in MVP, slots for the rest)
- [ ] Per-character special-attack tree + unlock rules
- [ ] Move School: mandatory first-time lesson for every move in the character's move list; move-list screen in pause menu
- [ ] Level data format (opponent, AI profile, arena, rules, rewards, star challenges)
- [ ] 🎨 Level map screen
- [ ] Progression + save system (IndexedDB)
- [ ] Power-up system (pick 1 of 3) + 10–15 power-ups
- [ ] Boss fights (multi-phase) with special-attack rewards
- [ ] Star challenges per level
- [ ] First character (🔶 which one, decide at M8) with ≈ 10 levels = **MVP campaign**
- [ ] 🎨 Opponents, arenas and music for the MVP ladder
- [ ] Difficulty curve tuning via playtests
- [ ] Characters 2 and 3: designs, parts, clips, specials trees, their ladders (after MVP is validated)
- **Exit:** with one character, play from Move School to the final MVP boss with a smooth difficulty ramp and unlocks along the way.

### M10: Onboarding, settings, polish → **v1.0 single-player**

- [ ] Setup wizard: camera choice, framing guide, distance check, lighting check, play-space warning
- [ ] Polish Move School (live feedback: "punch faster", "hold the block pose")
- [ ] Training dojo (free practice + drills)
- [ ] Settings: sensitivity per move group, handedness, audio, graphics quality, show camera thumbnail
- [ ] Break reminders, comfort options
- [ ] Performance pass on low-end machine (lite model, quality presets)
- [ ] Browser checks (Chrome, Edge, Firefox, Safari)
- [ ] Error handling: no camera, permission denied, camera in use, WebGL issues
- [ ] 🎨 Logo, title screen, menu art
- [ ] Deploy (static hosting) + privacy note
- **Exit:** a new player can open the link, set up, learn, and play the campaign without help.

### M11: Local multiplayer, one camera (later)

- [ ] Pose Landmarker with `numPoses: 2`; identity tracking by position + continuity
- [ ] Assign hands to the nearest pose wrist
- [ ] Each player keeps to their half of the camera view; on-screen zone guide
- [ ] Handle occlusion/crossing (pause and re-identify)
- [ ] Per-player calibration
- [ ] Character select + versus mode
- **Exit:** two people fight reliably in front of one webcam.

### M12: Online multiplayer, two cameras (later)

- [ ] Server: Node + Socket.IO for lobby, rooms, signalling (or Higgsfield realtime rooms)
- [ ] WebRTC data channel for gameplay
- [ ] Rollback netcode on the deterministic sim (send `InputCommand`s only, plus low-rate posture for visuals)
- [ ] Room codes / invite links, reconnection, desync detection
- [ ] Network stats overlay; testing with simulated lag
- **Exit:** smooth online fight at ≤ 100 ms ping.

### S1: Sign Translator (second experience in the app; started 2026-12-25)

**Detailed plan and checklist: [`sign/PLAN.md`](sign/PLAN.md).** The summary below is kept for context.

Live translation of sign language into English text, in the same app, using the same tracker (pose + **hands**, which Motion Fighter keeps off for speed).

- [x] Choose the sign language first (D14): **ASL**, decided 2026-12-25. Options were: e.g. **ISL** (Indian), **ASL** (American) or **BSL** (British). They're different languages with different signs and grammar
- [ ] Involve Deaf signers from the start (vocabulary, testing, what's actually useful); don't build it only from datasets
- [ ] Stage 1: **fingerspelling** (letters, mostly static hand shapes): hand tracker + a small classifier; live letter-by-letter text
- [ ] Stage 2: **isolated signs** (a few hundred common words), learned from public datasets (e.g. INCLUDE for ISL, WLASL for ASL) plus our own recordings, using the teach-session recording tools
- [ ] Stage 3: **continuous signing → English sentences**: sign-sequence model + grammar step (sign languages have their own grammar; facial expressions carry meaning too, so the face tracker joins)
- [ ] Hands in a parallel worker (M1 lesson: hands + pose in one worker is too slow)
- [ ] Honest UI: show confidence and alternatives, never present a guess as certain
- **Exit (stages 1–2):** a signer can fingerspell names and use common words, and they appear as English text with high accuracy.

Note: full real-time continuous sign → English is still an open research problem, so stages 1–2 are the realistic first goal; stage 3 is ambitious.

### M13: Later bucket (ideas, not commitments)

- [ ] More playable characters beyond the first three
- [ ] Character select for versus modes (reuses campaign character select)
- [ ] DTW-based custom gesture recording
- [ ] Fitness stats (time active, estimated calories, punches thrown) 💡
- [ ] Daily challenges, leaderboards 💡
- [ ] Replay + shareable highlight GIF/clip of the KO 💡
- [ ] Shout-the-move-name voice bonus (Web Speech API) 💡
- [ ] Cosmetics (outfits, effects)
- [ ] Spectator mode
- [ ] Seated / upper-body mode (kick alternatives), per D5
- [ ] Mobile/tablet support

---

## 12. Suggested order at a glance

```
M0 Foundations → M1 Tracking spike (go/no-go)
      → M2 Motion pipeline ─┐
      → M3 Combat sim ──────┴→ M4 ⭐ First prototype
      → M5 Defence → M6 Art & feel → M7 AI & matches
      → M8 Specials → M9 Campaign → M10 v1.0 release
      → M11 Local MP → M12 Online MP → M13 Later
```

---

## 13. Decisions

### Decided (2026-12-21)

| #   | Decision              | Answer                                                                                                                                                                                               |
| --- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Animation system      | **Custom cutout-bone rig** + our own editor tooling (§5.1)                                                                                                                                           |
| D2  | Campaign hero         | **Pick a character**; each has its own move list and specials tree unlocked by winning                                                                                                               |
| D3  | Moving & control feel | **Explicit step gestures** for walking; **everything else mirrored cosmetically**; actions only from strict, pre-taught poses (§1, §4.2)                                                             |
| D7  | Project home          | **Own repo** at `~/Documents/motion-fighter`                                                                                                                                                         |
| D11 | How to tune tracking  | **In the game, with the avatar copying you**, instead of a separate calibration/test pass first (your request, 2026-12-21)                                                                           |
| D12 | Avatar following      | **Front copy + side fighter**: a front-view copy shows exact tracking; the side fighter uses authored moves plus only reliable signals (crouch, hop, lean, hand height). No front→side 3D conversion |
| D14 | Sign language         | **ASL** (American) for the Sign Translator: the most public training data (2026-12-25)                                                                                                               |
| D15 | App structure         | **One app** hosting several motion experiences (game first, Sign Translator next) on a shared tracking core (2026-12-22)                                                                             |
| D13 | Fixing accuracy       | **Teach-your-moves recordings** as ground truth: tune detectors on your real movements, keep recordings as regression tests (local only)                                                             |

### Still open 🔶

| #   | Decision                                   | Options                                      | My recommendation                                                       |
| --- | ------------------------------------------ | -------------------------------------------- | ----------------------------------------------------------------------- |
| D4  | Platform for v1                            | Desktop browser only vs also mobile/tablet   | **Desktop only** for v1                                                 |
| D5  | Seated mode in v1                          | Yes / later                                  | **Later**; the move list depends on full-body moves                     |
| D6  | Art direction                              | To explore with Higgsfield mood boards in M6 | Original, high-contrast style, distinct from Shadow Fight's silhouettes |
| D8  | Facing camera vs angled stance             | Decided by data in M1                        | —                                                                       |
| D9  | Which character is built first for the MVP | Fire / Shadow / Lightning                    | **Fire Warrior** (projectile specials are easiest to read and test)     |
| D10 | Walk gesture details                       | Lateral step vs step toward camera           | Test both in M1, keep the more reliable                                 |
