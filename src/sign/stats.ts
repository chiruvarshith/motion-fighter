/**
 * Phase 2 measurements for the Sign Translator: speed, and whether the hand tracker keeps
 * both hands while signing. Pure functions, unit-tested.
 */
import { POSE } from '@/tracking/landmarks';
import type { HandData, Point, PoseData } from '@/tracking/types';
import { percentile } from '@/util/stats';
import type { SignTask } from './taskCore';

export type Side = 'left' | 'right';
export const SIDES: readonly Side[] = ['left', 'right'];

export interface HandMatch {
  /** The body tracker shows this hand raised into signing space, in view. */
  readonly expected: boolean;
  /** The hand tracker found a hand at this wrist. */
  readonly hand: HandData | null;
}

const WRIST = { left: POSE.leftWrist, right: POSE.rightWrist } as const;
const ELBOW = { left: POSE.leftElbow, right: POSE.rightElbow } as const;
const MIN_VIS = 0.5;
const EDGE = 0.02;

const inFrame = (p: Point): boolean => p.x > EDGE && p.x < 1 - EDGE && p.y > EDGE && p.y < 1 - EDGE;

/**
 * Pairs the hand tracker's hands with the body tracker's wrists by position (the person's
 * own left/right). Positions are aspect-corrected (x scaled by width/height).
 */
export function matchHands(
  pose: PoseData | null,
  hands: readonly HandData[],
  aspect: number,
): Record<Side, HandMatch> {
  const none = { expected: false, hand: null };
  if (!pose) return { left: none, right: none };
  const img = pose.image;
  const ls = img[POSE.leftShoulder];
  const rs = img[POSE.rightShoulder];
  if (!ls || !rs) return { left: none, right: none };
  const shoulderW = Math.max(0.05, Math.hypot((ls.x - rs.x) * aspect, ls.y - rs.y));
  const shoulderY = (ls.y + rs.y) / 2;
  const dist = (a: Point, b: Point): number => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

  const expected = (side: Side): boolean => {
    const w = img[WRIST[side]];
    const e = img[ELBOW[side]];
    if (!w || w.v < MIN_VIS || !inFrame(w)) return false;
    // Raised: wrist above the elbow, or no lower than one shoulder width below the shoulders.
    return (e !== undefined && w.y < e.y) || w.y < shoulderY + shoulderW;
  };

  // Greedy nearest pairing, each hand and each wrist used once.
  const maxDist = 0.7 * shoulderW;
  const pairs: { hand: HandData; side: Side; d: number }[] = [];
  for (const hand of hands) {
    const hw = hand.image[0];
    if (!hw) continue;
    for (const side of SIDES) {
      const w = img[WRIST[side]];
      if (!w) continue;
      const d = dist(hw, w);
      if (d <= maxDist) pairs.push({ hand, side, d });
    }
  }
  pairs.sort((a, b) => a.d - b.d);
  const found: Partial<Record<Side, HandData>> = {};
  const used = new Set<HandData>();
  for (const p of pairs) {
    if (found[p.side] || used.has(p.hand)) continue;
    found[p.side] = p.hand;
    used.add(p.hand);
  }
  return {
    left: { expected: expected('left'), hand: found.left ?? null },
    right: { expected: expected('right'), hand: found.right ?? null },
  };
}

/** Mean fingertip/knuckle movement between two frames, in palm lengths (wrist → middle knuckle). */
export function handJitter(prev: HandData, cur: HandData, aspect: number): number | null {
  const w = cur.image[0];
  const m = cur.image[9];
  if (!w || !m) return null;
  const palm = Math.hypot((w.x - m.x) * aspect, w.y - m.y);
  if (palm < 1e-4) return null;
  let sum = 0;
  let n = 0;
  cur.image.forEach((p, i) => {
    const q = prev.image[i];
    if (!q) return;
    sum += Math.hypot((p.x - q.x) * aspect, p.y - q.y);
    n += 1;
  });
  return n > 0 ? sum / n / palm : null;
}

export interface SampleLike {
  readonly captureTimeMs: number;
  readonly resultTimeMs: number;
  readonly pose: PoseData | null;
  readonly hands: readonly HandData[];
  readonly ms: Partial<Record<SignTask, number>>;
}

export interface Pct {
  readonly p50: number;
  readonly p95: number;
}

export interface SegmentSummary {
  readonly frames: number;
  readonly durationMs: number;
  /** Tracked frames per second (all tasks done). */
  readonly fps: number;
  /** Camera capture → every result back on the main thread. */
  readonly latencyMs: Pct;
  readonly taskMs: Partial<Record<SignTask, Pct>>;
  readonly hands: {
    /** Frames × hands where the body tracker showed a raised hand. */
    readonly expected: number;
    readonly found: number;
    /** found / expected; NaN when no hand was expected. */
    readonly coverage: number;
    /** Longest run of a raised hand going untracked. */
    readonly longestGapMs: number;
    /** How often MediaPipe's hand label equals the person's side, as given and swapped. */
    readonly labelAsGiven: number;
    readonly labelSwapped: number;
    /**
     * Why raised hands were missed. detector: the hand tracker found no spare hand at all.
     * pairing: it found a hand, but too far from the body tracker's wrist to pair.
     */
    readonly missDetector: number;
    readonly missPairing: number;
    /** Frames with both hands raised, by how many hands the hand tracker reported (0, 1, 2+). */
    readonly bothRaisedSeen: readonly [number, number, number];
  };
  /** Median hand movement per frame (palm lengths) when asked to hold still; null otherwise. */
  readonly jitter: number | null;
}

const pct = (values: readonly number[]): Pct => ({
  p50: percentile(values, 50),
  p95: percentile(values, 95),
});

/** Collects one guided test (or the whole session) and summarises it. */
export class SegmentStats {
  private firstT = Number.NaN;
  private lastT = Number.NaN;
  private frames = 0;
  private readonly latency: number[] = [];
  private readonly taskMs: Partial<Record<SignTask, number[]>> = {};
  private expected = 0;
  private found = 0;
  private labelled = 0;
  private labelAsGiven = 0;
  private missDetector = 0;
  private missPairing = 0;
  private readonly bothRaisedSeen: [number, number, number] = [0, 0, 0];
  private readonly missStart: Record<Side, number | null> = { left: null, right: null };
  private longestGap = 0;
  private readonly prevHand: Record<Side, { t: number; hand: HandData } | null> = {
    left: null,
    right: null,
  };
  private readonly jitter: number[] = [];

  constructor(
    private readonly aspect: number,
    private readonly measureJitter = false,
  ) {}

  get count(): number {
    return this.frames;
  }

  add(s: SampleLike): Record<Side, HandMatch> {
    const t = s.resultTimeMs;
    if (this.frames === 0) this.firstT = t;
    this.lastT = t;
    this.frames += 1;
    this.latency.push(s.resultTimeMs - s.captureTimeMs);
    for (const [task, ms] of Object.entries(s.ms) as [SignTask, number][]) {
      (this.taskMs[task] ??= []).push(ms);
    }

    const matches = matchHands(s.pose, s.hands, this.aspect);
    const spare = s.hands.some((hd) => hd !== matches.left.hand && hd !== matches.right.hand);
    if (matches.left.expected && matches.right.expected) {
      const k = Math.min(2, s.hands.length) as 0 | 1 | 2;
      this.bothRaisedSeen[k] += 1;
    }
    for (const side of SIDES) {
      const m = matches[side];
      if (m.hand) {
        this.labelled += 1;
        if (m.hand.handedness.toLowerCase() === side) this.labelAsGiven += 1;
      }
      if (m.expected) {
        this.expected += 1;
        if (m.hand) this.found += 1;
        else if (spare) this.missPairing += 1;
        else this.missDetector += 1;
      }
      const missing = m.expected && !m.hand;
      const start = this.missStart[side];
      if (missing && start === null) this.missStart[side] = t;
      if (!missing && start !== null) {
        this.longestGap = Math.max(this.longestGap, t - start);
        this.missStart[side] = null;
      }
      const prev = this.prevHand[side];
      if (this.measureJitter && m.hand && prev && t - prev.t < 100) {
        const j = handJitter(prev.hand, m.hand, this.aspect);
        if (j !== null) this.jitter.push(j);
      }
      this.prevHand[side] = m.hand ? { t, hand: m.hand } : null;
    }
    return matches;
  }

  summary(): SegmentSummary {
    let longestGap = this.longestGap;
    for (const side of SIDES) {
      const start = this.missStart[side];
      if (start !== null) longestGap = Math.max(longestGap, this.lastT - start);
    }
    const durationMs = this.frames > 1 ? this.lastT - this.firstT : 0;
    const taskMs: Partial<Record<SignTask, Pct>> = {};
    for (const [task, list] of Object.entries(this.taskMs) as [SignTask, number[]][]) {
      taskMs[task] = pct(list);
    }
    return {
      frames: this.frames,
      durationMs,
      fps: durationMs > 0 ? ((this.frames - 1) * 1000) / durationMs : 0,
      latencyMs: pct(this.latency),
      taskMs,
      hands: {
        expected: this.expected,
        found: this.found,
        coverage: this.expected > 0 ? this.found / this.expected : Number.NaN,
        longestGapMs: longestGap,
        labelAsGiven: this.labelled > 0 ? this.labelAsGiven / this.labelled : Number.NaN,
        labelSwapped:
          this.labelled > 0 ? (this.labelled - this.labelAsGiven) / this.labelled : Number.NaN,
        missDetector: this.missDetector,
        missPairing: this.missPairing,
        bothRaisedSeen: [...this.bothRaisedSeen],
      },
      jitter: this.measureJitter && this.jitter.length > 0 ? percentile(this.jitter, 50) : null,
    };
  }
}

/** Gate 2 of the Sign Translator plan. */
export const GATE2 = {
  /** Tracked fps must reach this share of the camera's fps (30 fps camera → 28.5). */
  minFpsShare: 0.95,
  minFps: 28,
  maxLatencyP50Ms: 70,
  minCoverage: 0.95,
} as const;

export interface GateCheck {
  readonly label: string;
  readonly value: string;
  readonly target: string;
  readonly pass: boolean;
}

const pctStr = (n: number): string => (Number.isFinite(n) ? `${(n * 100).toFixed(1)} %` : '–');

export function gate2(
  overall: SegmentSummary,
  segments: readonly { title: string; summary: SegmentSummary }[],
  cameraFps: number,
): GateCheck[] {
  const fpsTarget = Math.min(GATE2.minFps, cameraFps * GATE2.minFpsShare);
  const checks: GateCheck[] = [
    {
      label: 'Tracking speed',
      value: `${overall.fps.toFixed(1)} fps`,
      target: `≥ ${fpsTarget.toFixed(1)} fps`,
      pass: overall.fps >= fpsTarget,
    },
    {
      label: 'Delay (camera → all results), median',
      value: `${overall.latencyMs.p50.toFixed(0)} ms`,
      target: `≤ ${GATE2.maxLatencyP50Ms} ms`,
      pass: overall.latencyMs.p50 <= GATE2.maxLatencyP50Ms,
    },
  ];
  for (const s of segments) {
    if (s.summary.hands.expected === 0) {
      checks.push({
        label: `Hands tracked: ${s.title}`,
        value: 'no raised hands seen',
        target: `≥ ${pctStr(GATE2.minCoverage)}`,
        pass: false,
      });
      continue;
    }
    checks.push({
      label: `Hands tracked: ${s.title}`,
      value: pctStr(s.summary.hands.coverage),
      target: `≥ ${pctStr(GATE2.minCoverage)}`,
      pass: s.summary.hands.coverage >= GATE2.minCoverage,
    });
  }
  return checks;
}

export { pctStr };
