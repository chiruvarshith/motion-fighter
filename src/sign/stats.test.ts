import { describe, expect, it } from 'vitest';
import { POSE } from '@/tracking/landmarks';
import type { HandData, Point, PoseData } from '@/tracking/types';
import { gate2, handJitter, matchHands, SegmentStats, type SampleLike } from './stats';

const P = (x: number, y: number, v = 1): Point => ({ x, y, z: 0, v });

/** A person facing the camera, raw (unmirrored) frame: their left side is on image right. */
function pose(opts: { leftWrist?: Point; rightWrist?: Point } = {}): PoseData {
  const image: Point[] = Array.from({ length: 33 }, () => P(0.5, 0.5, 0));
  image[POSE.leftShoulder] = P(0.6, 0.5);
  image[POSE.rightShoulder] = P(0.4, 0.5);
  image[POSE.leftElbow] = P(0.65, 0.7);
  image[POSE.rightElbow] = P(0.35, 0.7);
  image[POSE.leftWrist] = opts.leftWrist ?? P(0.62, 0.45);
  image[POSE.rightWrist] = opts.rightWrist ?? P(0.38, 0.45);
  return { image, world: image };
}

function hand(x: number, y: number, label: 'Left' | 'Right', dx = 0): HandData {
  const image = Array.from({ length: 21 }, (_, i) => P(x + dx + (i % 5) * 0.005, y - i * 0.004));
  image[0] = P(x + dx, y);
  image[9] = P(x + dx, y - 0.06);
  return { handedness: label, score: 0.9, image };
}

const ASPECT = 1; // keep the numbers simple

describe('matchHands', () => {
  it('pairs each hand with the nearest wrist, by position not label', () => {
    // Labels deliberately wrong: pairing must go by position only.
    const m = matchHands(pose(), [hand(0.38, 0.45, 'Left'), hand(0.62, 0.45, 'Right')], ASPECT);
    expect(m.left.hand?.handedness).toBe('Right');
    expect(m.right.hand?.handedness).toBe('Left');
    expect(m.left.expected && m.right.expected).toBe(true);
  });

  it('does not pair a hand far from any wrist', () => {
    const m = matchHands(pose(), [hand(0.9, 0.1, 'Left')], ASPECT);
    expect(m.left.hand).toBeNull();
    expect(m.right.hand).toBeNull();
  });

  it('two hands near one wrist: only the closer one is used for it', () => {
    const m = matchHands(
      pose({ leftWrist: P(0.62, 0.45), rightWrist: P(0.6, 0.47) }),
      [hand(0.62, 0.45, 'Right'), hand(0.6, 0.47, 'Left')],
      ASPECT,
    );
    expect(m.left.hand).not.toBeNull();
    expect(m.right.hand).not.toBeNull();
    expect(m.left.hand).not.toBe(m.right.hand);
  });

  it('a lowered or hidden hand is not expected', () => {
    const m = matchHands(
      pose({ leftWrist: P(0.65, 0.95), rightWrist: P(0.38, 0.45, 0.2) }),
      [],
      ASPECT,
    );
    expect(m.left.expected).toBe(false);
    expect(m.right.expected).toBe(false);
  });

  it('no body, nothing expected', () => {
    const m = matchHands(null, [hand(0.5, 0.5, 'Left')], ASPECT);
    expect(m.left.expected || m.right.expected).toBe(false);
  });
});

describe('handJitter', () => {
  it('is zero for a still hand and grows with movement, in palm lengths', () => {
    const a = hand(0.5, 0.5, 'Left');
    expect(handJitter(a, a, ASPECT)).toBe(0);
    const b = hand(0.5, 0.5, 'Left', 0.006); // moved 0.006 = a tenth of the 0.06 palm
    expect(handJitter(a, b, ASPECT)).toBeCloseTo(0.1, 5);
  });
});

function sample(t: number, hands: HandData[], p: PoseData | null = pose()): SampleLike {
  return { captureTimeMs: t - 40, resultTimeMs: t, pose: p, hands, ms: { pose: 10, hands: 15 } };
}

describe('SegmentStats', () => {
  it('measures fps, latency, coverage, the longest gap and label agreement', () => {
    const s = new SegmentStats(ASPECT);
    const both = [hand(0.62, 0.45, 'Right'), hand(0.38, 0.45, 'Left')];
    for (let i = 0; i < 30; i++) {
      // Frames 10–14: the right hand drops out (5 frames ≈ 167 ms).
      const hs = i >= 10 && i < 15 ? both.slice(0, 1) : both;
      s.add(sample(i * (1000 / 30), hs));
    }
    const r = s.summary();
    expect(r.frames).toBe(30);
    expect(r.fps).toBeCloseTo(30, 5);
    expect(r.latencyMs.p50).toBeCloseTo(40, 5);
    expect(r.taskMs.hands?.p50).toBe(15);
    expect(r.hands.expected).toBe(60);
    expect(r.hands.found).toBe(55);
    expect(r.hands.coverage).toBeCloseTo(55 / 60, 5);
    expect(r.hands.longestGapMs).toBeCloseTo(5 * (1000 / 30), 5);
    expect(r.hands.labelAsGiven).toBe(0);
    expect(r.hands.labelSwapped).toBe(1);
    expect(r.hands.missDetector).toBe(5);
    expect(r.hands.missPairing).toBe(0);
    expect(r.hands.bothRaisedSeen).toEqual([0, 5, 25]);
  });

  it('a hand found too far from its wrist counts as a pairing miss', () => {
    const s = new SegmentStats(ASPECT);
    s.add(sample(0, [hand(0.62, 0.45, 'Left'), hand(0.38, 0.95, 'Right')]));
    const r = s.summary().hands;
    expect(r.found).toBe(1);
    expect(r.missPairing).toBe(1);
    expect(r.missDetector).toBe(0);
  });

  it('a gap still open at the end counts', () => {
    const s = new SegmentStats(ASPECT);
    s.add(sample(0, [hand(0.62, 0.45, 'Right'), hand(0.38, 0.45, 'Left')]));
    s.add(sample(100, []));
    s.add(sample(400, []));
    expect(s.summary().hands.longestGapMs).toBe(300);
  });

  it('jitter only when asked', () => {
    const still = new SegmentStats(ASPECT, true);
    const moving = new SegmentStats(ASPECT);
    for (let i = 0; i < 5; i++) {
      const hs = [hand(0.62, 0.45, 'Right', i * 0.003)];
      still.add(sample(i * 33, hs));
      moving.add(sample(i * 33, hs));
    }
    expect(still.summary().jitter).toBeCloseTo(0.05, 5);
    expect(moving.summary().jitter).toBeNull();
  });
});

describe('gate2', () => {
  it('passes a fast run with full coverage and fails a slow, patchy one', () => {
    const good = new SegmentStats(ASPECT);
    const bad = new SegmentStats(ASPECT);
    const both = [hand(0.62, 0.45, 'Right'), hand(0.38, 0.45, 'Left')];
    for (let i = 0; i < 60; i++) good.add(sample(i * 33.3, both));
    for (let i = 0; i < 20; i++) bad.add(sample(i * 100, i % 2 ? both : []));
    const g = gate2(good.summary(), [{ title: 'Free', summary: good.summary() }], 30);
    expect(g.every((c) => c.pass)).toBe(true);
    const b = gate2(bad.summary(), [{ title: 'Free', summary: bad.summary() }], 30);
    expect(b.filter((c) => !c.pass).map((c) => c.label)).toEqual([
      'Tracking speed',
      'Hands tracked: Free',
    ]);
  });
});
