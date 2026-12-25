# ASL datasets & licences (phase 1)

> Checked 2026-12-25. "To confirm" means we read about the licence second-hand. Read the dataset's own page before downloading it.
> Downloading the Kaggle datasets means **you** accept the competition or dataset terms with your own Kaggle account. I can't do that for you.

## The short answer

- **Fingerspelling (phase 4):** we have good, openly licensed data, already as landmarks.
- **Isolated signs (phase 5):** one large landmark dataset of 250 signs. Everything bigger is **research / non-commercial only**.
- **Fine for now:** this is a personal, free project. **Before anything is sold or offered commercially**, the licences must be checked again.
- **Raw data never goes into this public repo.** It isn't ours to redistribute, and the repo is public.

## The datasets

| Dataset                                                           | What it is                                      | Size                                 | Format                          | Licence                                                                                                       | Use for                                             |
| ----------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| **Google ISLR** (Kaggle `asl-signs`, 2023)                        | Isolated signs, 250 words                       | ~94k clips                           | **MediaPipe landmarks**         | CC BY 4.0, per a second-hand source; the rules reportedly **forbid redistributing the raw data** (to confirm) | ⭐ **Main v1 sign data**                            |
| **PopSign ASL v1.0** (Georgia Tech)                               | The **videos** behind the dataset above         | same 250 words                       | Video                           | CC BY 4.0 (the Kaggle test-set copy is listed as CC BY-SA 4.0)                                                | Re-extract landmarks with **our** tracker if needed |
| **Google ASL Fingerspelling** (Kaggle `asl-fingerspelling`, 2023) | Fingerspelled phrases, addresses, phone numbers | ~67k sequences                       | **MediaPipe landmarks**         | CC BY (per the competition page)                                                                              | ⭐ **Main fingerspelling data**                     |
| **FSboard** (Google, 2024)                                        | Fingerspelling on phones                        | 3M+ characters                       | Video; the paper used landmarks | CC BY 4.0                                                                                                     | More fingerspelling signers and variety             |
| **ASL Citizen** (Microsoft, 2023)                                 | Isolated signs, community-recorded              | 2,731 signs, ~83k videos, 52 signers | Video                           | Microsoft Research licence: research use; contact them for commercial use                                     | Growing past 250 words (phase 9), research use only |
| **WLASL**                                                         | Isolated signs from web videos                  | 2,000 words                          | Video (links)                   | C-UDA: academic/computational use only (to confirm on the original repo)                                      | Research only; lower priority                       |
| **Sem-Lex**                                                       | Isolated signs                                  | 84k+ videos                          | Video                           | Not confirmed                                                                                                 | Check later                                         |
| **How2Sign**                                                      | **Continuous** signing with English sentences   | ~80 h                                | Video, multi-view               | CC BY-NC 4.0, no redistribution                                                                               | Phase 6–7 research (continuous + grammar)           |

## Things to watch

1. **The 250 ISLR words are an early-childhood vocabulary.** PopSign is a game for families learning ASL with young children. Many are everyday words, but not all suit adult conversation. We compare them with the v1 conversation list (D17) and record our own data for the missing words.
2. **Tracker mismatch.** The Kaggle landmarks came from **MediaPipe Holistic** (an older API). The app uses the newer Pose, Hand and Face landmarkers. They are close (21 points per hand, 33 body points, about 468 face points), but not identical.
   - We'll test whether a model trained on Kaggle landmarks still works on our live landmarks.
   - If it doesn't, we re-extract landmarks from the PopSign videos with our own tracker.
3. **Signer-independent test.** The test signers must not appear in training. That means splitting the data by participant ID, not at random.
4. **Signer count per word.** ISLR has far fewer signers than clips. More signers (ASL Citizen, our own recordings) matter more than more clips from the same people.

## Phase 1 checklist status

- [x] List the public datasets with size, format and licence (this file)
- [ ] Confirm the Kaggle `asl-signs` and `asl-fingerspelling` terms on their own pages (you, when signing in to Kaggle)
- [ ] Get the 250-word ISLR list and compare it with the v1 conversation list (D17)
- [ ] Count signers per word and fix the signer-based test split
- [ ] Plan our own recordings for v1 words that are missing or thin
- [ ] Consent text for volunteers

## Sources

- Kaggle: [asl-signs](https://www.kaggle.com/competitions/asl-signs), [asl-fingerspelling](https://www.kaggle.com/competitions/asl-fingerspelling)
- [PopSign v1.0](https://signdata.cc.gatech.edu/view/datasets/popsign_v1_0/) · [FSboard paper](https://arxiv.org/html/2407.15806v1)
- [ASL Citizen licence](https://www.microsoft.com/en-us/research/project/asl-citizen/dataset-license/) · [ASL Citizen datasheet](https://www.microsoft.com/en-us/research/project/asl-citizen/datasheet/)
- [WLASL card (Hugging Face mirror)](https://huggingface.co/datasets/Voxel51/WLASL) · [How2Sign](https://how2sign.github.io)
- [Overview of ASL datasets (Hackster)](https://hackster.io/AlbertaBeef/insightful-datasets-for-asl-recognition-f786b9)
