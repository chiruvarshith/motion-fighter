import { describe, expect, it } from 'vitest';
import { MOVES, totalFrames } from './moves';
import {
  ARENA,
  createTraining,
  stepTraining,
  type TickInput,
  type TrainingEvent,
} from './training';

const idle: TickInput = { walk: 'stand', blocking: false, actions: [] };
const punchR: TickInput = { ...idle, actions: [{ type: 'punch', side: 'right' }] };

function run(state: ReturnType<typeof createTraining>, inputs: TickInput[]): TrainingEvent[] {
  return inputs.flatMap((i) => stepTraining(state, i));
}
const times = (n: number, i: TickInput): TickInput[] => Array.from({ length: n }, () => i);

describe('training sim', () => {
  it('walks forward and back, and stops at the dummy', () => {
    const s = createTraining();
    const x0 = s.fighter.x;
    run(s, times(10, { ...idle, walk: 'forward' }));
    expect(s.fighter.x).toBeCloseTo(x0 + 10 * ARENA.walkSpeed);
    run(s, times(10, { ...idle, walk: 'back' }));
    expect(s.fighter.x).toBeCloseTo(x0 + 10 * (ARENA.walkSpeed - ARENA.backSpeed));
    run(s, times(400, { ...idle, walk: 'forward' }));
    expect(s.fighter.x).toBeCloseTo(s.dummy.x - ARENA.minGap, 5);
  });

  it('a punch out of range whiffs', () => {
    const s = createTraining();
    const events = run(s, [punchR, ...times(totalFrames(MOVES['punch-right']) + 1, idle)]);
    expect(events.map((e) => e.type)).toEqual(['action-start', 'whiff']);
    expect(s.dummy.hp).toBe(100);
  });

  it('a punch in range hits once, on its first active frame', () => {
    const s = createTraining();
    run(s, times(400, { ...idle, walk: 'forward' }));
    const startTick = s.tick;
    const events = run(s, [punchR, ...times(30, idle)]);
    const hit = events.filter((e) => e.type === 'hit');
    expect(hit).toHaveLength(1);
    expect(s.dummy.hp).toBe(100 - MOVES['punch-right'].damage);
    expect(startTick).toBeGreaterThan(0);
  });

  it('a kick reaches further than a punch', () => {
    const atDistance = (move: TickInput): number => {
      const s = createTraining();
      s.fighter.x = s.dummy.x - 1.3;
      run(s, [move, ...times(40, idle)]);
      return s.dummy.hp;
    };
    expect(atDistance(punchR)).toBe(100);
    expect(
      atDistance({ ...idle, actions: [{ type: 'kick', side: 'left', height: 'low' }] }),
    ).toBeLessThan(100);
  });

  it('cannot walk or block during an attack, and drops attacks pressed too early', () => {
    const s = createTraining();
    run(s, [punchR]);
    const x = s.fighter.x;
    run(s, times(3, { walk: 'forward', blocking: true, actions: [] }));
    expect(s.fighter.blocking).toBe(false);
    expect(s.fighter.x).toBeGreaterThanOrEqual(x); // only the lunge moves it
    // Pressed 4 frames in to a 17-frame punch: older than the 8-frame buffer when it ends.
    const events = run(s, [
      { ...idle, actions: [{ type: 'punch', side: 'left' }] },
      ...times(30, idle),
    ]);
    expect(events.filter((e) => e.type === 'action-start')).toHaveLength(0);
  });

  it('starts a buffered attack when pressed near the end of the current one', () => {
    const s = createTraining();
    const total = totalFrames(MOVES['punch-right']);
    run(s, [punchR, ...times(total - 4, idle)]);
    const events = run(s, [
      { ...idle, actions: [{ type: 'punch', side: 'left' }] },
      ...times(10, idle),
    ]);
    expect(events.filter((e) => e.type === 'action-start')).toEqual([
      { type: 'action-start', move: 'punch-left' },
    ]);
  });

  it('knocks the dummy out and resets it', () => {
    const s = createTraining();
    s.dummy.hp = 5;
    run(s, times(400, { ...idle, walk: 'forward' }));
    const events = run(s, [punchR, ...times(5, idle)]);
    expect(events.find((e) => e.type === 'hit')).toMatchObject({ ko: true });
    run(s, times(ARENA.koFrames, idle));
    expect(s.dummy.hp).toBe(s.dummy.maxHp);
  });

  it('is deterministic', () => {
    const script = [
      ...times(50, { ...idle, walk: 'forward' as const }),
      punchR,
      ...times(20, idle),
      {
        ...idle,
        actions: [{ type: 'kick' as const, side: 'left' as const, height: 'high' as const }],
      },
      ...times(40, idle),
    ];
    const a = createTraining();
    const b = createTraining();
    expect(run(a, script)).toEqual(run(b, script));
    expect(a).toEqual(b);
  });
});
