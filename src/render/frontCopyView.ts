/**
 * Front copy: a mirror-image stick figure drawn straight from the camera's 2D landmarks.
 * No front-to-side conversion, so it shows exactly what the tracker sees (your tracking
 * quality at a glance). Gloves: orange = your left hand, blue = your right hand.
 */
import type Phaser from 'phaser';
import { POSE } from '@/tracking/landmarks';
import type { Point, PoseData } from '@/tracking/types';

export const SIDE_COLORS = {
  left: 0xf97316,
  right: 0x38bdf8,
} as const;

const BODY = 0xeae6dc;
const OUTLINE = 0x0b0b10;
const VIS = 0.5;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const BONES: readonly (readonly [number, number, 'left' | 'right' | 'body'])[] = [
  [POSE.leftShoulder, POSE.rightShoulder, 'body'],
  [POSE.leftHip, POSE.rightHip, 'body'],
  [POSE.leftShoulder, POSE.leftHip, 'body'],
  [POSE.rightShoulder, POSE.rightHip, 'body'],
  [POSE.leftHip, POSE.leftKnee, 'left'],
  [POSE.leftKnee, POSE.leftAnkle, 'left'],
  [POSE.rightHip, POSE.rightKnee, 'right'],
  [POSE.rightKnee, POSE.rightAnkle, 'right'],
  [POSE.leftShoulder, POSE.leftElbow, 'left'],
  [POSE.leftElbow, POSE.leftWrist, 'left'],
  [POSE.rightShoulder, POSE.rightElbow, 'right'],
  [POSE.rightElbow, POSE.rightWrist, 'right'],
];

/** Points below this confidence aren't drawn; between it and VIS they're drawn faded. */
const MIN_VIS = 0.15;
/** Typical torso height in shoulder widths, when the hips are out of view. */
const TORSO_PER_SHOULDER_WIDTH = 1.45;

const fade = (v: number): number => {
  const t = Math.min(1, Math.max(0, (v - MIN_VIS) / (VIS + 0.1 - MIN_VIS)));
  return 0.25 + 0.75 * t;
};

export class FrontCopyView {
  private readonly g: Phaser.GameObjects.Graphics;
  private readonly label: Phaser.GameObjects.Text;
  private readonly hint: Phaser.GameObjects.Text;
  /** Displayed points (screen px), eased toward the latest sample for smooth 60 fps motion. */
  private shown: { x: number; y: number; v: number }[] = [];
  private scale: number | null = null;
  private centerX: number | null = null;
  /** Screen y = image y × scale + offset; eased so switching anchors doesn't jump. */
  private offsetY: number | null = null;
  private flash: { side: 'left' | 'right'; until: number } | null = null;
  /** Time the legs have been out of view, for the step-back hint. */
  private legsMissingMs = 0;

  constructor(
    scene: Phaser.Scene,
    private readonly box: Box,
    /** Camera width / height. */
    public aspect = 16 / 9,
  ) {
    this.g = scene.add.graphics().setDepth(25);
    const clip = scene.make.graphics({}, false);
    clip.fillStyle(0xffffff);
    clip.fillRect(box.x + 2, box.y + 2, box.w - 4, box.h - 4);
    this.g.setMask(clip.createGeometryMask());
    const font = { fontFamily: 'system-ui, sans-serif', fontSize: '13px', color: '#8a8794' };
    this.label = scene.add.text(box.x + 10, box.y + 8, 'YOU (front copy)', font).setDepth(26);
    this.hint = scene.add
      .text(box.x + box.w / 2, box.y + box.h - 10, '', {
        ...font,
        color: '#fbbf24',
        align: 'center',
        wordWrap: { width: box.w - 16 },
      })
      .setOrigin(0.5, 1)
      .setDepth(26);
  }

  /** Glow the glove of the hand that just threw a recognised punch. */
  flashHand(side: 'left' | 'right', now: number): void {
    this.flash = { side, until: now + 300 };
  }

  /** `pose` undefined = camera off (panel hidden); null = camera on but no body seen. */
  update(pose: PoseData | null | undefined, dtMs: number, now: number): void {
    const g = this.g;
    const b = this.box;
    g.clear();
    this.label.setVisible(pose !== undefined);
    this.hint.setVisible(pose !== undefined);
    if (pose === undefined) return;
    g.fillStyle(0x15151d, 0.82);
    g.fillRoundedRect(b.x, b.y, b.w, b.h, 10);
    g.lineStyle(1, 0x2a2a36, 1);
    g.strokeRoundedRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1, 10);
    if (!pose) {
      this.label.setText('YOU (front copy) · no body seen');
      this.hint.setText('Stand in front of the camera');
      this.shown = [];
      return;
    }
    this.label.setText('YOU (front copy)');
    const img = pose.image;
    const at = (i: number): Point => img[i] ?? { x: 0.5, y: 0.5, z: 0, v: 0 };
    const seen = (...ps: Point[]): boolean => ps.every((p) => p.v >= VIS);

    // Mirror x (like a mirror) and correct for the aspect ratio.
    const px = (p: Point): number => (1 - p.x) * this.aspect;
    const ls = at(POSE.leftShoulder);
    const rs = at(POSE.rightShoulder);
    const lh = at(POSE.leftHip);
    const rh = at(POSE.rightHip);
    const la = at(POSE.leftAnkle);
    const ra = at(POSE.rightAnkle);
    const hipsSeen = seen(lh, rh);
    const legsSeen = hipsSeen && seen(la, ra);
    const sx = (px(ls) + px(rs)) / 2;
    const sy = (ls.y + rs.y) / 2;
    const shoulderWidth = Math.hypot(px(ls) - px(rs), ls.y - rs.y);
    const torso = hipsSeen
      ? Math.hypot(sx - (px(lh) + px(rh)) / 2, sy - (lh.y + rh.y) / 2)
      : shoulderWidth * TORSO_PER_SHOULDER_WIDTH;

    // Scale so the torso is ~27 % of the panel; anchor by the feet when they're in view,
    // otherwise by the shoulders, so a close-up still fits instead of being pushed off.
    const slow = 1 - Math.exp(-dtMs / 500);
    const targetScale = (b.h * 0.27) / Math.max(torso, 0.03);
    this.scale = this.scale === null ? targetScale : this.scale + (targetScale - this.scale) * slow;
    const s = this.scale;
    this.centerX = this.centerX === null ? sx : this.centerX + (sx - this.centerX) * slow;
    const targetOffset = legsSeen
      ? b.y + b.h - 26 - Math.max(la.y, ra.y) * s
      : b.y + b.h * 0.3 - sy * s;
    this.offsetY =
      this.offsetY === null ? targetOffset : this.offsetY + (targetOffset - this.offsetY) * slow;

    const ease = 1 - Math.exp(-dtMs / 28);
    const next = img.map((p, i) => {
      const tx = b.x + b.w / 2 + (px(p) - this.centerX!) * s;
      const ty = p.y * s + this.offsetY!;
      const old = this.shown[i];
      return old && p.v >= MIN_VIS && old.v >= MIN_VIS
        ? { x: old.x + (tx - old.x) * ease, y: old.y + (ty - old.y) * ease, v: p.v }
        : { x: tx, y: ty, v: p.v };
    });
    this.shown = next;

    // Sizes relative to the drawn torso height, so the figure reads like a body, not a blob.
    const limbW = Math.max(5, b.h * 0.27 * 0.12);
    for (const [ai, bi, side] of BONES) {
      const a = next[ai];
      const c = next[bi];
      if (!a || !c || a.v < MIN_VIS || c.v < MIN_VIS) continue;
      const alpha = fade(Math.min(a.v, c.v));
      g.lineStyle(limbW + 3, OUTLINE, alpha);
      g.lineBetween(a.x, a.y, c.x, c.y);
      g.lineStyle(limbW, side === 'right' ? 0xb9b5ac : BODY, alpha);
      g.lineBetween(a.x, a.y, c.x, c.y);
    }
    const nose = next[POSE.nose];
    if (nose && nose.v >= MIN_VIS) {
      g.fillStyle(OUTLINE, fade(nose.v));
      g.fillCircle(nose.x, nose.y, limbW * 1.9 + 2);
      g.fillStyle(BODY, fade(nose.v));
      g.fillCircle(nose.x, nose.y, limbW * 1.9);
    }
    for (const side of ['left', 'right'] as const) {
      const w = next[side === 'left' ? POSE.leftWrist : POSE.rightWrist];
      if (!w || w.v < MIN_VIS) continue;
      const lit = this.flash?.side === side && now < this.flash.until;
      if (lit) {
        g.fillStyle(0xffffff, 0.35);
        g.fillCircle(w.x, w.y, limbW * 2.6);
      }
      g.fillStyle(OUTLINE, fade(w.v));
      g.fillCircle(w.x, w.y, limbW * 1.15 + 2);
      g.fillStyle(SIDE_COLORS[side], fade(w.v));
      g.fillCircle(w.x, w.y, limbW * 1.15);
    }

    // Kicks, crouches and steps need the whole body; say so instead of failing silently.
    this.legsMissingMs = legsSeen ? 0 : this.legsMissingMs + dtMs;
    this.hint.setText(
      this.legsMissingMs > 800
        ? hipsSeen
          ? 'Step back: your feet are out of view'
          : 'Step back: only your upper body is in view'
        : '',
    );
  }
}
