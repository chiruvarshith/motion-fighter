import { describe, expect, it } from 'vitest';
import type { Detection } from '@/recognition/spike/detectors';
import {
  GO_MS,
  INTRO_MS,
  scoreTeach,
  TeachRunner,
  TEACH_SECTIONS,
  type TeachSection,
} from './session';

const punches: TeachSection = {
  id: 'p',
  title: 'punches',
  instruction: '',
  move: 'punch',
  sides: ['right', 'left', 'right'],
  intervalMs: 2000,
};
const idle: TeachSection = {
  id: 'i',
  title: 'idle',
  instruction: '',
  move: 'idle',
  sides: [],
  intervalMs: 0,
  durationMs: 5000,
};

function runAll(r: TeachRunner, step = 16, seen: (t: number) => boolean = () => true): number {
  let t = 1000;
  for (let i = 0; i < 100000; i++) {
    if (r.update(t, seen(t)).phase === 'done') return t;
    t += step;
  }
  throw new Error('never finished');
}

describe('TeachRunner', () => {
  it('emits one cue per rep, spaced by the interval', () => {
    const r = new TeachRunner([punches]);
    runAll(r);
    expect(r.cues.map((c) => c.side)).toEqual(['right', 'left', 'right']);
    const gaps = r.cues.slice(1).map((c, i) => c.t - r.cues[i]!.t);
    for (const g of gaps) expect(g).toBeCloseTo(2000, -2);
    expect(r.cues[0]!.t - 1000).toBeCloseTo(INTRO_MS + 2000 - GO_MS, -2);
  });

  it('pauses while the body is out of view', () => {
    const a = new TeachRunner([punches]);
    const b = new TeachRunner([punches]);
    const endA = runAll(a);
    const endB = runAll(b, 16, (t) => !(t > 5000 && t < 7000));
    expect(endB - endA).toBeCloseTo(2000, -2);
  });

  it('records the idle time range', () => {
    const r = new TeachRunner([idle, punches]);
    runAll(r);
    expect(r.idleRanges).toHaveLength(1);
    expect(r.idleRanges[0]!.end - r.idleRanges[0]!.start).toBeCloseTo(5000, -2);
  });

  it('the full session takes about 3 minutes', () => {
    const min = new TeachRunner(TEACH_SECTIONS).durationMs / 60000;
    expect(min).toBeGreaterThan(2.5);
    expect(min).toBeLessThan(4);
  });
});

describe('scoreTeach', () => {
  const det = (type: Detection['type'], side: Detection['side'], t: number): Detection => ({
    type,
    side,
    t,
    onsetT: t - 100,
  });
  const cues = [
    { section: 'p', move: 'punch' as const, side: 'right' as const, rep: 0, t: 1000 },
    { section: 'p', move: 'punch' as const, side: 'left' as const, rep: 1, t: 3000 },
    { section: 'p', move: 'punch' as const, side: 'right' as const, rep: 2, t: 5000 },
  ];

  it('scores correct, wrong side and missed, and fills the punch confusion table', () => {
    const s = scoreTeach([punches], cues, [
      det('punch-3d', 'right', 1300),
      det('punch-3d', 'right', 3300),
    ]);
    expect(s.results.map((r) => r.outcome)).toEqual(['correct', 'wrong-side', 'missed']);
    expect(s.punchConfusion.right).toEqual({ left: 0, right: 1, none: 1 });
    expect(s.punchConfusion.left).toEqual({ left: 0, right: 1, none: 0 });
    expect(s.results[0]!.onsetToDetectMs).toBe(100);
  });

  it('counts detections outside every window as false positives, ignoring stops and the 2D baseline', () => {
    const s = scoreTeach(
      [idle, punches],
      cues,
      [
        det('punch-3d', 'left', 200),
        det('walk-stop', 'both', 2500),
        det('punch-2d', 'right', 1300),
        det('punch-3d', 'right', 1200),
      ],
      [{ start: 0, end: 600 }],
    );
    expect(s.falsePositives).toEqual({ 'left punch-3d': 1 });
    expect(s.idleFalsePerMin).toBeCloseTo(100);
  });

  it('a second punch in the same window is a false alarm', () => {
    const s = scoreTeach([punches], cues.slice(0, 1), [
      det('punch-3d', 'right', 1200),
      det('punch-3d', 'left', 1400),
    ]);
    expect(s.results[0]!.outcome).toBe('correct');
    expect(s.falsePositives).toEqual({ 'left punch-3d': 1 });
  });
});
