/**
 * Walking forward/back by stepping sideways (plan §4.2, D3).
 *
 * The player faces the camera; the fighter faces sideways on screen. Stepping toward the
 * opponent's side of the screen (as seen in the mirrored view) walks forward, stepping
 * away walks back, standing in the centre stops. Uses the hips, so leaning the upper body
 * (later: dodges) doesn't move the fighter.
 */
import type { Detection } from './detectors';
import type { FeatureFrame } from './features';

export interface MovementParams {
  /** Inside this distance from centre (shoulder widths) the fighter stands still. */
  readonly deadZone: number;
  /** Beyond this the fighter walks. The gap to deadZone stops flicker at the edge. */
  readonly walkZone: number;
  /** The step must be held this long before walking starts (ignores weight shifts). */
  readonly holdMs: number;
  /** Standing spot is set automatically once the hips stay this still... */
  readonly settleMs: number;
  /** ...within this distance (shoulder widths). */
  readonly settleRange: number;
}

export const DEFAULT_MOVEMENT: MovementParams = {
  deadZone: 0.35,
  walkZone: 0.6,
  holdMs: 120,
  settleMs: 700,
  settleRange: 0.15,
};

export type MoveState = 'stand' | 'forward' | 'back';

export class MovementDetector {
  /** Hip centre x in the raw (unmirrored) camera image, 0..1. */
  private center: number | null = null;
  private state: MoveState = 'stand';
  private pending: { state: MoveState; since: number } | null = null;
  /** While looking for the standing spot: where the hips started being still. */
  private settling: { x: number; since: number } | null = null;
  /** Latest offset from centre in shoulder widths; positive = toward screen right. */
  offset = 0;
  /** Which way the player's fighter faces on screen; forward = that direction. */
  facing: 'right' | 'left' = 'right';

  constructor(public params: MovementParams = DEFAULT_MOVEMENT) {}

  get current(): MoveState {
    return this.state;
  }

  get hasCenter(): boolean {
    return this.center !== null;
  }

  /** Use the player's current position as the standing spot. */
  recenter(): void {
    this.center = null;
    this.settling = null;
    this.state = 'stand';
    this.pending = null;
    this.offset = 0;
  }

  update(f: FeatureFrame): Detection | null {
    if (!f.hipsVisible) return null;
    if (this.center === null) {
      // Wait until the player stands still, so walking into view doesn't set a wrong spot.
      const p = this.params;
      if (!this.settling || Math.abs(f.hipX - this.settling.x) / f.shoulderWidth > p.settleRange) {
        this.settling = { x: f.hipX, since: f.t };
      } else if (f.t - this.settling.since >= p.settleMs) {
        this.center = f.hipX;
        this.settling = null;
      }
      return null;
    }
    // Raw image x grows to the camera's right = the player's left. The screen shows a
    // mirror image, so stepping to your right moves you toward screen right.
    this.offset = -(f.hipX - this.center) / f.shoulderWidth;
    const toward = this.facing === 'right' ? this.offset : -this.offset;
    const p = this.params;

    let want: MoveState = this.state;
    if (this.state === 'stand') {
      if (toward > p.walkZone) want = 'forward';
      else if (toward < -p.walkZone) want = 'back';
    } else if (Math.abs(toward) < p.deadZone) {
      want = 'stand';
    } else if (this.state === 'forward' && toward < -p.walkZone) {
      want = 'back';
    } else if (this.state === 'back' && toward > p.walkZone) {
      want = 'forward';
    }

    if (want === this.state) {
      this.pending = null;
      return null;
    }
    if (this.pending?.state !== want) this.pending = { state: want, since: f.t };
    // Stopping is immediate-ish (half the hold) so the fighter doesn't drift.
    const hold = want === 'stand' ? p.holdMs / 2 : p.holdMs;
    if (f.t - this.pending.since < hold) return null;

    const onsetT = this.pending.since;
    this.state = want;
    this.pending = null;
    const type =
      want === 'forward' ? 'walk-forward-start' : want === 'back' ? 'walk-back-start' : 'walk-stop';
    return { type, side: 'both', t: f.t, onsetT };
  }
}
