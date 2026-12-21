/**
 * Teach-your-moves UI: setup (stance), the live cue card (move, side, countdown, per-rep
 * result dots) and the results with download / copy buttons. The body-point recording
 * stays in this browser until you download it.
 */
import type { Detection } from '@/recognition/spike/detectors';
import type { TeachRecording, TeachStance } from '@/recognition/teach/recording';
import { teachSummary } from '@/recognition/teach/recording';
import {
  scoreTeach,
  TeachRunner,
  TEACH_SECTIONS,
  WINDOW,
  type Cue,
  type Outcome,
} from '@/recognition/teach/session';
import type { MotionInput } from '@/input/motion';
import { recordFrame, type RecordedFrame } from '@/tracking/recording';

const SIDE_CLASS = { left: 'mf-left', right: 'mf-right', both: '' } as const;
const SIDE_TEXT = { left: 'LEFT', right: 'RIGHT', both: '' } as const;

interface Active {
  readonly runner: TeachRunner;
  readonly stance: TeachStance;
  readonly startMs: number;
  readonly frames: RecordedFrame[];
  readonly detections: Detection[];
  /** Result per cue index, filled once its window has passed. */
  readonly outcomes: Outcome[];
}

export class TeachOverlay {
  private readonly setup: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly results: HTMLDivElement;
  private active: Active | null = null;
  private lastRecording: TeachRecording | null = null;

  constructor(
    root: HTMLElement,
    private readonly motion: MotionInput,
  ) {
    this.setup = document.createElement('div');
    this.setup.className = 'mf-panel mf-hidden';
    this.setup.innerHTML = `
      <h2>Teach your moves</h2>
      <p>About 3 minutes. The game asks for each move about 10 times, on a beat: watch the countdown and move on <b>NOW</b>.
      It records your body points so the detectors can be tuned to <i>your</i> movements.</p>
      <p>Stand 2–3 m back with your whole body in view. The session pauses if you step out of view.</p>
      <label class="mf-row">Stance:
        <select data-k="stance">
          <option value="facing">Facing the camera</option>
          <option value="angled">Angled about 45° (left foot forward)</option>
        </select>
      </label>
      <div class="mf-buttons">
        <button class="mf-primary" data-act="start">Start</button>
        <button data-act="cancel">Cancel</button>
      </div>
      <p class="mf-note">The recording stays on this computer unless you download it and send it.</p>`;
    this.setup.querySelector('[data-act="start"]')?.addEventListener('click', () => this.start());
    this.setup
      .querySelector('[data-act="cancel"]')
      ?.addEventListener('click', () => this.setup.classList.add('mf-hidden'));

    this.card = document.createElement('div');
    this.card.className = 'mf-cue mf-hidden';
    this.card.innerHTML = `
      <div class="mf-cue-head"><b data-p="title"></b><button data-act="abort">Stop</button></div>
      <div class="mf-cue-text" data-p="text"></div>
      <div class="mf-big" data-p="big"></div>
      <div class="mf-bar"><i data-p="bar"></i></div>
      <div class="mf-cue-foot"><span data-p="rep"></span><span data-p="dots"></span></div>
      <div class="mf-total"><i data-p="total"></i></div>`;
    this.card.querySelector('[data-act="abort"]')?.addEventListener('click', () => this.stop());

    this.results = document.createElement('div');
    this.results.className = 'mf-panel mf-results mf-hidden';
    root.append(this.setup, this.card, this.results);
  }

  get running(): boolean {
    return this.active !== null;
  }

  open(): void {
    if (this.active) return;
    this.results.classList.add('mf-hidden');
    this.setup.classList.remove('mf-hidden');
  }

  addDetection(d: Detection): void {
    if (this.active) this.active.detections.push(d);
  }

  private start(): void {
    const stance = (this.setup.querySelector<HTMLSelectElement>('[data-k="stance"]')?.value ??
      'facing') as TeachStance;
    this.setup.classList.add('mf-hidden');
    const startMs = performance.now();
    const active: Active = {
      runner: new TeachRunner(TEACH_SECTIONS),
      stance,
      startMs,
      frames: [],
      detections: [],
      outcomes: [],
    };
    this.active = active;
    this.motion.onSample = (s) => active.frames.push(recordFrame(s, startMs));
    this.card.classList.remove('mf-hidden');
  }

  private stop(): void {
    this.motion.onSample = null;
    this.active = null;
    this.card.classList.add('mf-hidden');
  }

  /** Call every frame. */
  update(now: number): void {
    const a = this.active;
    if (!a) return;
    const latest = this.motion.latest;
    const bodySeen = !!latest?.pose && now - latest.resultTimeMs < 400;
    const view = a.runner.update(now, bodySeen);

    // Score each cue once its window has passed (live feedback dots).
    a.runner.cues.forEach((cue, i) => {
      if (a.outcomes[i] !== undefined || now < cue.t + WINDOW.afterMs) return;
      const section = TEACH_SECTIONS.find((s) => s.id === cue.section);
      if (!section) return;
      const r = scoreTeach([section], [cue], a.detections).results[0];
      a.outcomes[i] = r?.outcome ?? 'missed';
    });

    if (view.phase === 'done') {
      if (a.runner.cues.every((c, i) => a.outcomes[i] !== undefined || now >= c.t + WINDOW.afterMs))
        this.finish(a);
      return;
    }
    const s = view.section;
    if (!s) return;
    const side = view.side ?? 'both';
    const repsInSection = s.sides.length;
    const dots = a.runner.cues
      .map((c, i) => ({ c, o: a.outcomes[i] }))
      .filter(({ c }) => c.section === s.id)
      .map(
        ({ o }) =>
          `<span class="mf-dot ${o ? `mf-${o}` : 'mf-pending'}" title="${o ?? 'checking…'}"></span>`,
      )
      .join('');
    const big = this.part('big');
    big.className = 'mf-big';
    if (view.phase === 'intro') big.textContent = 'Get ready…';
    else if (view.phase === 'paused') {
      big.textContent = 'Paused: step back into view';
      big.classList.add('mf-warn');
    } else if (view.phase === 'idle') big.textContent = 'Stand in your stance…';
    else if (view.phase === 'count') {
      big.textContent = `${SIDE_TEXT[side]} ${moveWord(s.move)}`.trim();
      if (SIDE_CLASS[side]) big.classList.add(SIDE_CLASS[side]);
    } else {
      big.textContent = 'NOW!';
      big.classList.add('mf-now');
      if (SIDE_CLASS[side]) big.classList.add(SIDE_CLASS[side]);
    }
    const counting = view.phase === 'count' || view.phase === 'idle' || view.phase === 'intro';
    this.part('bar').style.width = `${counting ? Math.round((1 - view.progress) * 100) : 0}%`;
    this.part('title').textContent =
      `${view.sectionIndex + 1}/${TEACH_SECTIONS.length} · ${s.title}`;
    this.part('text').textContent = s.instruction;
    this.part('rep').textContent = repsInSection
      ? `rep ${Math.min(view.rep + 1, repsInSection)}/${repsInSection}`
      : '';
    this.part('dots').innerHTML = dots;
    this.part('total').style.width = `${Math.round(view.total * 100)}%`;
  }

  private part(k: string): HTMLElement {
    return this.card.querySelector<HTMLElement>(`[data-p="${k}"]`)!;
  }

  private finish(a: Active): void {
    this.stop();
    const v = this.motion.video;
    const rel = (c: Cue): Cue => ({ ...c, t: Math.round(c.t - a.startMs) });
    const recording: TeachRecording = {
      kind: 'motion-fighter-teach-recording',
      version: 1,
      appVersion: __APP_VERSION__,
      createdAt: new Date().toISOString(),
      stance: a.stance,
      camera: { width: v.videoWidth, height: v.videoHeight },
      thresholds: structuredClone(this.motion.recognizer.thresholds),
      sections: TEACH_SECTIONS,
      cues: a.runner.cues.map(rel),
      detections: a.detections.map((d) => ({
        ...d,
        t: Math.round(d.t - a.startMs),
        onsetT: Math.round(d.onsetT - a.startMs),
      })),
      idleRanges: a.runner.idleRanges.map((r) => ({
        start: Math.round(r.start - a.startMs),
        end: Math.round(r.end - a.startMs),
      })),
      frames: a.frames,
    };
    this.lastRecording = recording;
    const score = scoreTeach(
      recording.sections,
      recording.cues,
      recording.detections,
      recording.idleRanges,
    );
    const summary = teachSummary(score, recording);
    const pc = score.punchConfusion;
    const rows = score.sections
      .map(
        (s) =>
          `<tr><td>${s.title}</td><td>${s.counts.correct}/${s.reps}</td><td>${s.counts['wrong-side']}</td><td>${s.counts['wrong-move']}</td><td>${s.counts.missed}</td></tr>`,
      )
      .join('');
    this.results.innerHTML = `
      <h2>Your moves: results</h2>
      <table><thead><tr><th>Move</th><th>Correct</th><th>Wrong side</th><th>Wrong move</th><th>Missed</th></tr></thead><tbody>${rows}</tbody></table>
      <p>Right punches → right ${pc.right.right}, left ${pc.right.left}, nothing ${pc.right.none}.
      Left punches → left ${pc.left.left}, right ${pc.left.right}, nothing ${pc.left.none}.</p>
      <p>False alarms: ${
        Object.entries(score.falsePositives)
          .map(([k, n]) => `${k} ×${n}`)
          .join(', ') || 'none'
      }.</p>
      <div class="mf-buttons">
        <button class="mf-primary" data-act="download">Download recording</button>
        <button data-act="copy">Copy summary</button>
        <button data-act="again">Record again</button>
        <button data-act="close">Close</button>
      </div>
      <p class="mf-note">To tune the detectors to you: download the recording and attach it in the chat.
      It holds body points only (no video) and stays on your computer until you send it.</p>`;
    const on = (act: string, fn: () => void): void =>
      this.results.querySelector(`[data-act="${act}"]`)?.addEventListener('click', fn);
    on('download', () => this.download());
    on('copy', () => void navigator.clipboard.writeText(summary));
    on('again', () => this.open());
    on('close', () => this.results.classList.add('mf-hidden'));
    this.results.classList.remove('mf-hidden');
  }

  private download(): void {
    const r = this.lastRecording;
    if (!r) return;
    const blob = new Blob([JSON.stringify(r)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `mf-teach-${r.stance}-${r.createdAt.slice(0, 16).replace(/[:T]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}

function moveWord(m: string): string {
  return (
    {
      punch: 'PUNCH',
      'kick-low': 'LOW KICK',
      'kick-high': 'HIGH KICK',
      block: 'BLOCK',
      'walk-forward': 'STEP FORWARD',
      'walk-back': 'STEP BACK',
    }[m] ?? m.toUpperCase()
  );
}
