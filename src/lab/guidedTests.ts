/**
 * Guided spike tests: the player performs a known set of moves, we count what the
 * detectors saw. This gives us recall (did we catch the moves?) and false positives
 * (did we see moves that weren't done?) per detector and per stance.
 */
import type { Detection, DetectionType } from '@/recognition/spike/detectors';
import type { Side } from '@/recognition/spike/features';

export type Stance = 'facing' | 'angled';

export interface GuidedTestDef {
  readonly id: string;
  readonly title: string;
  readonly instructions: string;
  readonly durationS: number;
  /** What the player is asked to do. `null` = do nothing (false-positive test). */
  readonly target: {
    readonly move: 'punch' | 'kick-low' | 'kick-high' | 'block' | 'walk-forward' | 'walk-back';
    readonly side: Side | 'both';
    readonly count: number;
  } | null;
  readonly stance?: Stance;
  readonly needsFullBody?: boolean;
}

export const GUIDED_TESTS: readonly GuidedTestDef[] = [
  {
    id: 'idle',
    title: 'Stand and fidget (no moves)',
    instructions:
      'Stand in your fight stance with fists up for 30 s. Move naturally: talk, scratch your head, shift your weight, adjust your hair, bounce lightly. Do NOT punch, kick or block.',
    durationS: 30,
    target: null,
    needsFullBody: true,
  },
  {
    id: 'punch-right-facing',
    title: 'Right punches, facing the camera',
    instructions:
      'Face the camera squarely. Throw 10 straight RIGHT-hand punches toward the camera, returning to guard between each one.',
    durationS: 25,
    target: { move: 'punch', side: 'right', count: 10 },
    stance: 'facing',
  },
  {
    id: 'punch-left-facing',
    title: 'Left punches, facing the camera',
    instructions:
      'Face the camera squarely. Throw 10 straight LEFT-hand punches toward the camera, returning to guard between each one.',
    durationS: 25,
    target: { move: 'punch', side: 'left', count: 10 },
    stance: 'facing',
  },
  {
    id: 'punch-right-angled',
    title: 'Right punches, angled stance',
    instructions:
      'Turn about 45° (left foot forward, like a boxer). Throw 10 straight RIGHT-hand punches toward the camera, back to guard each time.',
    durationS: 25,
    target: { move: 'punch', side: 'right', count: 10 },
    stance: 'angled',
  },
  {
    id: 'punch-left-angled',
    title: 'Left punches, angled stance',
    instructions:
      'Turn about 45° (left foot forward). Throw 10 straight LEFT-hand punches (jabs) toward the camera, back to guard each time.',
    durationS: 25,
    target: { move: 'punch', side: 'left', count: 10 },
    stance: 'angled',
  },
  {
    id: 'kick-low-right',
    title: 'Low kicks, right leg',
    instructions:
      'Whole body in view. Do 5 low RIGHT-leg kicks (knee height), putting the foot down between each.',
    durationS: 25,
    target: { move: 'kick-low', side: 'right', count: 5 },
    needsFullBody: true,
  },
  {
    id: 'kick-low-left',
    title: 'Low kicks, left leg',
    instructions:
      'Whole body in view. Do 5 low LEFT-leg kicks (knee height), foot down between each.',
    durationS: 25,
    target: { move: 'kick-low', side: 'left', count: 5 },
    needsFullBody: true,
  },
  {
    id: 'kick-high-right',
    title: 'High kicks, right leg (only if comfortable)',
    instructions:
      'Whole body in view, clear space around you. Do 5 RIGHT-leg kicks to hip height or higher. Skip this if it is not comfortable.',
    durationS: 25,
    target: { move: 'kick-high', side: 'right', count: 5 },
    needsFullBody: true,
  },
  {
    id: 'block',
    title: 'Blocks',
    instructions:
      'Block 5 times: bring both fists together in front of your face for about 1 s, then drop back to your normal stance.',
    durationS: 25,
    target: { move: 'block', side: 'both', count: 5 },
  },
  {
    id: 'walk-forward',
    title: 'Walk forward (step toward your opponent)',
    instructions:
      'Your fighter faces right. 4 times: step half a step to your RIGHT, stay there 2 s, then step back to where you started and wait 2 s.',
    durationS: 30,
    target: { move: 'walk-forward', side: 'both', count: 4 },
    needsFullBody: true,
  },
  {
    id: 'walk-back',
    title: 'Walk back (step away)',
    instructions:
      '4 times: step half a step to your LEFT, stay there 2 s, then step back to where you started and wait 2 s.',
    durationS: 30,
    target: { move: 'walk-back', side: 'both', count: 4 },
    needsFullBody: true,
  },
];

export interface TestScore {
  readonly testId: string;
  readonly stance: Stance | null;
  readonly actual: number;
  readonly durationS: number;
  /** Detections counted for each detector type and side, e.g. "punch-3d:right". */
  readonly counts: Readonly<Record<string, number>>;
  /** Correct detections / actual moves, per detector variant (punch: 3d and 2d). */
  readonly recall: Readonly<Record<string, number>>;
  /** Detections that don't match the target (wrong move or wrong side). Block ends excluded. */
  readonly falsePositives: Readonly<Record<string, number>>;
  readonly falsePositivesPerMin: Readonly<Record<string, number>>;
  /** Onset-to-detection times of correct detections, ms. */
  readonly onsetToDetectMs: Readonly<Record<string, readonly number[]>>;
}

const key = (d: Detection): string => `${d.type}:${d.side}`;

/** Which detector types count as "correct" for a target move. One entry per variant. */
function variantsFor(move: NonNullable<GuidedTestDef['target']>['move']): DetectionType[] {
  switch (move) {
    case 'punch':
      return ['punch-3d', 'punch-2d'];
    case 'kick-low':
    case 'kick-high':
      return [move];
    case 'block':
      return ['block-start'];
    case 'walk-forward':
      return ['walk-forward-start'];
    case 'walk-back':
      return ['walk-back-start'];
  }
}

/** Scores one guided test run against what the player actually did (`actual` moves). */
export function scoreTest(
  def: GuidedTestDef,
  detections: readonly Detection[],
  actual: number,
  durationS: number,
): TestScore {
  const counts: Record<string, number> = {};
  for (const d of detections) counts[key(d)] = (counts[key(d)] ?? 0) + 1;

  const recall: Record<string, number> = {};
  const fp: Record<string, number> = {};
  const onset: Record<string, number[]> = {};
  const target = def.target;
  const variants = target ? variantsFor(target.move) : [];

  for (const variant of variants) {
    const correct = detections.filter(
      (d) => d.type === variant && (target?.side === 'both' || d.side === target?.side),
    );
    // Cap at 1: extra detections beyond the actual moves are counted as false positives.
    recall[variant] = actual > 0 ? Math.min(1, correct.length / actual) : 0;
    const extra = Math.max(0, correct.length - actual);
    if (extra > 0) fp[`${variant}:extra`] = extra;
    onset[variant] = correct.map((d) => d.t - d.onsetT);
  }

  for (const d of detections) {
    if (d.type === 'block-end' || d.type === 'walk-stop') continue;
    const isTarget =
      target !== null &&
      variants.includes(d.type) &&
      (target.side === 'both' || d.side === target.side);
    if (!isTarget) {
      // A wrong detection is a false positive for its own detector family.
      const family = d.type.startsWith('punch')
        ? d.type
        : d.type.startsWith('kick')
          ? 'kick'
          : d.type.startsWith('walk')
            ? 'walk'
            : 'block';
      fp[family] = (fp[family] ?? 0) + 1;
    }
  }

  const perMin: Record<string, number> = {};
  for (const [k, v] of Object.entries(fp)) perMin[k] = durationS > 0 ? (v * 60) / durationS : 0;

  return {
    testId: def.id,
    stance: def.stance ?? null,
    actual,
    durationS,
    counts,
    recall,
    falsePositives: fp,
    falsePositivesPerMin: perMin,
    onsetToDetectMs: onset,
  };
}
