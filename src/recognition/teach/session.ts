/**
 * Teach-your-moves session (D12): the game asks for each move several times on a beat,
 * we record your body points and what the detectors saw, and score it. The recording is
 * the ground truth for tuning detectors on *your* movements, and becomes a regression test.
 * Pure logic: no DOM, no camera.
 */
import type { Detection, DetectionType } from '@/recognition/spike/detectors';
import type { Side } from '@/recognition/spike/features';

export type TeachMove =
  'idle' | 'punch' | 'kick-low' | 'kick-high' | 'block' | 'walk-forward' | 'walk-back';

export interface TeachSection {
  readonly id: string;
  readonly title: string;
  readonly instruction: string;
  readonly move: TeachMove;
  /** Side per rep, in order (length = number of reps). Idle: empty. */
  readonly sides: readonly (Side | 'both')[];
  /** Time between "NOW" cues, ms. */
  readonly intervalMs: number;
  /** Idle sections only: how long to stand, ms. */
  readonly durationMs?: number;
}

const rep = <T>(n: number, v: T): T[] => Array.from({ length: n }, () => v);
/** Fixed "random-looking" left/right order, so every session is comparable. */
const MIXED: Side[] = [
  'right',
  'left',
  'left',
  'right',
  'left',
  'right',
  'right',
  'left',
  'right',
  'left',
  'left',
  'right',
];

export const TEACH_SECTIONS: readonly TeachSection[] = [
  {
    id: 'idle',
    title: 'Stand in your fight stance',
    instruction: 'Fists up, move naturally (shift your weight, bounce a little). No attacks.',
    move: 'idle',
    sides: [],
    intervalMs: 0,
    durationMs: 12000,
  },
  {
    id: 'punch-right',
    title: 'RIGHT hand punches',
    instruction: 'On every NOW, one straight punch with your RIGHT hand, then back to guard.',
    move: 'punch',
    sides: rep(10, 'right'),
    intervalMs: 2000,
  },
  {
    id: 'punch-left',
    title: 'LEFT hand punches',
    instruction: 'On every NOW, one straight punch with your LEFT hand, then back to guard.',
    move: 'punch',
    sides: rep(10, 'left'),
    intervalMs: 2000,
  },
  {
    id: 'punch-mixed',
    title: 'Mixed punches: follow the cue',
    instruction: 'Each cue says LEFT or RIGHT. Punch with that hand.',
    move: 'punch',
    sides: MIXED,
    intervalMs: 2200,
  },
  {
    id: 'kick-low-left',
    title: 'LEFT leg low kicks',
    instruction: 'Knee-height kick with your LEFT leg, then put the foot back down.',
    move: 'kick-low',
    sides: rep(5, 'left'),
    intervalMs: 2600,
  },
  {
    id: 'kick-low-right',
    title: 'RIGHT leg low kicks',
    instruction: 'Knee-height kick with your RIGHT leg, then put the foot back down.',
    move: 'kick-low',
    sides: rep(5, 'right'),
    intervalMs: 2600,
  },
  {
    id: 'kick-high-right',
    title: 'RIGHT leg high kicks',
    instruction: 'Lift your RIGHT foot above hip height (as high as is comfortable).',
    move: 'kick-high',
    sides: rep(4, 'right'),
    intervalMs: 3000,
  },
  {
    id: 'block',
    title: 'Block',
    instruction: 'Fists together in front of your face for about a second, then back to stance.',
    move: 'block',
    sides: rep(5, 'both'),
    intervalMs: 2600,
  },
  {
    id: 'walk-forward',
    title: 'Step forward',
    instruction:
      'One step toward the dummy (to your right in the mirror), hold, step back to your spot.',
    move: 'walk-forward',
    sides: rep(4, 'both'),
    intervalMs: 3200,
  },
  {
    id: 'walk-back',
    title: 'Step back',
    instruction:
      'One step away from the dummy (to your left in the mirror), hold, step back to your spot.',
    move: 'walk-back',
    sides: rep(4, 'both'),
    intervalMs: 3200,
  },
];

export const INTRO_MS = 3000;
/** How long the "NOW" shows. */
export const GO_MS = 700;

export interface Cue {
  readonly section: string;
  readonly move: TeachMove;
  readonly side: Side | 'both';
  readonly rep: number;
  /** Recording clock, ms. */
  readonly t: number;
}

type Segment =
  | { kind: 'intro'; section: number; dur: number }
  | { kind: 'count'; section: number; rep: number; dur: number }
  | { kind: 'go'; section: number; rep: number; dur: number }
  | { kind: 'idle'; section: number; dur: number };

export interface TeachView {
  readonly phase: 'intro' | 'count' | 'go' | 'idle' | 'paused' | 'done';
  readonly section: TeachSection | null;
  readonly sectionIndex: number;
  readonly rep: number;
  /** 0..1 through the current segment (countdown ring, idle bar). */
  readonly progress: number;
  /** 0..1 through the whole session. */
  readonly total: number;
  /** Side asked for in the current rep. */
  readonly side: Side | 'both' | null;
}

/** Steps through the session. The clock pauses while your body isn't in view. */
export class TeachRunner {
  readonly cues: Cue[] = [];
  /** Idle-section time ranges (recording clock), for false-positive rates. */
  readonly idleRanges: { start: number; end: number }[] = [];
  private readonly segments: Segment[] = [];
  private readonly totalMs: number;
  private elapsed = 0;
  private last: number | null = null;
  private segIndex = -1;

  constructor(readonly sections: readonly TeachSection[] = TEACH_SECTIONS) {
    sections.forEach((s, i) => {
      this.segments.push({ kind: 'intro', section: i, dur: INTRO_MS });
      if (s.move === 'idle') {
        this.segments.push({ kind: 'idle', section: i, dur: s.durationMs ?? 10000 });
      } else {
        s.sides.forEach((_side, r) => {
          this.segments.push({ kind: 'count', section: i, rep: r, dur: s.intervalMs - GO_MS });
          this.segments.push({ kind: 'go', section: i, rep: r, dur: GO_MS });
        });
      }
    });
    this.totalMs = this.segments.reduce((a, s) => a + s.dur, 0);
  }

  get durationMs(): number {
    return this.totalMs;
  }

  update(now: number, bodySeen: boolean): TeachView {
    const dt = this.last === null ? 0 : now - this.last;
    this.last = now;
    const cur = this.segmentAt(this.elapsed);
    const paused = !bodySeen && cur !== null && cur.seg.kind !== 'intro';
    if (!paused) this.elapsed += dt;

    const at = this.segmentAt(this.elapsed);
    if (!at) {
      this.closeIdle(now);
      return {
        phase: 'done',
        section: null,
        sectionIndex: this.sections.length,
        rep: 0,
        progress: 1,
        total: 1,
        side: null,
      };
    }
    const { seg, index, start } = at;
    if (index !== this.segIndex) {
      if (this.segIndex >= 0 && this.segments[this.segIndex]?.kind === 'idle') this.closeIdle(now);
      this.segIndex = index;
      const section = this.sections[seg.section]!;
      if (seg.kind === 'go') {
        this.cues.push({
          section: section.id,
          move: section.move,
          side: section.sides[seg.rep] ?? 'both',
          rep: seg.rep,
          t: now,
        });
      } else if (seg.kind === 'idle') {
        this.idleRanges.push({ start: now, end: now });
      }
    }
    const section = this.sections[seg.section]!;
    const rep = seg.kind === 'count' || seg.kind === 'go' ? seg.rep : 0;
    return {
      phase: paused ? 'paused' : seg.kind,
      section,
      sectionIndex: seg.section,
      rep,
      progress: Math.min(1, (this.elapsed - start) / seg.dur),
      total: this.elapsed / this.totalMs,
      side: seg.kind === 'count' || seg.kind === 'go' ? (section.sides[rep] ?? null) : null,
    };
  }

  private closeIdle(now: number): void {
    const r = this.idleRanges[this.idleRanges.length - 1];
    if (r && r.end === r.start) r.end = now;
  }

  private segmentAt(t: number): { seg: Segment; index: number; start: number } | null {
    let start = 0;
    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i]!;
      if (t < start + seg.dur) return { seg, index: i, start };
      start += seg.dur;
    }
    return null;
  }
}

// ---------------------------------------------------------------- scoring

/** A cue's move counts if detected from slightly before NOW until this long after. */
export const WINDOW = { beforeMs: 300, afterMs: 1400 } as const;

const EXPECTED: Record<Exclude<TeachMove, 'idle'>, DetectionType> = {
  punch: 'punch-3d',
  'kick-low': 'kick-low',
  'kick-high': 'kick-high',
  block: 'block-start',
  'walk-forward': 'walk-forward-start',
  'walk-back': 'walk-back-start',
};

/** Detections that count as "the game did something". Ends/stops and the 2D baseline don't. */
const ACTION_TYPES = new Set<DetectionType>([
  'punch-3d',
  'kick-low',
  'kick-high',
  'block-start',
  'walk-forward-start',
  'walk-back-start',
]);

export type Outcome = 'correct' | 'wrong-side' | 'wrong-move' | 'missed';

export interface CueResult {
  readonly cue: Cue;
  readonly outcome: Outcome;
  /** What fired instead (wrong side / wrong move). */
  readonly got?: string;
  /** Move start → detected, ms (correct only). */
  readonly onsetToDetectMs?: number;
}

export interface SectionScore {
  readonly id: string;
  readonly title: string;
  readonly counts: Record<Outcome, number>;
  readonly reps: number;
}

export interface TeachScore {
  readonly results: readonly CueResult[];
  readonly sections: readonly SectionScore[];
  /** Detections outside every cue window, by type. */
  readonly falsePositives: Record<string, number>;
  /** False positives during the idle section, per minute. */
  readonly idleFalsePerMin: number;
  /** Punch confusion: asked side → detected side counts. */
  readonly punchConfusion: Record<Side, Record<Side | 'none', number>>;
}

export const label = (d: Pick<Detection, 'type' | 'side'>): string =>
  d.side === 'both' ? d.type : `${d.side} ${d.type}`;

export function scoreTeach(
  sections: readonly TeachSection[],
  cues: readonly Cue[],
  detections: readonly Detection[],
  idleRanges: readonly { start: number; end: number }[] = [],
): TeachScore {
  const actions = detections.filter((d) => ACTION_TYPES.has(d.type));
  const used = new Set<Detection>();
  const results: CueResult[] = [];
  const inWindow = (d: Detection, c: Cue): boolean =>
    d.t >= c.t - WINDOW.beforeMs && d.t <= c.t + WINDOW.afterMs;

  for (const cue of cues) {
    if (cue.move === 'idle') continue;
    const expected = EXPECTED[cue.move];
    const near = actions.filter((d) => inWindow(d, cue) && !used.has(d));
    const sameType = near.filter((d) => d.type === expected);
    const hit = sameType.find((d) => cue.side === 'both' || d.side === cue.side);
    if (hit) {
      used.add(hit);
      results.push({ cue, outcome: 'correct', onsetToDetectMs: hit.t - hit.onsetT });
      // Anything else in the same window stays unused, so it counts as a false alarm below.
      continue;
    }
    const wrongSide = sameType[0];
    if (wrongSide) {
      used.add(wrongSide);
      results.push({ cue, outcome: 'wrong-side', got: label(wrongSide) });
      continue;
    }
    const other = near[0];
    if (other) {
      used.add(other);
      results.push({ cue, outcome: 'wrong-move', got: label(other) });
      continue;
    }
    results.push({ cue, outcome: 'missed' });
  }

  const falsePositives: Record<string, number> = {};
  let idleFalse = 0;
  for (const d of actions) {
    if (used.has(d)) continue;
    const k = label(d);
    falsePositives[k] = (falsePositives[k] ?? 0) + 1;
    if (idleRanges.some((r) => d.t >= r.start && d.t <= r.end)) idleFalse++;
  }
  const idleMin = idleRanges.reduce((a, r) => a + (r.end - r.start), 0) / 60000;

  const zero = (): Record<Outcome, number> => ({
    correct: 0,
    'wrong-side': 0,
    'wrong-move': 0,
    missed: 0,
  });
  const sectionScores: SectionScore[] = sections
    .filter((s) => s.move !== 'idle')
    .map((s) => {
      const counts = zero();
      const mine = results.filter((r) => r.cue.section === s.id);
      for (const r of mine) counts[r.outcome]++;
      return { id: s.id, title: s.title, counts, reps: mine.length };
    });

  const punchConfusion: TeachScore['punchConfusion'] = {
    left: { left: 0, right: 0, none: 0 },
    right: { left: 0, right: 0, none: 0 },
  };
  for (const r of results) {
    if (r.cue.move !== 'punch' || r.cue.side === 'both') continue;
    const row = punchConfusion[r.cue.side];
    if (r.outcome === 'correct') row[r.cue.side]++;
    else if (r.outcome === 'wrong-side') row[r.cue.side === 'left' ? 'right' : 'left']++;
    else row.none++;
  }

  return {
    results,
    sections: sectionScores,
    falsePositives,
    idleFalsePerMin: idleMin > 0 ? idleFalse / idleMin : 0,
    punchConfusion,
  };
}
