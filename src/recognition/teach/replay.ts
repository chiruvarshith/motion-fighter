/**
 * Replays a teach recording through the current detectors (with optional threshold
 * changes) and scores it, so tuning can be checked against your real movements offline.
 */
import {
  SpikeRecognizer,
  SPIKE_THRESHOLDS,
  type Detection,
  type SpikeThresholds,
} from '@/recognition/spike/detectors';
import { FeatureExtractor } from '@/recognition/spike/features';
import { PoseFilter } from '@/tracking/poseFilter';
import { framePose } from '@/tracking/recording';
import type { TeachRecording } from './recording';
import { scoreTeach, type TeachScore } from './session';

export interface ReplayResult {
  readonly detections: readonly Detection[];
  readonly score: TeachScore;
}

export function replayTeach(
  rec: TeachRecording,
  thresholds: SpikeThresholds = structuredClone(SPIKE_THRESHOLDS),
): ReplayResult {
  const filter = new PoseFilter();
  const features = new FeatureExtractor();
  const recognizer = new SpikeRecognizer(thresholds);
  const detections: Detection[] = [];
  for (const frame of rec.frames) {
    const raw = framePose(frame);
    if (!raw) continue;
    const pose = filter.apply(frame.t, raw);
    const f = features.update(frame.t, pose);
    if (f) detections.push(...recognizer.update(f));
  }
  return { detections, score: scoreTeach(rec.sections, rec.cues, detections, rec.idleRanges) };
}
