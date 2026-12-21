/** Teach-session recording file (kept on your computer; you choose whether to send it). */
import type { Detection, SpikeThresholds } from '@/recognition/spike/detectors';
import type { RecordedFrame } from '@/tracking/recording';
import type { Cue, TeachScore, TeachSection } from './session';

export type TeachStance = 'facing' | 'angled';

export interface TeachRecording {
  readonly kind: 'motion-fighter-teach-recording';
  readonly version: 1;
  readonly appVersion: string;
  readonly createdAt: string;
  readonly stance: TeachStance;
  readonly camera: { readonly width: number; readonly height: number };
  readonly thresholds: SpikeThresholds;
  readonly sections: readonly TeachSection[];
  /** All times below are ms from the recording start. */
  readonly cues: readonly Cue[];
  readonly detections: readonly Detection[];
  readonly idleRanges: readonly { readonly start: number; readonly end: number }[];
  readonly frames: readonly RecordedFrame[];
}

const pct = (n: number, d: number): string => (d === 0 ? '–' : `${Math.round((100 * n) / d)}%`);

/** Short Markdown summary for pasting into a chat. */
export function teachSummary(
  score: TeachScore,
  meta: { stance: TeachStance; createdAt: string; appVersion: string },
): string {
  const lines = [
    `## Motion Fighter teach session (${meta.createdAt.slice(0, 16)}, ${meta.stance} stance, v${meta.appVersion})`,
    '',
    '| Move | Correct | Wrong side | Wrong move | Missed |',
    '|---|---|---|---|---|',
  ];
  for (const s of score.sections) {
    const c = s.counts;
    lines.push(
      `| ${s.title} | ${c.correct}/${s.reps} (${pct(c.correct, s.reps)}) | ${c['wrong-side']} | ${c['wrong-move']} | ${c.missed} |`,
    );
  }
  const pc = score.punchConfusion;
  lines.push(
    '',
    `Punches asked RIGHT → got right ${pc.right.right}, left ${pc.right.left}, nothing ${pc.right.none}`,
    `Punches asked LEFT → got left ${pc.left.left}, right ${pc.left.right}, nothing ${pc.left.none}`,
    '',
    `False alarms: ${
      Object.entries(score.falsePositives)
        .map(([k, v]) => `${k} ×${v}`)
        .join(', ') || 'none'
    } (idle: ${score.idleFalsePerMin.toFixed(1)}/min)`,
  );
  return lines.join('\n');
}
