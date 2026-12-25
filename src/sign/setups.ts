/**
 * The Sign Lab speed test: tries several tracker setups for a few seconds each and picks
 * the fastest one that doesn't cost delay or hand tracking.
 */
import type { TrackerSettings } from './signTracker';
import { GATE2, type SegmentSummary } from './stats';

export type SetupPatch = Partial<Pick<TrackerSettings, 'delegates' | 'faceEvery' | 'inFlight'>>;

export interface SpeedSetup {
  readonly id: string;
  readonly title: string;
  readonly patch: SetupPatch;
}

const GPU = { pose: 'GPU', hands: 'GPU', face: 'GPU' } as const;

export const SPEED_SETUPS: readonly SpeedSetup[] = [
  {
    id: 'before',
    title: 'One frame at a time, all on GPU (like your first run)',
    patch: { inFlight: 1, delegates: GPU, faceEvery: 1 },
  },
  {
    id: 'overlap',
    title: 'Frames overlapped, all on GPU',
    patch: { inFlight: 2, delegates: GPU, faceEvery: 1 },
  },
  {
    id: 'hands-cpu',
    title: 'Overlapped, hands on CPU',
    patch: { inFlight: 2, delegates: { ...GPU, hands: 'CPU' }, faceEvery: 1 },
  },
  {
    id: 'face-cpu',
    title: 'Overlapped, face on CPU',
    patch: { inFlight: 2, delegates: { ...GPU, face: 'CPU' }, faceEvery: 1 },
  },
  {
    id: 'body-face-cpu',
    title: 'Overlapped, body and face on CPU',
    patch: { inFlight: 2, delegates: { pose: 'CPU', hands: 'GPU', face: 'CPU' }, faceEvery: 1 },
  },
  {
    id: 'face-half',
    title: 'Overlapped, face every other frame',
    patch: { inFlight: 2, delegates: GPU, faceEvery: 2 },
  },
];

/** Settle time after a setup starts (trackers warm up), then measuring time. */
export const SPEED_WARMUP_MS = 2000;
export const SPEED_MEASURE_MS = 8000;

export interface SpeedResult {
  readonly setup: SpeedSetup;
  readonly summary: SegmentSummary;
}

/**
 * Fastest setup whose median delay meets the gate and whose hand tracking is within
 * 5 points of the best seen (hand coverage varies with what you did in those seconds).
 * Null when nothing ran.
 */
export function pickBest(results: readonly SpeedResult[]): SpeedResult | null {
  const covs = results.map((r) => r.summary.hands.coverage).filter(Number.isFinite);
  const bestCov = covs.length > 0 ? Math.max(...covs) : Number.NaN;
  const ok = (r: SpeedResult): boolean =>
    r.summary.frames > 0 &&
    r.summary.latencyMs.p50 <= GATE2.maxLatencyP50Ms &&
    (!Number.isFinite(bestCov) ||
      !Number.isFinite(r.summary.hands.coverage) ||
      r.summary.hands.coverage >= bestCov - 0.05);
  const candidates = results.filter(ok);
  const pool = candidates.length > 0 ? candidates : results.filter((r) => r.summary.frames > 0);
  return pool.reduce<SpeedResult | null>(
    (best, r) => (!best || r.summary.fps > best.summary.fps ? r : best),
    null,
  );
}
