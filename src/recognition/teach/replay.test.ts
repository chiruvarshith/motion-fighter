import { describe, expect, it } from 'vitest';
import { SPIKE_THRESHOLDS } from '@/recognition/spike/detectors';
import { lerpArm, syntheticPose, type ArmOverride } from '@/recognition/spike/syntheticPose';
import { recordFrame, type RecordedFrame } from '@/tracking/recording';
import type { PoseData } from '@/tracking/types';
import type { TeachRecording } from './recording';
import { replayTeach } from './replay';
import type { TeachSection } from './session';

// Guard: fists by the chin, about shoulder width apart (closer would read as a block).
// Punch: arm straight at the camera.
const guard: ArmOverride = {
  elbow: { x: -0.2, y: -0.38, z: -0.12 },
  wrist: { x: -0.2, y: -0.62, z: -0.2 },
};
const out: ArmOverride = {
  elbow: { x: -0.18, y: -0.5, z: -0.28 },
  wrist: { x: -0.18, y: -0.5, z: -0.54 },
};
const guardL: ArmOverride = {
  elbow: { x: 0.2, y: -0.38, z: -0.12 },
  wrist: { x: 0.2, y: -0.62, z: -0.2 },
};

const frame = (t: number, pose: PoseData): RecordedFrame =>
  recordFrame(
    {
      frameId: 0,
      captureTimeMs: t,
      resultTimeMs: t,
      prepMs: 0,
      poseMs: 0,
      handsMs: 0,
      handsRan: false,
      pose,
      hands: [],
    },
    0,
  );

describe('replayTeach', () => {
  it('detects right punches from a recording and scores them against the cues', () => {
    const frames: RecordedFrame[] = [];
    const cueTimes = [1000, 3000];
    for (let t = 0; t < 4500; t += 33) {
      // Each punch: 0→1 over 120 ms starting 100 ms after the cue, held 150 ms, back over 200 ms.
      let k = 0;
      for (const c of cueTimes) {
        const d = t - (c + 100);
        if (d >= 0 && d < 120) k = d / 120;
        else if (d >= 120 && d < 270) k = 1;
        else if (d >= 270 && d < 470) k = 1 - (d - 270) / 200;
      }
      frames.push(
        frame(t, syntheticPose({ arms: { right: lerpArm(guard, out, k), left: guardL } })),
      );
    }
    const section: TeachSection = {
      id: 'p',
      title: 'p',
      instruction: '',
      move: 'punch',
      sides: ['right', 'right'],
      intervalMs: 2000,
    };
    const rec: TeachRecording = {
      kind: 'motion-fighter-teach-recording',
      version: 1,
      appVersion: 'test',
      createdAt: '',
      stance: 'facing',
      camera: { width: 1280, height: 720 },
      thresholds: SPIKE_THRESHOLDS,
      sections: [section],
      cues: cueTimes.map((t, rep) => ({
        section: 'p',
        move: 'punch' as const,
        side: 'right' as const,
        rep,
        t,
      })),
      detections: [],
      idleRanges: [],
      frames,
    };
    const { score } = replayTeach(rec);
    expect(score.sections[0]!.counts.correct).toBe(2);
    expect(score.falsePositives).toEqual({});
  });
});
