import { describe, expect, it } from 'vitest';
import { FeatureExtractor } from './features';
import { SpikeRecognizer, type Detection } from './detectors';
import {
  lerpArm,
  syntheticPose,
  type ArmOverride,
  type SyntheticPoseOptions,
} from './syntheticPose';

const FRAME_MS = 1000 / 30;

/** Runs a sequence of synthetic poses (one per 30 fps frame) through features + detectors. */
function run(frames: SyntheticPoseOptions[], swapSides = false): Detection[] {
  const fx = new FeatureExtractor();
  fx.swapSides = swapSides;
  const rec = new SpikeRecognizer();
  const out: Detection[] = [];
  frames.forEach((opts, i) => {
    const f = fx.update(i * FRAME_MS, syntheticPose(opts));
    if (f) out.push(...rec.update(f));
  });
  return out;
}

const hold = (n: number, opts: SyntheticPoseOptions): SyntheticPoseOptions[] =>
  Array.from({ length: n }, () => opts);

/** Linear ramp of a right-arm elbow angle over n frames. */
const rightElbow = (from: number, to: number, n: number): SyntheticPoseOptions[] =>
  Array.from({ length: n }, (_, i) => ({ elbow: { right: from + ((to - from) * i) / (n - 1) } }));

const types = (ds: Detection[]): string[] => ds.map((d) => `${d.type}:${d.side}`);

describe('spike punch detection', () => {
  it('detects a fast right punch straight at the camera with the 3D detector', () => {
    const ds = run([
      ...hold(5, {}),
      ...rightElbow(60, 175, 5),
      ...hold(5, { elbow: { right: 175 } }),
    ]);
    expect(types(ds)).toContain('punch-3d:right');
    expect(ds.filter((d) => d.type === 'punch-3d')).toHaveLength(1);
  });

  it('shows the foreshortening problem: the naive 2D detector misses the same punch', () => {
    const ds = run([
      ...hold(5, {}),
      ...rightElbow(60, 175, 5),
      ...hold(5, { elbow: { right: 175 } }),
    ]);
    expect(ds.some((d) => d.type === 'punch-2d')).toBe(false);
  });

  it('ignores a slow arm extension (reaching, not punching)', () => {
    const ds = run([...hold(5, {}), ...rightElbow(60, 175, 60)]);
    expect(ds).toEqual([]);
  });

  it('needs the arm to come back before the same arm can punch again', () => {
    const punch = rightElbow(60, 175, 5);
    const holdOut = hold(10, { elbow: { right: 175 } });
    // Small fast wobble while the arm stays extended: must not count as a second punch.
    const wobble = [...rightElbow(175, 140, 3), ...rightElbow(140, 178, 3)];
    const once = run([...hold(5, {}), ...punch, ...holdOut, ...wobble, ...holdOut]);
    expect(once.filter((d) => d.type === 'punch-3d')).toHaveLength(1);
    const retract = rightElbow(175, 60, 5);
    const twice = run([...hold(5, {}), ...punch, ...holdOut, ...retract, ...hold(5, {}), ...punch]);
    expect(twice.filter((d) => d.type === 'punch-3d')).toHaveLength(2);
  });

  it('reports an onset earlier than the detection time', () => {
    const ds = run([
      ...hold(5, {}),
      ...rightElbow(60, 175, 6),
      ...hold(3, { elbow: { right: 175 } }),
    ]);
    const punch = ds.find((d) => d.type === 'punch-3d');
    expect(punch).toBeDefined();
    expect(punch!.onsetT).toBeLessThan(punch!.t);
    expect(punch!.t - punch!.onsetT).toBeLessThan(200);
  });

  it('produces nothing while standing still', () => {
    expect(run(hold(90, {}))).toEqual([]);
  });
});

describe('punch false-positive cases reported in playtesting', () => {
  // Right arm positions (world metres; the right shoulder is at x -0.18, y -0.5).
  const hanging: ArmOverride = {
    elbow: { x: -0.2, y: -0.22, z: 0 },
    wrist: { x: -0.2, y: 0.04, z: 0 },
  };
  const atFace: ArmOverride = {
    elbow: { x: -0.15, y: -0.4, z: -0.15 },
    wrist: { x: -0.06, y: -0.68, z: -0.2 },
  };
  const sweep = (a: ArmOverride, b: ArmOverride, n: number): SyntheticPoseOptions[] =>
    Array.from({ length: n }, (_, i) => ({ arms: { right: lerpArm(a, b, (i + 1) / n) } }));

  it('does not count bringing a hand up to the face as a punch', () => {
    const ds = run([
      ...hold(5, { arms: { right: hanging } }),
      ...sweep(hanging, atFace, 4),
      ...hold(10, { arms: { right: atFace } }),
    ]);
    expect(ds.filter((d) => d.type === 'punch-3d')).toEqual([]);
  });

  it('does not count a hand jittering by the face as a punch', () => {
    const jitter = (i: number): ArmOverride => {
      const n = Math.sin(i * 12.9898) * 0.03;
      return {
        elbow: { ...atFace.elbow, z: atFace.elbow.z + n },
        wrist: { x: atFace.wrist.x + n, y: atFace.wrist.y - n, z: atFace.wrist.z + n },
      };
    };
    const ds = run(Array.from({ length: 90 }, (_, i) => ({ arms: { right: jitter(i) } })));
    expect(ds.filter((d) => d.type === 'punch-3d')).toEqual([]);
  });

  it('does not count dropping the arm from guard as a punch', () => {
    const ds = run([
      ...hold(5, { arms: { right: atFace } }),
      ...sweep(atFace, hanging, 3),
      ...hold(5, { arms: { right: hanging } }),
    ]);
    expect(ds.filter((d) => d.type === 'punch-3d')).toEqual([]);
  });

  it('reports only the punching arm when the other arm moves with the body', () => {
    // Right arm punches fast; left arm opens too, but slower (body twist).
    const frames: SyntheticPoseOptions[] = [
      ...hold(5, {}),
      ...Array.from({ length: 5 }, (_, i) => ({
        elbow: { right: 60 + (115 * i) / 4, left: 60 + (95 * i) / 4 },
      })),
      ...hold(6, { elbow: { right: 175, left: 155 } }),
    ];
    const punches = run(frames).filter((d) => d.type === 'punch-3d');
    expect(punches.map((d) => d.side)).toEqual(['right']);
  });

  it('swaps sides when the side check says the camera is mirrored', () => {
    const ds = run(
      [...hold(5, {}), ...rightElbow(60, 175, 5), ...hold(5, { elbow: { right: 175 } })],
      true,
    );
    expect(ds.filter((d) => d.type === 'punch-3d').map((d) => d.side)).toEqual(['left']);
  });
});

describe('spike kick detection', () => {
  const lift = (to: number, n: number): SyntheticPoseOptions[] =>
    Array.from({ length: n }, (_, i) => ({ ankleLift: { left: (to * (i + 1)) / n } }));

  it('detects a fast low kick', () => {
    const ds = run([...hold(5, {}), ...lift(0.4, 4), ...hold(5, { ankleLift: { left: 0.4 } })]);
    expect(types(ds)).toEqual(['kick-low:left']);
  });

  it('classifies a kick that reaches hip height as high', () => {
    const ds = run([...hold(5, {}), ...lift(0.9, 4), ...hold(5, { ankleLift: { left: 0.9 } })]);
    expect(types(ds)).toEqual(['kick-high:left']);
  });

  it('ignores slowly lifting a foot', () => {
    expect(run([...hold(5, {}), ...lift(0.4, 60)])).toEqual([]);
  });
});

describe('spike block detection', () => {
  it('starts a block only after the guard is held, and ends it after release', () => {
    const ds = run([...hold(5, {}), ...hold(10, { guard: true }), ...hold(10, {})]);
    expect(types(ds)).toEqual(['block-start:both', 'block-end:both']);
  });

  it('ignores a guard pose that is only flashed briefly', () => {
    expect(run([...hold(5, {}), ...hold(3, { guard: true }), ...hold(10, {})])).toEqual([]);
  });
});
