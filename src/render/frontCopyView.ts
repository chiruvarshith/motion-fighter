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

export class FrontCopyView {
  private readonly g: Phaser.GameObjects.Graphics;
  private readonly label: Phaser.GameObjects.Text;
  /** Displayed points (screen px), eased toward the latest sample for smooth 60 fps motion. */
  private shown: { x: number; y: number; v: number }[] = [];
  private scale: number | null = null;
  private centerX: number | null = null;
  private floorY: number | null = null;
  private flash: { side: 'left' | 'right'; until: number } | null = null;

  constructor(
    scene: Phaser.Scene,
    private readonly box: Box,
    /** Camera width / height. */
    public aspect = 16 / 9,
  ) {
    this.g = scene.add.graphics().setDepth(25);
    this.label = scene.add
      .text(box.x + 10, box.y + 8, 'YOU (front copy)', {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '13px',
        color: '#8a8794',
      })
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
    if (pose === undefined) return;
    g.fillStyle(0x15151d, 0.82);
    g.fillRoundedRect(b.x, b.y, b.w, b.h, 10);
    g.lineStyle(1, 0x2a2a36, 1);
    g.strokeRoundedRect(b.x, b.y, b.w, b.h, 10);
    if (!pose) {
      this.label.setText('YOU (front copy) · no body seen');
      this.shown = [];
      return;
    }
    this.label.setText('YOU (front copy)');
    const img = pose.image;
    const at = (i: number): Point => img[i] ?? { x: 0.5, y: 0.5, z: 0, v: 0 };

    // Mirror x (like a mirror), correct for aspect ratio, normalise by a slow torso length.
    const px = (p: Point): number => (1 - p.x) * this.aspect;
    const ls = at(POSE.leftShoulder);
    const rs = at(POSE.rightShoulder);
    const lh = at(POSE.leftHip);
    const rh = at(POSE.rightHip);
    const torso = Math.hypot(
      (px(ls) + px(rs) - px(lh) - px(rh)) / 2,
      (ls.y + rs.y - lh.y - rh.y) / 2,
    );
    const slow = 1 - Math.exp(-dtMs / 600);
    const targetScale = (b.h * 0.27) / Math.max(torso, 0.05);
    this.scale = this.scale === null ? targetScale : this.scale + (targetScale - this.scale) * slow;
    const hipX = (px(lh) + px(rh)) / 2;
    this.centerX = this.centerX === null ? hipX : this.centerX + (hipX - this.centerX) * slow;
    const la = at(POSE.leftAnkle);
    const ra = at(POSE.rightAnkle);
    const ankleY =
      la.v > VIS && ra.v > VIS ? Math.max(la.y, ra.y) : (lh.y + rh.y) / 2 + torso * 1.6;
    this.floorY = this.floorY === null ? ankleY : this.floorY + (ankleY - this.floorY) * slow * 0.5;

    const s = this.scale;
    const ease = 1 - Math.exp(-dtMs / 28);
    const next = img.map((p, i) => {
      const tx = b.x + b.w / 2 + (px(p) - this.centerX!) * s;
      const ty = b.y + b.h - 18 + (p.y - this.floorY!) * s;
      const old = this.shown[i];
      return old && p.v > VIS && old.v > VIS
        ? { x: old.x + (tx - old.x) * ease, y: old.y + (ty - old.y) * ease, v: p.v }
        : { x: tx, y: ty, v: p.v };
    });
    this.shown = next;

    // Clip to the panel.
    const inBox = (q: { x: number; y: number }): boolean =>
      q.x > b.x + 4 && q.x < b.x + b.w - 4 && q.y > b.y + 4 && q.y < b.y + b.h - 4;
    // Sizes relative to the drawn torso height, so the figure reads like a body, not a blob.
    const limbW = Math.max(5, b.h * 0.27 * 0.12);
    for (const [ai, bi, side] of BONES) {
      const a = next[ai];
      const c = next[bi];
      if (!a || !c || a.v < VIS || c.v < VIS || !inBox(a) || !inBox(c)) continue;
      g.lineStyle(limbW + 3, OUTLINE, 1);
      g.lineBetween(a.x, a.y, c.x, c.y);
      g.lineStyle(limbW, side === 'right' ? 0xb9b5ac : BODY, 1);
      g.lineBetween(a.x, a.y, c.x, c.y);
    }
    const nose = next[POSE.nose];
    if (nose && nose.v > VIS && inBox(nose)) {
      g.fillStyle(OUTLINE, 1);
      g.fillCircle(nose.x, nose.y, limbW * 1.9 + 2);
      g.fillStyle(BODY, 1);
      g.fillCircle(nose.x, nose.y, limbW * 1.9);
    }
    for (const side of ['left', 'right'] as const) {
      const w = next[side === 'left' ? POSE.leftWrist : POSE.rightWrist];
      if (!w || w.v < VIS || !inBox(w)) continue;
      const lit = this.flash?.side === side && now < this.flash.until;
      if (lit) {
        g.fillStyle(0xffffff, 0.35);
        g.fillCircle(w.x, w.y, limbW * 2.6);
      }
      g.fillStyle(OUTLINE, 1);
      g.fillCircle(w.x, w.y, limbW * 1.15 + 2);
      g.fillStyle(SIDE_COLORS[side], 1);
      g.fillCircle(w.x, w.y, limbW * 1.15);
    }
  }
}
