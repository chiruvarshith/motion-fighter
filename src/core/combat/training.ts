/**
 * Training arena sim: one fighter and a dummy. Deterministic, fixed-tick, no Phaser/DOM.
 * The renderer reads the state; effects (sparks, shake) come from the returned events.
 */
import { MOVES, totalFrames, type MoveData, type MoveId } from './moves';

export type Walk = 'forward' | 'back' | 'stand';

export type ActionCommand =
  | { readonly type: 'punch'; readonly side: 'left' | 'right' }
  | { readonly type: 'kick'; readonly side: 'left' | 'right'; readonly height: 'low' | 'high' };

/** Everything the fighter wants to do this tick (from motion, keyboard or AI). */
export interface TickInput {
  readonly walk: Walk;
  readonly blocking: boolean;
  /** New actions this tick (usually zero or one). */
  readonly actions: readonly ActionCommand[];
}

export interface ActionState {
  readonly move: MoveData;
  /** Frames since the move started. */
  frame: number;
  hasHit: boolean;
}

export interface FighterState {
  x: number;
  /** +1 faces right, -1 faces left. */
  readonly facing: 1 | -1;
  walk: -1 | 0 | 1;
  /** Advances while walking, for the walk-cycle animation. */
  walkPhase: number;
  blocking: boolean;
  action: ActionState | null;
  /** Buffered action waiting for the current one to finish (input leniency). */
  buffered: { command: ActionCommand; age: number } | null;
}

export interface DummyState {
  x: number;
  hp: number;
  readonly maxHp: number;
  /** Frames left of the hit reaction. */
  hitstun: number;
  /** Frames left of the KO pause before the dummy resets. */
  koTimer: number;
}

export interface TrainingState {
  tick: number;
  readonly fighter: FighterState;
  readonly dummy: DummyState;
}

export type TrainingEvent =
  | { readonly type: 'action-start'; readonly move: MoveId }
  | { readonly type: 'hit'; readonly move: MoveId; readonly damage: number; readonly ko: boolean }
  | { readonly type: 'whiff'; readonly move: MoveId };

export const ARENA = {
  left: -3.6,
  right: 3.6,
  /** Radius of each body for spacing and reach. */
  bodyRadius: 0.28,
  /** Closest the fighter can get to the dummy (centre to centre). */
  minGap: 0.62,
  walkSpeed: 0.035,
  backSpeed: 0.028,
  hitstunFrames: 14,
  koFrames: 90,
  /** Frames an action press is remembered while the fighter is busy. */
  bufferFrames: 8,
} as const;

export function createTraining(): TrainingState {
  return {
    tick: 0,
    fighter: {
      x: -1.6,
      facing: 1,
      walk: 0,
      walkPhase: 0,
      blocking: false,
      action: null,
      buffered: null,
    },
    dummy: { x: 0.9, hp: 100, maxHp: 100, hitstun: 0, koTimer: 0 },
  };
}

export function moveFor(cmd: ActionCommand): MoveData {
  return cmd.type === 'punch'
    ? MOVES[`punch-${cmd.side}`]
    : MOVES[`kick-${cmd.height}-${cmd.side}`];
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Advances the sim by one tick. Mutates `state`, returns what happened. */
export function stepTraining(state: TrainingState, input: TickInput): TrainingEvent[] {
  const events: TrainingEvent[] = [];
  const f = state.fighter;
  const d = state.dummy;
  state.tick++;

  // --- actions: newest command wins the buffer
  const newest = input.actions[input.actions.length - 1];
  if (newest) f.buffered = { command: newest, age: 0 };
  else if (f.buffered && ++f.buffered.age > ARENA.bufferFrames) f.buffered = null;

  if (f.action) {
    f.action.frame++;
    if (f.action.frame >= totalFrames(f.action.move)) {
      if (!f.action.hasHit) events.push({ type: 'whiff', move: f.action.move.id });
      f.action = null;
    }
  }
  if (!f.action && f.buffered) {
    const move = moveFor(f.buffered.command);
    f.action = { move, frame: 0, hasHit: false };
    f.buffered = null;
    events.push({ type: 'action-start', move: move.id });
  }

  // --- blocking and walking only while not attacking
  f.blocking = !f.action && input.blocking;
  const canWalk = !f.action && !f.blocking;
  f.walk = canWalk ? (input.walk === 'forward' ? 1 : input.walk === 'back' ? -1 : 0) : 0;
  let dx = f.walk === 1 ? ARENA.walkSpeed : f.walk === -1 ? -ARENA.backSpeed : 0;
  if (f.action && f.action.frame < f.action.move.startup) {
    dx += f.action.move.lunge / f.action.move.startup;
  }
  if (f.walk !== 0) f.walkPhase += f.walk;
  f.x += dx * f.facing;

  // --- spacing: can't walk through the dummy or out of the arena
  const maxX = d.x - ARENA.minGap;
  f.x = clamp(f.x, ARENA.left, maxX);

  // --- hits
  const a = f.action;
  if (a && !a.hasHit && d.koTimer === 0) {
    const activeStart = a.move.startup;
    if (a.frame >= activeStart && a.frame < activeStart + a.move.active) {
      const reach = f.x + f.facing * (ARENA.bodyRadius + a.move.range);
      if (reach >= d.x - ARENA.bodyRadius) {
        a.hasHit = true;
        d.hp = Math.max(0, d.hp - a.move.damage);
        d.hitstun = ARENA.hitstunFrames;
        d.x = clamp(d.x + a.move.knockback * f.facing, ARENA.left + 1, ARENA.right);
        const ko = d.hp === 0;
        if (ko) d.koTimer = ARENA.koFrames;
        events.push({ type: 'hit', move: a.move.id, damage: a.move.damage, ko });
      }
    }
  }

  // --- dummy recovery: drifts back to its spot, resets after a KO
  if (d.hitstun > 0) d.hitstun--;
  else d.x += (0.9 - d.x) * 0.02;
  if (d.koTimer > 0 && --d.koTimer === 0) d.hp = d.maxHp;

  return events;
}
