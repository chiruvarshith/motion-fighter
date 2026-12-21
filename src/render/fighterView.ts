/**
 * Draws the placeholder fighter. Blends, per bone and per frame:
 *   mirrored player pose (L2, cosmetic) → authored action clip (L1) → damped display pose.
 * The sim state decides *what* happens; this only decides how it looks.
 */
import type Phaser from 'phaser';
import type { FighterState } from '@/core/combat/training';
import { BONES, GUARD_POSE, lerpAngle, type MirrorResult, type SidePose } from '@/input/mirror';
import { actionClip } from './actionClips';
import { PX_PER_UNIT, toScreen } from './arenaView';
import { groundedHipHeight, RIG, solveRig, type RigJoints, type Vec2 } from './rig';

const COLORS = {
  near: 0xeae6dc,
  far: 0x8f8b84,
  torso: 0xd9d4c8,
  glove: 0xf97316,
  gloveFar: 0xb4530f,
  outline: 0x0b0b10,
};

export class FighterView {
  private readonly g: Phaser.GameObjects.Graphics;
  private display: SidePose = { ...GUARD_POSE };
  private hipHeight = groundedHipHeight(GUARD_POSE);
  private joints: RigJoints | null = null;
  /** How strongly the mirrored pose is used when no clip is playing (0..1). */
  mirrorStrength = 1;

  constructor(scene: Phaser.Scene) {
    this.g = scene.add.graphics().setDepth(10);
  }

  /** Latest joint positions in arena units (for effects such as hit sparks). */
  get rig(): RigJoints | null {
    return this.joints;
  }

  update(f: FighterState, mirror: MirrorResult | null, dtMs: number): void {
    const clip = actionClip(f);
    const target: SidePose = { ...GUARD_POSE };
    for (const bone of BONES) {
      const mirrored = mirror
        ? lerpAngle(GUARD_POSE[bone], mirror.pose[bone], this.mirrorStrength)
        : GUARD_POSE[bone];
      const w = clip?.weight[bone] ?? 0;
      const authored = clip?.pose[bone];
      target[bone] = authored === undefined ? mirrored : lerpAngle(mirrored, authored, w);
      // Clips are crisp; mirroring is smoothed a little more to hide tracking noise.
      const rate = w > 0.5 ? 45 : 18;
      const k = 1 - Math.exp((-rate * dtMs) / 1000);
      this.display[bone] = lerpAngle(this.display[bone], target[bone], k);
    }
    const hipTarget = groundedHipHeight(this.display);
    this.hipHeight += (hipTarget - this.hipHeight) * (1 - Math.exp((-20 * dtMs) / 1000));
    this.joints = solveRig(this.display, { x: f.x, y: this.hipHeight }, f.facing);
    this.draw(this.joints);
  }

  private limb(a: Vec2, b: Vec2, width: number, color: number): void {
    const pa = toScreen(a.x, a.y);
    const pb = toScreen(b.x, b.y);
    const w = width * PX_PER_UNIT;
    this.g.lineStyle(w + 4, COLORS.outline, 1);
    this.g.lineBetween(pa.x, pa.y, pb.x, pb.y);
    this.g.lineStyle(w, color, 1);
    this.g.lineBetween(pa.x, pa.y, pb.x, pb.y);
    this.g.fillStyle(color, 1);
    this.g.fillCircle(pa.x, pa.y, w / 2);
    this.g.fillCircle(pb.x, pb.y, w / 2);
  }

  private dot(p: Vec2, r: number, color: number): void {
    const s = toScreen(p.x, p.y);
    this.g.fillStyle(COLORS.outline, 1);
    this.g.fillCircle(s.x, s.y, r * PX_PER_UNIT + 2);
    this.g.fillStyle(color, 1);
    this.g.fillCircle(s.x, s.y, r * PX_PER_UNIT);
  }

  private draw(j: RigJoints): void {
    const g = this.g;
    g.clear();
    // Shadow
    const shadow = toScreen(j.hips.x, 0);
    g.fillStyle(0x000000, 0.35);
    g.fillEllipse(shadow.x, shadow.y + 4, 0.75 * PX_PER_UNIT, 0.09 * PX_PER_UNIT);

    // Far side first.
    this.limb(j.hipR, j.kneeR, 0.12, COLORS.far);
    this.limb(j.kneeR, j.footR, 0.1, COLORS.far);
    this.limb(j.shoulderR, j.elbowR, 0.085, COLORS.far);
    this.limb(j.elbowR, j.fistR, 0.075, COLORS.far);
    this.dot(j.fistR, 0.065, COLORS.gloveFar);

    // Body.
    this.limb(j.hips, j.chest, 0.24, COLORS.torso);
    this.dot(j.head, RIG.headRadius, COLORS.near);

    // Near side.
    this.limb(j.hipL, j.kneeL, 0.13, COLORS.near);
    this.limb(j.kneeL, j.footL, 0.11, COLORS.near);
    this.limb(j.shoulderL, j.elbowL, 0.09, COLORS.near);
    this.limb(j.elbowL, j.fistL, 0.08, COLORS.near);
    this.dot(j.fistL, 0.07, COLORS.glove);
  }
}

/** Training dummy on a post: wobbles and flashes when hit, slumps on KO. */
export class DummyView {
  private readonly g: Phaser.GameObjects.Graphics;
  private wobble = 0;

  constructor(scene: Phaser.Scene) {
    this.g = scene.add.graphics().setDepth(9);
  }

  update(
    d: { x: number; hp: number; maxHp: number; hitstun: number; koTimer: number },
    dtMs: number,
  ): void {
    const g = this.g;
    g.clear();
    if (d.hitstun > 0) this.wobble = Math.sin(d.hitstun * 0.9) * (d.hitstun / 14) * 0.25;
    else this.wobble *= Math.exp((-8 * dtMs) / 1000);
    const lean = d.koTimer > 0 ? 0.35 : this.wobble;

    const base = toScreen(d.x, 0);
    g.fillStyle(0x000000, 0.35);
    g.fillEllipse(base.x, base.y + 4, 0.7 * PX_PER_UNIT, 0.09 * PX_PER_UNIT);
    g.fillStyle(0x3b2a1a, 1);
    g.fillRect(
      base.x - 0.28 * PX_PER_UNIT,
      base.y - 0.06 * PX_PER_UNIT,
      0.56 * PX_PER_UNIT,
      0.06 * PX_PER_UNIT,
    );

    const flash = d.hitstun > 9;
    const body = flash ? 0xffffff : d.koTimer > 0 ? 0x5a4632 : 0x8b5a2b;
    const pivot = toScreen(d.x, 0.15);
    const top = {
      x: pivot.x + Math.sin(lean) * 1.45 * PX_PER_UNIT,
      y: pivot.y - Math.cos(lean) * 1.45 * PX_PER_UNIT,
    };
    g.lineStyle(0.1 * PX_PER_UNIT, 0x3b2a1a, 1);
    g.lineBetween(pivot.x, pivot.y, top.x, top.y);
    const bodyMid = {
      x: pivot.x + Math.sin(lean) * 0.95 * PX_PER_UNIT,
      y: pivot.y - Math.cos(lean) * 0.95 * PX_PER_UNIT,
    };
    g.fillStyle(0x0b0b10, 1);
    g.fillEllipse(bodyMid.x, bodyMid.y, 0.48 * PX_PER_UNIT, 0.9 * PX_PER_UNIT);
    g.fillStyle(body, 1);
    g.fillEllipse(bodyMid.x, bodyMid.y, 0.44 * PX_PER_UNIT, 0.86 * PX_PER_UNIT);
    g.fillStyle(0x0b0b10, 1);
    g.fillCircle(top.x, top.y, 0.15 * PX_PER_UNIT);
    g.fillStyle(body, 1);
    g.fillCircle(top.x, top.y, 0.13 * PX_PER_UNIT);

    // HP bar
    const w = 1.0 * PX_PER_UNIT;
    const barY = toScreen(d.x, 1.85).y;
    g.fillStyle(0x22222c, 1);
    g.fillRect(base.x - w / 2, barY, w, 10);
    g.fillStyle(d.hp / d.maxHp > 0.3 ? 0x4ade80 : 0xf87171, 1);
    g.fillRect(base.x - w / 2, barY, (w * d.hp) / d.maxHp, 10);
  }
}
