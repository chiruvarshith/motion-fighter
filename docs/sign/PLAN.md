# Sign Translator: Plan & Checklist

> **Status:** phase 2: the **Sign Lab** (`sign.html`) is built and waiting for your run on camera · phase 1 data survey in [`DATASETS.md`](DATASETS.md) · ASL chosen · Motion Fighter paused · Last updated 2026-12-25
>
> This is the detailed plan for **S1** in [`../PLAN.md`](../PLAN.md). Work top to bottom: each phase has a **gate**, and we don't start the next phase until the gate is passed.

## 0. The goal, stated so we can measure it

**The goal:** a signer signs to the camera, and a hearing person reads (later hears) the English **at the pace of a normal conversation**.

"Extremely accurate" and "real time" are only useful if we can measure them, so here's what each one means for this project:

| Goal     | What we measure                                                                         | Target for v1                                                            |
| -------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Accuracy | **Sign accuracy** on signers the model has **never seen** (signer-independent test set) | ≥ 97 % top-1 on the v1 vocabulary; the right answer in the top 3 ≥ 99 %  |
| Accuracy | **Fingerspelling character error rate**                                                 | ≤ 3 %                                                                    |
| Accuracy | **Wrong words shown as certain** (confidently wrong)                                    | ≤ 1 in 200 signs; below the confidence bar we show "?" plus alternatives |
| Speed    | **End of a sign → its word on screen**                                                  | ≤ 300 ms (median), ≤ 500 ms (95th percentile)                            |
| Speed    | **End of a sentence (signer pauses) → clean English sentence**                          | ≤ 1 s                                                                    |
| Speed    | Tracking frame rate on the M1 laptop                                                    | ≥ 30 fps with hands + face + pose                                        |

### Honest limits (so the targets stay realistic)

1. **Zero errors is not possible.** No system manages it, and human interpreters don't either. What we _can_ do:
   - Start with a **small vocabulary** where very high accuracy is realistic, then grow it.
   - **Never show a guess as a fact:** low-confidence words appear as "?" with alternatives.
   - Let the signer **correct** a word with one gesture or tap.
2. **A word can't appear before the sign is finished.** A sign takes about 0.4–1 s to make. Nobody, human or machine, knows the word until most of it has been shown.
   - "As soon as possible" therefore means words appear **while the person keeps signing**, a fraction of a second behind, like live TV captions.
   - Words may be **revised** as more context arrives, and the sentence is tidied once the signer pauses.
3. **Sign language is not English word by word.** It has its own grammar and word order. The face carries meaning too (questions, negation, intensity), as does where in space a sign is made. A gloss like "STORE ME GO" has to become "I'm going to the store." That needs a grammar step (phase 7).
4. **Full continuous sign → English is still an open research problem.** Research systems on continuous signing are far from the accuracy above. That's why the plan grows in stages, and why the v1 targets apply to a **fixed vocabulary** first.

---

## 1. The pipeline (what runs every frame)

```mermaid
flowchart LR
  CAM[Camera 30 fps<br/>video stays on device] --> TRK
  subgraph TRK[Tracking, in parallel workers]
    H[Hands ×2<br/>21 points each]
    F[Face<br/>mouth, brows, gaze]
    P[Upper body<br/>shoulders, elbows]
  end
  TRK --> NORM[Normalise<br/>body-relative, scale,<br/>left-handed mirroring]
  NORM --> SEG[Sign segmenter<br/>when does a sign<br/>start and end?]
  SEG --> REC[Sign recogniser<br/>landmarks → gloss<br/>+ confidence]
  REC --> FS[Fingerspelling<br/>recogniser]
  REC --> LM[Gloss → English<br/>grammar step]
  FS --> LM
  LM --> UI[Live captions<br/>confidence, alternatives,<br/>correction, speech]
```

Latency budget (end of a sign → word on screen, target ≤ 300 ms):

| Stage                                   | Budget      |
| --------------------------------------- | ----------- |
| Camera frame + hands/face/pose tracking | ~50–70 ms   |
| Normalise + recogniser model            | ~10–20 ms   |
| Waiting to be sure the sign has ended   | ~150–200 ms |
| Draw on screen                          | ~16 ms      |

The biggest item is **deciding the sign has ended**. A model that can commit early, before the hands fully stop, is what buys real speed (phase 6).

---

## 2. Checklist, in order

Legend: 🔶 needs **your** decision · 🧑‍🤝‍🧑 needs a **signer** · 🚦 gate (must pass before the next phase)

### Phase 0: Decisions (before any code)

- [x] **D14: which sign language → ASL** (decided 2026-12-25: the most public data, so the fastest route to high accuracy). This decides the datasets, the alphabet (ASL fingerspelling is one-handed, ISL and BSL two-handed) and who can test.
  - **ASL:** the most public data, including large landmark-based datasets. Fastest path to high accuracy.
  - **ISL:** smaller datasets (e.g. INCLUDE, iSign), but more useful if the users are in India.
  - **BSL:** some datasets, mostly from TV broadcasts.
- [ ] 🔶 **Who talks to whom, where:** e.g. a Deaf person signing to a hearing person at a laptop, face to face. This decides the camera angle, distance, and whether we need speech output.
- [ ] 🔶 **Direction:** sign → English only for now. English → sign (an avatar that signs) is a separate, later project.
- [ ] 🔶 **v1 vocabulary:** the alphabet and numbers, plus a fixed list of about 100–250 common conversation signs (greetings, questions, yes/no, family, time, places, needs).
- [ ] 🧑‍🤝‍🧑 **Find at least one fluent (ideally Deaf) signer** willing to advise and test. Without one we can't tell whether "accurate" is true: neither of us can judge sign accuracy by eye.
- [ ] Agree on the **targets** in §0 (or change them).
- 🚦 **Gate 0:** language, scenario, v1 word list and an advisor are all settled.

### Phase 1: Data & licences (checked before building on them)

- [x] List the public datasets for the chosen language ([`DATASETS.md`](DATASETS.md)). For each: size, number of signers, video or landmarks, and **licence** (research-only or allowed in a public app?)
- [ ] Check that every v1 word has enough examples **from many different signers**. Aim for ≥ 20 signers per word; otherwise plan our own recordings.
- [ ] Plan **our own recordings**: the signer advisor plus volunteers, varied lighting, skin tones, left- and right-handed. They are stored as **landmarks only**, never video, and **kept out of the public repo**.
- [ ] Write the **consent text** for anyone who records signs for us.
- [ ] Fix the **test split now**: test signers never appear in training. That's the only honest way to measure §0.
- 🚦 **Gate 1:** enough licensed data, or a recording plan, for every v1 word.

### Phase 2: Tracking spike (like M1 for the game: GO / NO-GO)

- [x] Hands + face + upper body in the browser, each in **its own worker** (or all in one, to compare): the **Sign Lab** at `sign.html`, linked from the home screen.
- [x] Live numbers: camera and tracking fps, delay from camera to results (median and 95 %), time per tracker, and whether each raised hand is tracked.
- [x] Guided hard cases, about 80 s in all:
  - hands held still (also measures shake);
  - fast fingerspelling;
  - one hand passing in front of the other;
  - touching the face and chest;
  - natural signing.
- [x] Report: Download (numbers only, no video or body points) and Copy summary, with the gate checks.
- [x] Hands are paired with the body tracker's wrists **by position**, not by MediaPipe's left/right label. That label assumes a mirrored selfie image, so the report also measures how often it's swapped.
- [x] **Run 1 on camera (2026-12-25, M1, FaceTime camera 640×480 @ 30 fps):** gate 2 not passed.
  - **Speed 13.7 fps** (23.5 with hands still). Delay was fine (50 ms median), but every frame took longer than the camera's 33 ms between frames. Handling one frame at a time meant every other camera frame was skipped. The hand tracker slowed from 24 ms to 40 ms when hands moved (it searches for hands again after losing them).
  - **Raised hands tracked 85 %** (hands still 51 %, fingerspelling 91 %, crossing 87 %, touching face 91 %, natural 88 %). The longest loss was 1.5 s.
  - **Left/right label: right 99 % of the time.** The earlier guess that MediaPipe's label is reversed for a normal camera image was wrong. The game's left/right mix-up must come from something else.
- [x] Fixes for run 2:
  - frames overlap (2 at once), so fast trackers don't wait for the slowest;
  - a choice of processor per tracker (GPU or CPU);
  - an option to run the face tracker every other frame;
  - higher hand sensitivity (confidence 0.3 instead of 0.5);
  - hand misses split into "no hand found" and "found but not paired";
  - an optional local save of body + hand points for replay.
- [x] **Speed test** in the Lab: tries 6 setups for 8 s each and stars the fastest one that keeps delay and hand tracking.
- [ ] **Run 2:** speed test, then the 5 tests with the starred setup (with points saved, for replay)
- [ ] Motion blur in dim light: run the tests again in a dimmer room.
- [ ] Decide the **camera framing**: seated, upper body, hands always in view.
- [ ] Reuse the lab's recording + replay tools, so every later model can be tested offline on the same recordings.
- 🚦 **Gate 2:** ≥ 28 fps with a 30 fps camera (95 % of camera speed), delay ≤ 70 ms median, and hands stay tracked through ≥ 95 % of frames while signing. If not, we try options (lite models, lower resolution, a native app) before going further.

### Phase 3: Training setup

- [ ] Python environment for training. A small model on landmarks trains fine on the M1, with no GPU server needed.
- [ ] Turn the datasets into **landmark files** with the same tracker the app uses. Training data and live data must look the same.
- [ ] Normalisation:
  - relative to the shoulders and face;
  - scaled to body size;
  - **mirror left-handed signers**, so the dominant hand is always treated the same.
- [ ] **Augmentation:** small rotations, speed changes, dropped frames, tracking jitter.
- [ ] Export path: model → ONNX → runs **in the browser** (WebGPU, with a WASM fallback), on device.
- [ ] **Evaluation harness:** one command that prints accuracy, the confusion list and latency on the held-out signers (like `pnpm replay` for the game).
- 🚦 **Gate 3:** a toy model goes the whole way, dataset → training → browser → scored by the harness.

### Phase 4: Stage A, fingerspelling & numbers

- [ ] Letter recogniser. Most letters are static hand shapes; the moving ones (for example J and Z in ASL) need motion.
- [ ] Spell-out logic: double letters, pauses between words, a suggestion list of names and words.
- [ ] Live UI: letters appear as they're signed; a pause ends the word.
- [ ] 🧑‍🤝‍🧑 Test with the signer. Target **≤ 3 % character errors** at their natural speed.
- 🚦 **Gate A:** the target is met on held-out signers, and the advisor confirms it's usable.

### Phase 5: Stage B, isolated signs (the v1 vocabulary)

- [ ] Sign recogniser for the v1 list: hands + face + upper body over time → word + confidence.
- [ ] Use **non-manual signals** (face) from the start, since some signs and all questions depend on them.
- [ ] Confusion review: list the pairs that get mixed up, and fix them with more data or features.
- [ ] Confidence calibration, so "95 % sure" really is right about 95 % of the time. This powers the "?" display.
- [ ] Rejection: random movement, scratching or resting hands must give **no word**.
- 🚦 **Gate B:** ≥ 97 % top-1 on held-out signers, and no words appear during non-signing movement.

### Phase 6: Stage C, continuous signing (the "real time" part)

- [ ] **Sign segmenter:** finds where each sign starts and ends in a continuous flow, including transitions between signs.
- [ ] **Streaming recogniser** that commits a word early, as soon as it's confident, rather than waiting for the hands to stop.
- [ ] Word revision: a shown word can change if the next signs make it clearer, with a gentle visual change rather than a jump.
- [ ] Measure **end of sign → word on screen**. Target ≤ 300 ms median.
- [ ] 🧑‍🤝‍🧑 Signer tests at natural conversation speed (not slowed down).
- 🚦 **Gate C:** the accuracy targets hold in continuous signing, and the latency targets are met.

### Phase 7: Grammar step (gloss → natural English)

- [ ] Turn the sign stream ("STORE ME GO") into English ("I'm going to the store"), using facial grammar for questions and negation.
- [ ] 🔶 Choose **on-device** (a small language model in the browser: private, but less fluent) or an **online model** (more fluent, but the recognised _words_ leave the device, never video; opt-in only).
- [ ] Show the raw signs and the English side by side, so the signer can see what was understood.
- [ ] Must not **invent** meaning: if the signs are unclear, the sentence says so rather than guessing.
- 🚦 **Gate D:** the advisor rates the English as faithful in ≥ 95 % of test sentences.

### Phase 8: The conversation screen

- [ ] A new "Sign Translator" entry on the app's home screen (it's already listed as "coming later").
- [ ] Large live captions; uncertain words marked; tap or gesture to correct.
- [ ] Optional **spoken English** (text-to-speech) for the hearing person.
- [ ] Setup check: lighting, framing, "your hands are out of view".
- [ ] A clear **privacy message:** video never leaves the device.
- [ ] Accessibility of the screen itself: contrast, font size, works without sound.
- 🚦 **Gate E:** a real conversation between a signer and a non-signer, judged useful by both.

### Phase 9: Grow & harden

- [ ] Expand the vocabulary in steps (250 → 500 → 1000+), checking the targets again each time.
- [ ] A "teach a new sign" mode for personal or regional signs (reuse the game's teach-session recording).
- [ ] A regression suite of recordings that every change must pass.
- [ ] Later: English → sign avatar, more sign languages.

---

## 3. What we reuse from Motion Fighter

- The tracker setup (self-hosted MediaPipe, worker mode, GPU with a CPU fallback).
- Smoothing (One-Euro filter).
- The recording format and offline replay (`pnpm replay`).
- Teach-session recording and scoring.
- Privacy rules, CI, tests and GitHub Pages deploy.

## 4. Decisions log

| #   | Decision                         | Status                         |
| --- | -------------------------------- | ------------------------------ |
| D14 | Which sign language              | ✅ **ASL**, decided 2026-12-25 |
| D15 | One app with several experiences | ✅ decided 2026-12-22          |
| D16 | Who talks to whom, camera setup  | 🔶 open                        |
| D17 | v1 vocabulary list               | 🔶 open (after D14)            |
| D18 | Grammar step on device or online | 🔶 open (phase 7, no rush)     |
