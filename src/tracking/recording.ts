/** Compact per-frame landmark recordings (lab reports and teach-your-moves sessions). */
import type { Point, PoseData, TrackingSample } from './types';

export interface RecordedFrame {
  /** Capture time relative to the recording start, ms. */
  readonly t: number;
  /** Flattened image landmarks: x, y, z, visibility × 33. Empty when no pose. */
  readonly img: readonly number[];
  readonly world: readonly number[];
}

const r4 = (n: number): number => Math.round(n * 1e4) / 1e4;

export function recordFrame(sample: TrackingSample, startMs: number): RecordedFrame {
  const flat = (pts: readonly Point[]): number[] =>
    pts.flatMap((p) => [r4(p.x), r4(p.y), r4(p.z), r4(p.v)]);
  return {
    t: Math.round((sample.captureTimeMs - startMs) * 10) / 10,
    img: sample.pose ? flat(sample.pose.image) : [],
    world: sample.pose ? flat(sample.pose.world) : [],
  };
}

/** Back to landmarks (null when the frame had no pose). */
export function framePose(f: RecordedFrame): PoseData | null {
  if (f.img.length === 0) return null;
  const unflat = (a: readonly number[]): Point[] => {
    const out: Point[] = [];
    for (let i = 0; i + 3 < a.length; i += 4) {
      out.push({ x: a[i]!, y: a[i + 1]!, z: a[i + 2]!, v: a[i + 3]! });
    }
    return out;
  };
  return { image: unflat(f.img), world: unflat(f.world) };
}
