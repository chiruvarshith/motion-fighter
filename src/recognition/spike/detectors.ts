/**
 * M1 spike detectors: rough, rule-based, deliberately easy to read. Their job is to
 * answer "can we detect these moves reliably at all, and how fast?". Every threshold
 * lives in SPIKE_THRESHOLDS so the lab can tune it live.
 */
import { SIDES, type FeatureFrame, type Side } from './features';

export type DetectionType =
  'punch-3d' | 'punch-2d' | 'kick-low' | 'kick-high' | 'block-start' | 'block-end';

export interface Detection {
  readonly type: DetectionType;
  readonly side: Side | 'both';
  /** When the detector fired. */
  readonly t: number;
  /** Best estimate of when the player started the move. */
  readonly onsetT: number;
}

export const SPIKE_THRESHOLDS = {
  punch3d: {
    /** Elbow must have been bent below this (guard) shortly before the punch. */
    bentDeg: 110,
    /** Fires once the elbow opens past this. */
    extendedDeg: 150,
    /** Peak wrist speed needed, m/s. */
    minSpeed: 1.2,
    /** Bent-to-extended must happen within this window. */
    windowMs: 350,
    /** Elbow must bend back below this before the same arm can punch again. */
    rearmDeg: 125,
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
  private readonly punch3d: Record<Side, ExtensionDetector>;
  private readonly punch2d: Record<Side, ExtensionDetector>;
  private readonly kicks: Record<Side, KickDetector>;
  private readonly block: BlockDetector;

  constructor(thresholds: SpikeThresholds = structuredClone(SPIKE_THRESHOLDS)) {
    this.thresholds = thresholds;
    const th = (): SpikeThresholds => this.thresholds;
    const make3d = (side: Side): ExtensionDetector =>
      new ExtensionDetector('punch-3d', side, () => {
        const p = th().punch3d;
        return {
          low: p.bentDeg,
          high: p.extendedDeg,
          minSpeed: p.minSpeed,
          windowMs: p.windowMs,
          rearm: p.rearmDeg,
          cooldownMs: th().cooldownMs,
        };
      });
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
    this.punch3d = { left: make3d('left'), right: make3d('right') };
    this.punch2d = { left: make2d('left'), right: make2d('right') };
    this.kicks = { left: new KickDetector('left', th), right: new KickDetector('right', th) };
    this.block = new BlockDetector(th);
  }

  get blocking(): boolean {
    return this.block.blocking;
  }

  update(f: FeatureFrame): Detection[] {
    const out: Detection[] = [];
    const push = (d: Detection | null): void => {
      if (d) out.push(d);
    };
    for (const side of SIDES) {
      const arm = f.arms[side];
      const valid = arm.visible && arm.wristAboveHip;
      push(this.punch3d[side].update(f.t, arm.elbowAngle3d, arm.wristSpeed3d, valid));
      push(this.punch2d[side].update(f.t, arm.reach2d, arm.wristSpeed2d, valid));
      push(this.kicks[side].update(f));
    }
    push(this.block.update(f));
    return out;
  }
}
