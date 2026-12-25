/** The phase 2 hard cases (plan: docs/sign/PLAN.md, phase 2). */
export interface SignTestDef {
  readonly id: string;
  readonly title: string;
  readonly instruction: string;
  readonly durationMs: number;
  /** Also measure how much the tracked hand shakes while it should be still. */
  readonly still?: boolean;
}

export const COUNTDOWN_MS = 3000;

export const SIGN_TESTS: readonly SignTestDef[] = [
  {
    id: 'still',
    title: 'Hands still',
    instruction: 'Hold both hands up in front of your chest, fingers open, and keep them still.',
    durationMs: 8000,
    still: true,
  },
  {
    id: 'alphabet',
    title: 'Fast fingerspelling',
    instruction:
      'Fingerspell A to Z with your main hand as fast as you comfortably can. Repeat until the time is up.',
    durationMs: 15000,
  },
  {
    id: 'cross',
    title: 'Hands crossing',
    instruction: 'Pass one hand in front of the other, back and forth, and overlap them.',
    durationMs: 10000,
  },
  {
    id: 'touch',
    title: 'Touching face and chest',
    instruction: 'Touch your chin, cheek, forehead and chest with either hand, at signing speed.',
    durationMs: 10000,
  },
  {
    id: 'free',
    title: 'Natural signing',
    instruction:
      'Sign naturally at normal conversation speed: any signs or sentences you know, with both hands.',
    durationMs: 20000,
  },
];

export const TOTAL_TEST_MS = SIGN_TESTS.reduce((a, t) => a + t.durationMs + COUNTDOWN_MS, 0);
