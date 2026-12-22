/**
 * M1 spike detectors: rough, rule-based, deliberately easy to read. Their job is to
 * answer "can we detect these moves reliably at all, and how fast?". Every threshold
 * lives in SPIKE_THRESHOLDS so the lab can tune it live.
 */
import { SIDES, type FeatureFrame, type Side } from './features';
import { DEFAULT_MOVEMENT, MovementDetector } from './movement';

export type DetectionType =
  | 'punch-3d'
  | 'punch-2d'
  | 'kick-low'
  | 'kick-high'
  | 'block-start'
  | 'block-end'
  | 'walk-forward-start'
  | 'walk-back-start'
  | 'walk-stop';

export interface Detection {
  readonly type: DetectionType;
  readonly side: Side | 'both';
  /** When the detector fired. */
  readonly t: number;
  /** Best estimate of when the player started the move. */
  readonly onsetT: number;
  /** Detector-specific strength (punches: peak outward wrist speed, m/s). */
  readonly strength?: number;
}

export const SPIKE_THRESHOLDS = {
  punch3d: {
    // Trigger A (reach): the fist travels from guard to far out, fast.
    /** Fist must have been this close (fraction of arm length) shortly before: guard. */
    retractedReach: 0.7,
    /** Fires once the fist is this far out... */
    extendedReach: 0.82,
    /** ...with the elbow at least this straight (degrees; both triggers). */
    minElbowDeg: 135,
    /** Peak speed of the fist moving away from the shoulder, m/s. */
    minSpeed: 1.0,
    /** Frames that must be moving outward fast (half the threshold or more): rejects one-frame jitter. */
    minFastFrames: 2,
    // Trigger B (elbow snap): robust when depth is squashed (punch straight at the camera,
    // where MediaPipe reports the arm much shorter and slower than it is).
    /** The elbow must have been bent at least this much (degrees) shortly before... */
    bentElbowDeg: 110,
    /** ...and straighten this fast at its peak (degrees per second)... */
    minElbowSpeed: 300,
    /** ...while the fist moves away from the shoulder by at least this (fraction of arm). */
    minReachGain: 0.08,
    /** Guard-to-extended must happen within this window (both triggers). */
    windowMs: 400,
    /** Before the same arm can punch again: fist back closer than this, or elbow bent below rearmElbowDeg. */
    rearmReach: 0.72,
    rearmElbowDeg: 120,
    /** After one arm punches, ignore the other arm for this long (body twist moves it too). */
    otherArmSuppressMs: 200,
  },
  punch2d: {
    /** Shoulder-to-wrist distance in shoulder widths. */
    retractedReach: 0.9,
    extendedReach: 1.35,
    /** Shoulder widths per second. */
    minSpeed: 3.5,
    windowMs: 350,
    rearmReach: 1.05,
  },
  kick: {
    /** Ankle raised above the standing ankle, in torso lengths. */
    minLift: 0.35,
    /** Torso lengths per second. */
    minRiseSpeed: 1.2,
    /** Rearm when the foot comes back down below this lift. */
    rearmLift: 0.15,
    /** Onset: when the lift first passed this. */
    onsetLift: 0.08,
  },
  block: {
    holdMs: 150,
    releaseMs: 120,
  },
  movement: { ...DEFAULT_MOVEMENT },
  /** Refractory time after any detection from the same detector. */
  cooldownMs: 250,
};

export type SpikeThresholds = typeof SPIKE_THRESHOLDS;

interface Sample {
  t: number;
  value: number;
  speed: number;
}

/** Keeps samples from the last `ms` milliseconds. */
class Window {
  readonly items: Sample[] = [];
  constructor(private readonly ms: () => number) {}
  push(s: Sample): void {
    this.items.push(s);
    const cutoff = s.t - this.ms();
    while (this.items.length > 0 && (this.items[0]?.t ?? 0) < cutoff) this.items.shift();
  }
  clear(): void {
    this.items.length = 0;
  }
}

/**
 * Generic "extension" detector: a value goes from below `low` to above `high` within a
 * window, with enough speed. Used for both the 3D elbow-angle and 2D reach punches.
 */
class ExtensionDetector {
  private readonly win: Window;
  private armed = true;
  private lastFire = -Infinity;

  constructor(
    private readonly type: DetectionType,
    private readonly side: Side,
    private readonly params: () => {
      low: number;
      high: number;
      minSpeed: number;
      windowMs: number;
      rearm: number;
      cooldownMs: number;
    },
  ) {
    this.win = new Window(() => this.params().windowMs);
  }

  update(t: number, value: number, speed: number, valid: boolean): Detection | null {
    const p = this.params();
    if (!valid || Number.isNaN(value)) {
      this.win.clear();
      return null;
    }
    this.win.push({ t, value, speed });
    if (!this.armed) {
      if (value < p.rearm) this.armed = true;
      return null;
    }
    if (value < p.high || t - this.lastFire < p.cooldownMs) return null;

    const items = this.win.items;
    let lowIdx = -1;
    for (let i = items.length - 1; i >= 0; i--) {
      if ((items[i]?.value ?? Infinity) < p.low) {
        lowIdx = i;
        break;
      }
    }
    if (lowIdx < 0) return null;
    const moving = items.slice(lowIdx);
    const peak = Math.max(...moving.map((s) => s.speed));
    if (peak < p.minSpeed) return null;

    // Onset: first sample after the last "bent" sample where speed passed half the threshold.
    const onset = moving.find((s) => s.speed >= p.minSpeed / 2) ?? moving[0];
    this.armed = false;
    this.lastFire = t;
    return { type: this.type, side: this.side, t, onsetT: onset?.t ?? t };
  }
}

interface ReachSample {
  t: number;
  reach: number;
  radial: number;
  elbow: number;
  /** Elbow straightening speed since the previous sample, degrees per second. */
  elbowSpeed: number;
}

/** A punch-like movement that didn't count, and the main reason (shown to the player). */
export interface PunchMiss {
  readonly side: Side;
  readonly t: number;
  readonly reason: string;
}

interface Attempt {
  start: number;
  peakElbow: number;
  peakElbowSpeed: number;
  peakSpeed: number;
  gain: number;
  low: boolean;
}

/**
 * Punch v3. Fires when the arm extends quickly from a guard, ending at chest height or
 * above with the elbow nearly straight, by either trigger:
 *   A. reach: the fist travels from close to the shoulder to far out, fast; or
 *   B. elbow snap: the elbow straightens fast while the fist moves away from the shoulder.
 * B matters for punches straight at the camera, whose depth MediaPipe squashes.
 * Bringing a hand up to the face bends the elbow and shortens the reach, so neither fires.
 */
class PunchDetector {
  private readonly samples: ReachSample[] = [];
  private armed = true;
  private lastFire = -Infinity;
  /** A started extension that hasn't fired yet: tracked to explain misses. */
  private attempt: Attempt | null = null;
  miss: PunchMiss | null = null;

  constructor(
    private readonly side: Side,
    private readonly th: () => SpikeThresholds,
  ) {}

  update(f: FeatureFrame): Detection | null {
    const p = this.th().punch3d;
    const arm = f.arms[this.side];
    if (!arm.visible || !arm.wristAboveHip || Number.isNaN(arm.reach3d)) {
      if (this.attempt && arm.wristAboveHip) this.endAttempt(f.t, 'arm unclear to the camera');
      else this.attempt = null;
      this.samples.length = 0;
      return null;
    }
    const prev = this.samples[this.samples.length - 1];
    const dt = prev ? (f.t - prev.t) / 1000 : 0;
    const elbowSpeed = prev && dt > 0 ? (arm.elbowAngle3d - prev.elbow) / dt : 0;
    this.samples.push({
      t: f.t,
      reach: arm.reach3d,
      radial: arm.radialSpeed3d,
      elbow: arm.elbowAngle3d,
      elbowSpeed,
    });
    while (this.samples.length > 0 && (this.samples[0]?.t ?? 0) < f.t - p.windowMs) {
      this.samples.shift();
    }

    if (!this.armed) {
      if (arm.reach3d < p.rearmReach || arm.elbowAngle3d < p.rearmElbowDeg) this.armed = true;
      return null;
    }
    this.trackAttempt(f, arm.wristAtChestOrAbove);

    if (
      arm.elbowAngle3d < p.minElbowDeg ||
      !arm.wristAtChestOrAbove ||
      f.t - this.lastFire < this.th().cooldownMs
    ) {
      return null;
    }
    const fired = this.triggerReach(arm.reach3d) ?? this.triggerElbow(arm.reach3d);
    if (!fired) return null;
    this.armed = false;
    this.lastFire = f.t;
    this.attempt = null;
    return {
      type: 'punch-3d',
      side: this.side,
      t: f.t,
      onsetT: fired.onset,
      strength: fired.strength,
    };
  }

  /** Trigger A: guard → far out, moving away from the shoulder fast. */
  private triggerReach(reach: number): { onset: number; strength: number } | null {
    const p = this.th().punch3d;
    if (reach < p.extendedReach) return null;
    let lowIdx = -1;
    for (let i = this.samples.length - 1; i >= 0; i--) {
      if ((this.samples[i]?.reach ?? Infinity) <= p.retractedReach) {
        lowIdx = i;
        break;
      }
    }
    if (lowIdx < 0) return null;
    const moving = this.samples.slice(lowIdx + 1);
    const peak = Math.max(0, ...moving.map((s) => s.radial));
    const fastFrames = moving.filter((s) => s.radial >= p.minSpeed / 2).length;
    if (peak < p.minSpeed || fastFrames < p.minFastFrames) return null;
    const onset = moving.find((s) => s.radial >= p.minSpeed / 2) ?? moving[0];
    return { onset: onset?.t ?? 0, strength: peak / p.minSpeed };
  }

  /** Trigger B: bent elbow → straight, fast, with the fist moving outward. */
  private triggerElbow(reach: number): { onset: number; strength: number } | null {
    const p = this.th().punch3d;
    let bentIdx = -1;
    for (let i = this.samples.length - 1; i >= 0; i--) {
      if ((this.samples[i]?.elbow ?? Infinity) <= p.bentElbowDeg) {
        bentIdx = i;
        break;
      }
    }
    const bent = this.samples[bentIdx];
    if (!bent || reach - bent.reach < p.minReachGain) return null;
    const moving = this.samples.slice(bentIdx + 1);
    const peak = Math.max(0, ...moving.map((s) => s.elbowSpeed));
    const fastFrames = moving.filter((s) => s.elbowSpeed >= p.minElbowSpeed / 2).length;
    if (peak < p.minElbowSpeed || fastFrames < p.minFastFrames) return null;
    const onset = moving.find((s) => s.elbowSpeed >= p.minElbowSpeed / 2) ?? moving[0];
    return { onset: onset?.t ?? bent.t, strength: peak / p.minElbowSpeed };
  }

  /** Follows an arm extension that hasn't fired, so a miss can say why. */
  private trackAttempt(f: FeatureFrame, high: boolean): void {
    const p = this.th().punch3d;
    const cur = this.samples[this.samples.length - 1];
    const first = this.samples[0];
    if (!cur || !first) return;
    if (!this.attempt) {
      // Starts when the arm is clearly extending (elbow opening or fist moving out).
      if (cur.elbowSpeed > p.minElbowSpeed / 3 || cur.radial > p.minSpeed / 3) {
        this.attempt = {
          start: f.t,
          peakElbow: cur.elbow,
          peakElbowSpeed: cur.elbowSpeed,
          peakSpeed: cur.radial,
          gain: 0,
          low: !high,
        };
      }
      return;
    }
    const a = this.attempt;
    a.peakElbow = Math.max(a.peakElbow, cur.elbow);
    a.peakElbowSpeed = Math.max(a.peakElbowSpeed, cur.elbowSpeed);
    a.peakSpeed = Math.max(a.peakSpeed, cur.radial);
    a.gain = Math.max(a.gain, cur.reach - first.reach);
    a.low = a.low && !high;
    const retracting = cur.elbow < a.peakElbow - 15 || cur.radial < -p.minSpeed / 3;
    if (retracting || f.t - a.start > p.windowMs + 150) {
      // Small movements (adjusting the guard) aren't worth reporting.
      if (a.peakElbow >= p.bentElbowDeg + 10 || a.gain >= p.minReachGain) this.endAttempt(f.t);
      else this.attempt = null;
    }
  }

  private endAttempt(t: number, forced?: string): void {
    const a = this.attempt;
    this.attempt = null;
    if (!a) return;
    const p = this.th().punch3d;
    let reason = forced;
    if (!reason) {
      if (a.low) reason = 'too low: punch at chest height or above';
      else if (a.peakElbow < p.minElbowDeg)
        reason = `arm not straight enough (${Math.round(a.peakElbow)}°, needs ${p.minElbowDeg}°)`;
      else if (a.peakElbowSpeed < p.minElbowSpeed && a.peakSpeed < p.minSpeed)
        reason = 'too slow: snap it out faster';
      else if (a.gain < p.minReachGain) reason = 'fist didn’t move forward enough';
      else reason = 'start from your guard (elbow bent)';
    }
    this.miss = { side: this.side, t, reason };
  }
}

/**
 * Kick: the ankle rises fast above the standing ankle. Fires "high" the moment the foot
 * reaches hip height; otherwise fires "low" at the top of the lift (when rising stops).
 */
class KickDetector {
  private armed = true;
  private rising = false;
  private onsetT: number | null = null;
  private lastFire = -Infinity;
  constructor(
    private readonly side: Side,
    private readonly th: () => SpikeThresholds,
  ) {}

  update(f: FeatureFrame): Detection | null {
    const k = this.th().kick;
    const leg = f.legs[this.side];
    if (!leg.visible) return null;
    if (!this.armed) {
      if (leg.lift < k.rearmLift) {
        this.armed = true;
        this.onsetT = null;
      }
      return null;
    }
    if (leg.lift < k.onsetLift) {
      this.onsetT = null;
      this.rising = false;
      return null;
    }
    this.onsetT ??= f.t;

    if (!this.rising) {
      if (
        leg.lift >= k.minLift &&
        leg.riseSpeed >= k.minRiseSpeed &&
        f.t - this.lastFire >= this.th().cooldownMs
      ) {
        this.rising = true;
      } else {
        return null;
      }
    }
    // Rising and fast enough: decide the level.
    if (leg.aboveHip) return this.fire('kick-high', f.t);
    if (leg.riseSpeed < k.minRiseSpeed * 0.3) return this.fire('kick-low', f.t);
    return null;
  }

  private fire(type: 'kick-low' | 'kick-high', t: number): Detection {
    this.armed = false;
    this.rising = false;
    this.lastFire = t;
    return { type, side: this.side, t, onsetT: this.onsetT ?? t };
  }
}

class BlockDetector {
  private active = false;
  private since: number | null = null;
  private lostSince: number | null = null;

  constructor(private readonly th: () => SpikeThresholds) {}

  update(f: FeatureFrame): Detection | null {
    const b = this.th().block;
    if (!this.active) {
      if (!f.guardPose) {
        this.since = null;
        return null;
      }
      this.since ??= f.t;
      if (f.t - this.since >= b.holdMs) {
        this.active = true;
        this.lostSince = null;
        return { type: 'block-start', side: 'both', t: f.t, onsetT: this.since };
      }
      return null;
    }
    if (f.guardPose) {
      this.lostSince = null;
      return null;
    }
    this.lostSince ??= f.t;
    if (f.t - this.lostSince >= b.releaseMs) {
      this.active = false;
      this.since = null;
      return { type: 'block-end', side: 'both', t: f.t, onsetT: this.lostSince };
    }
    return null;
  }

  get blocking(): boolean {
    return this.active;
  }
}

/** All spike detectors together. Feed it FeatureFrames, get detections back. */
export class SpikeRecognizer {
  thresholds: SpikeThresholds;
  private readonly punch3d: Record<Side, PunchDetector>;
  private lastPunch: { side: Side; t: number } | null = null;
  private readonly punch2d: Record<Side, ExtensionDetector>;
  private readonly kicks: Record<Side, KickDetector>;
  private readonly block: BlockDetector;
  readonly movement = new MovementDetector();

  constructor(thresholds: SpikeThresholds = structuredClone(SPIKE_THRESHOLDS)) {
    this.thresholds = thresholds;
    const th = (): SpikeThresholds => this.thresholds;
    const make2d = (side: Side): ExtensionDetector =>
      new ExtensionDetector('punch-2d', side, () => {
        const p = th().punch2d;
        return {
          low: p.retractedReach,
          high: p.extendedReach,
          minSpeed: p.minSpeed,
          windowMs: p.windowMs,
          rearm: p.rearmReach,
          cooldownMs: th().cooldownMs,
        };
      });
    this.punch3d = { left: new PunchDetector('left', th), right: new PunchDetector('right', th) };
    this.punch2d = { left: make2d('left'), right: make2d('right') };
    this.kicks = { left: new KickDetector('left', th), right: new KickDetector('right', th) };
    this.block = new BlockDetector(th);
  }

  /** Punch-like movements that didn't count since the last call, with the reason. */
  takeMisses(): PunchMiss[] {
    const out: PunchMiss[] = [];
    for (const side of SIDES) {
      const m = this.punch3d[side].miss;
      if (m) out.push(m);
      this.punch3d[side].miss = null;
    }
    return out;
  }

  get blocking(): boolean {
    return this.block.blocking;
  }

  update(f: FeatureFrame): Detection[] {
    const out: Detection[] = [];
    const push = (d: Detection | null): void => {
      if (d) out.push(d);
    };
    // Punches: both arms are evaluated every frame (to keep their state current), then
    // arbitrated: one punch per frame (the stronger), and the other arm is ignored briefly
    // after a punch, because twisting the body moves the guard hand too.
    const candidates: Detection[] = [];
    for (const side of SIDES) {
      const d = this.punch3d[side].update(f);
      if (d) candidates.push(d);
    }
    const best = candidates.sort((a, b) => (b.strength ?? 0) - (a.strength ?? 0))[0];
    const suppressMs = this.thresholds.punch3d.otherArmSuppressMs;
    if (
      best &&
      !(this.lastPunch && this.lastPunch.side !== best.side && f.t - this.lastPunch.t < suppressMs)
    ) {
      out.push(best);
      this.lastPunch = { side: best.side as Side, t: f.t };
    }

    for (const side of SIDES) {
      const arm = f.arms[side];
      const valid = arm.visible && arm.wristAboveHip;
      push(this.punch2d[side].update(f.t, arm.reach2d, arm.wristSpeed2d, valid));
      push(this.kicks[side].update(f));
    }
    push(this.block.update(f));
    this.movement.params = this.thresholds.movement;
    push(this.movement.update(f));
    return out;
  }
}
