import { HAND_BONES, POSE, POSE_BONES } from '@/tracking/landmarks';
import type { Point, TrackingSample } from '@/tracking/types';

const ARM_POINTS = {
  left: [POSE.leftShoulder, POSE.leftElbow, POSE.leftWrist],
  right: [POSE.rightShoulder, POSE.rightElbow, POSE.rightWrist],
} as const;
const LEG_POINTS = {
  left: [POSE.leftHip, POSE.leftKnee, POSE.leftAnkle],
  right: [POSE.rightHip, POSE.rightKnee, POSE.rightAnkle],
} as const;

export interface OverlayHighlights {
  /** Limbs to flash, e.g. "arm:right", "leg:left", "guard". */
  readonly limbs: ReadonlySet<string>;
}

function colorFor(v: number): string {
  if (v > 0.8) return '#4ade80';
  if (v > 0.5) return '#facc15';
  return '#f87171';
}

/** Draws the skeleton (and hands) for one sample. The canvas is mirrored by CSS. */
export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  sample: TrackingSample | null,
  hi: OverlayHighlights,
): void {
  const { width: w, height: h } = ctx.canvas;
  ctx.clearRect(0, 0, w, h);
  if (!sample?.pose) return;
  const pts = sample.pose.image;
  const at = (i: number): Point | undefined => pts[i];
  const px = (p: Point): [number, number] => [p.x * w, p.y * h];
  const scale = w / 640;

  ctx.lineCap = 'round';
  for (const [a, b] of POSE_BONES) {
    const pa = at(a);
    const pb = at(b);
    if (!pa || !pb) continue;
    ctx.strokeStyle = colorFor(Math.min(pa.v, pb.v));
    ctx.globalAlpha = Math.max(0.25, Math.min(pa.v, pb.v));
    ctx.lineWidth = 4 * scale;
    ctx.beginPath();
    ctx.moveTo(...px(pa));
    ctx.lineTo(...px(pb));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  const flash = (ids: readonly number[], color: string): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 12 * scale;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ids.forEach((id, i) => {
      const p = at(id);
      if (!p) return;
      if (i === 0) ctx.moveTo(...px(p));
      else ctx.lineTo(...px(p));
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
  };
  for (const side of ['left', 'right'] as const) {
    if (hi.limbs.has(`arm:${side}`)) flash(ARM_POINTS[side], '#f97316');
    if (hi.limbs.has(`leg:${side}`)) flash(LEG_POINTS[side], '#a855f7');
  }
  if (hi.limbs.has('guard')) {
    flash(ARM_POINTS.left, '#38bdf8');
    flash(ARM_POINTS.right, '#38bdf8');
  }

  for (const p of pts.slice(0, 33)) {
    ctx.fillStyle = colorFor(p.v);
    ctx.beginPath();
    ctx.arc(p.x * w, p.y * h, 3.5 * scale, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const hand of sample.hands) {
    ctx.strokeStyle = hand.handedness === 'Left' ? '#e879f9' : '#22d3ee';
    ctx.lineWidth = 2 * scale;
    for (const [a, b] of HAND_BONES) {
      const pa = hand.image[a];
      const pb = hand.image[b];
      if (!pa || !pb) continue;
      ctx.beginPath();
      ctx.moveTo(...px(pa));
      ctx.lineTo(...px(pb));
      ctx.stroke();
    }
  }
}
