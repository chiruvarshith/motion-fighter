import { describe, expect, it } from 'vitest';
import type { PoseData } from '@/tracking/types';
import { SpikeRecognizer, type Detection, type PunchMiss } from './detectors';
import { FeatureExtractor } from './features';
import { lerpArm, syntheticPose, type ArmOverride } from './syntheticPose';

// MediaPipe squashes depth: a punch straight at the camera is reported at about half its
// real length and speed. Before v3 this punch fired nothing (reach 0.74, 0.66 m/s).
const guardR: ArmOverride = {
  elbow: { x: -0.2, y: -0.38, z: -0.12 },
  wrist: { x: -0.2, y: -0.62, z: -0.2 },
};
const outR: ArmOverride = {
  elbow: { x: -0.18, y: -0.5, z: -0.15 },
  wrist: { x: -0.18, y: -0.52, z: -0.3 },
};
const guardL: ArmOverride = {
  elbow: { x: 0.2, y: -0.38, z: -0.12 },
  wrist: { x: 0.2, y: -0.62, z: -0.2 },
};
const outL: ArmOverride = {
  elbow: { x: 0.18, y: -0.5, z: -0.15 },
  wrist: { x: 0.18, y: -0.52, z: -0.3 },
};

type Frame = { right: ArmOverride; left: ArmOverride; vis?: number };

function run(frames: Frame[]): { ds: Detection[]; misses: PunchMiss[] } {
  const fx = new FeatureExtractor();
  const rec = new SpikeRecognizer();
  const ds: Detection[] = [];
  const misses: PunchMiss[] = [];
  frames.forEach((fr, i) => {
    let pose: PoseData = syntheticPose({ arms: { right: fr.right, left: fr.left } });
    if (fr.vis !== undefined) {
      const v = fr.vis;
      // Lower confidence on both arms (elbows 13/14, wrists 15/16).
      const dim = (p: PoseData['world'][number], j: number) =>
        j >= 13 && j <= 16 ? { ...p, v } : p;
      pose = { image: pose.image.map(dim), world: pose.world.map(dim) };
    }
    const f = fx.update(i * (1000 / 30), pose);
    if (f) ds.push(...rec.update(f).filter((d) => d.type === 'punch-3d'));
    misses.push(...rec.takeMisses());
  });
  return { ds, misses };
}

const stand = (n: number, vis?: number): Frame[] =>
  Array.from({ length: n }, () => ({
    right: guardR,
    left: guardL,
    ...(vis === undefined ? {} : { vis }),
  }));
const punch = (side: 'left' | 'right', ks: number[], vis?: number, to?: ArmOverride): Frame[] =>
  ks.map((k) => {
    const out = to ?? (side === 'right' ? outR : outL);
    const moving = lerpArm(side === 'right' ? guardR : guardL, out, k);
    const fr: Frame =
      side === 'right' ? { right: moving, left: guardL } : { right: guardR, left: moving };
    return vis === undefined ? fr : { ...fr, vis };
  });
const FAST = [0.25, 0.5, 0.75, 1, 1, 1, 1];
const back = [0.6, 0.2, 0];

describe('punch v3: punches straight at the camera (squashed depth)', () => {
  it('detects a right punch, and only the right', () => {
    const { ds } = run([...stand(20), ...punch('right', FAST), ...stand(10)]);
    expect(ds.map((d) => d.side)).toEqual(['right']);
  });

  it('detects a left punch, and only the left', () => {
    const { ds } = run([...stand(20), ...punch('left', FAST), ...stand(10)]);
    expect(ds.map((d) => d.side)).toEqual(['left']);
  });

  it('detects a one-two combination', () => {
    const { ds } = run([
      ...stand(20),
      ...punch('left', [...FAST, ...back]),
      ...stand(4),
      ...punch('right', [...FAST, ...back]),
      ...stand(10),
    ]);
    expect(ds.map((d) => d.side)).toEqual(['left', 'right']);
  });

  it('still works when the tracker is unsure of the arms (confidence 0.4)', () => {
    const { ds } = run([...stand(20, 0.4), ...punch('right', FAST, 0.4), ...stand(10, 0.4)]);
    expect(ds.map((d) => d.side)).toEqual(['right']);
  });
});

describe('punch v3: says why a punch-like movement did not count', () => {
  it('a half-extended arm is "not straight enough"', () => {
    const half = lerpArm(guardR, outR, 0.55);
    const { ds, misses } = run([
      ...stand(20),
      ...punch('right', [0.25, 0.5, 1, 1, 0.5, 0], undefined, half),
      ...stand(10),
    ]);
    expect(ds).toEqual([]);
    expect(misses.map((m) => m.side)).toEqual(['right']);
    expect(misses[0]?.reason).toMatch(/not straight enough/);
  });

  it('a slow extension is "too slow"', () => {
    const slow = Array.from({ length: 40 }, (_, i) => i / 39);
    const { ds, misses } = run([
      ...stand(20),
      ...punch('right', [...slow, 0.6, 0.2, 0]),
      ...stand(10),
    ]);
    expect(ds).toEqual([]);
    expect(misses[0]?.reason).toMatch(/too slow/);
  });

  it('standing in guard reports nothing', () => {
    const { ds, misses } = run(stand(90));
    expect(ds).toEqual([]);
    expect(misses).toEqual([]);
  });
});
