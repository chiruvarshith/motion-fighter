import { describe, expect, it } from 'vitest';
import { FeatureExtractor } from './features';
import { SpikeRecognizer, type Detection } from './detectors';
import { syntheticPose, type SyntheticPoseOptions } from './syntheticPose';

const FRAME_MS = 1000 / 30;

/** Runs a sequence of synthetic poses (one per 30 fps frame) through features + detectors. */
function run(frames: SyntheticPoseOptions[]): Detection[] {
  const fx = new FeatureExtractor();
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
      ...rightElbow(80, 175, 5),
      ...hold(5, { elbow: { right: 175 } }),
    ]);
    expect(types(ds)).toContain('punch-3d:right');
    expect(ds.filter((d) => d.type === 'punch-3d')).toHaveLength(1);
  });

  it('shows the foreshortening problem: the naive 2D detector misses the same punch', () => {
    const ds = run([
      ...hold(5, {}),
      ...rightElbow(80, 175, 5),
      ...hold(5, { elbow: { right: 175 } }),
    ]);
    expect(ds.some((d) => d.type === 'punch-2d')).toBe(false);
  });

  it('ignores a slow arm extension (reaching, not punching)', () => {
    const ds = run([...hold(5, {}), ...rightElbow(80, 175, 60)]);
    expect(ds).toEqual([]);
  });

  it('needs the arm to come back before the same arm can punch again', () => {
    const punch = rightElbow(80, 175, 5);
    const holdOut = hold(10, { elbow: { right: 175 } });
    // Small fast wobble while the arm stays extended: must not count as a second punch.
    const wobble = [...rightElbow(175, 140, 3), ...rightElbow(140, 178, 3)];
    const once = run([...hold(5, {}), ...punch, ...holdOut, ...wobble, ...holdOut]);
    expect(once.filter((d) => d.type === 'punch-3d')).toHaveLength(1);
    const retract = rightElbow(175, 80, 5);
    const twice = run([...hold(5, {}), ...punch, ...holdOut, ...retract, ...hold(5, {}), ...punch]);
    expect(twice.filter((d) => d.type === 'punch-3d')).toHaveLength(2);
  });

  it('reports an onset earlier than the detection time', () => {
    const ds = run([
      ...hold(5, {}),
      ...rightElbow(80, 175, 6),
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
