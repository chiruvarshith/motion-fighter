/**
 * Move data (plan §6.2). Frames are sim ticks at 60 Hz. Distances are arena units
 * (roughly metres). Tuning lives here, not in logic.
 */
export type Side = 'left' | 'right';
export type HitLevel = 'high' | 'mid' | 'low';

export type MoveId =
  | 'punch-left'
  | 'punch-right'
  | 'kick-low-left'
  | 'kick-low-right'
  | 'kick-high-left'
  | 'kick-high-right';

export interface MoveData {
  readonly id: MoveId;
  /** Frames before the hit can land. Short, because recognition already took ~100 ms. */
  readonly startup: number;
  /** Frames the hit can land in. */
  readonly active: number;
  /** Frames to recover afterwards (can't act). */
  readonly recovery: number;
  /** How far past the attacker's body the hit reaches. */
  readonly range: number;
  readonly damage: number;
  readonly level: HitLevel;
  /** Pushback applied to the target on hit. */
  readonly knockback: number;
  /** Small step forward during the move (auto-lunge, plan §6.5). */
  readonly lunge: number;
}

const punch = (side: Side): MoveData => ({
  id: `punch-${side}`,
  startup: 4,
  active: 3,
  recovery: 10,
  range: 0.62,
  damage: 5,
  level: 'high',
  knockback: 0.12,
  lunge: 0.08,
});

const kick = (side: Side, height: 'low' | 'high'): MoveData => ({
  id: `kick-${height}-${side}`,
  startup: height === 'low' ? 6 : 8,
  active: 3,
  recovery: height === 'low' ? 14 : 18,
  range: height === 'low' ? 0.85 : 0.8,
  damage: height === 'low' ? 7 : 10,
  level: height === 'low' ? 'low' : 'high',
  knockback: height === 'low' ? 0.15 : 0.25,
  lunge: 0.05,
});

export const MOVES: Readonly<Record<MoveId, MoveData>> = {
  'punch-left': punch('left'),
  'punch-right': punch('right'),
  'kick-low-left': kick('left', 'low'),
  'kick-low-right': kick('right', 'low'),
  'kick-high-left': kick('left', 'high'),
  'kick-high-right': kick('right', 'high'),
};

export const totalFrames = (m: MoveData): number => m.startup + m.active + m.recovery;
