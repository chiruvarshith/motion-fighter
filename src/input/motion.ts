/**
 * Motion control for the game: camera → tracking worker → smoothing → detectors → commands,
 * plus the posture signals (crouch, hop, lean, hand height) the fighter follows. Defaults from benchmark #1
 * (full model, Web Worker, GPU, no hands).
 */
import type { ActionCommand, TickInput } from '@/core/combat/training';
import { SpikeRecognizer, type Detection } from '@/recognition/spike/detectors';
import { FeatureExtractor } from '@/recognition/spike/features';
import { CameraError, onVideoFrames, startCamera, type CameraHandle } from '@/tracking/camera';
import { defaultWasmBaseUrl } from '@/tracking/models';
import { PoseFilter } from '@/tracking/poseFilter';
import { createTracker, type Tracker } from '@/tracking/tracker';
import type { TrackingSample } from '@/tracking/types';
import { RollingStat } from '@/util/stats';
import { PostureReader, type Posture } from './posture';

export type MotionPhase = 'off' | 'starting' | 'loading' | 'tracking' | 'error';

export interface MotionStatus {
  readonly phase: MotionPhase;
  readonly message: string;
}

export interface LoggedDetection {
  readonly label: string;
  /** Approximate move-start → game-knows time, ms. */
  readonly latencyMs: number;
  readonly at: number;
  /** A punch-like movement that didn't count; `label` then says why. */
  readonly miss?: boolean;
}

const LABELS: Partial<Record<Detection['type'], string>> = {
  'punch-3d': 'punch',
  'kick-low': 'low kick',
  'kick-high': 'high kick',
  'block-start': 'block',
  'walk-forward-start': 'walk forward',
  'walk-back-start': 'walk back',
  'walk-stop': 'stop',
};

export class MotionInput {
  readonly video: HTMLVideoElement = document.createElement('video');
  status: MotionStatus = { phase: 'off', message: 'Camera off' };
  /** Latest posture (cosmetic: drives the side fighter's look, never actions). */
  posture: Posture | null = null;
  /** Called with every raw (unsmoothed) result, for recording. */
  onSample: ((s: TrackingSample) => void) | null = null;
  /** Called with every detection, for recording and effects. */
  onDetection: ((d: Detection) => void) | null = null;
  /** Latest smoothed tracking sample (for the camera thumbnail overlay). */
  latest: TrackingSample | null = null;
  readonly log: LoggedDetection[] = [];
  onStatus: ((s: MotionStatus) => void) | null = null;

  readonly recognizer = new SpikeRecognizer();
  private readonly features = new FeatureExtractor();
  private readonly filter = new PoseFilter();
  readonly postureReader = new PostureReader();
  private lastPoseT = 0;
  private readonly fps = new RollingStat(3000);
  private readonly seen = new RollingStat(3000);
  private readonly latency = new RollingStat(3000);
  private camera: CameraHandle | null = null;
  private tracker: Tracker | null = null;
  private stopFrames: (() => void) | null = null;
  private pending: ActionCommand[] = [];

  get trackingFps(): number {
    return this.fps.rate(performance.now());
  }

  /** Fraction of recent frames with a body in view (0..1). */
  get bodySeen(): number {
    const v = this.seen.mean();
    return Number.isFinite(v) ? v : 0;
  }

  async start(): Promise<void> {
    if (this.status.phase === 'tracking' || this.status.phase === 'loading') return;
    this.setStatus('starting', 'Starting camera…');
    try {
      this.camera = await startCamera(this.video, { width: 1280, height: 720, frameRate: 30 });
    } catch (err) {
      this.setStatus('error', err instanceof CameraError ? err.message : String(err));
      return;
    }
    this.setStatus('loading', 'Loading body tracking (first time: ~10 MB)…');
    const tracker = createTracker({
      mode: 'worker',
      model: 'full',
      delegate: 'GPU',
      hands: 'off',
      wasmBaseUrl: defaultWasmBaseUrl(),
    });
    tracker.onResult = (s) => this.onResult(s);
    tracker.onError = (m) => this.setStatus('error', `Tracking error: ${m}`);
    try {
      await tracker.init();
    } catch (err) {
      tracker.dispose();
      this.setStatus('error', `Could not start tracking: ${String(err)}`);
      return;
    }
    this.tracker = tracker;
    if (this.video.videoWidth > 0) {
      this.postureReader.aspect = this.video.videoWidth / this.video.videoHeight;
    }
    this.stopFrames = onVideoFrames(this.video, (frameId, captureTimeMs) => {
      if (this.video.readyState >= 2) tracker.submit(this.video, frameId, captureTimeMs);
    });
    this.setStatus('tracking', 'Tracking');
  }

  stop(): void {
    this.stopFrames?.();
    this.tracker?.dispose();
    this.camera?.stop();
    this.stopFrames = null;
    this.tracker = null;
    this.camera = null;
    this.posture = null;
    this.setStatus('off', 'Camera off');
  }

  /** Use where the player stands now as the "stand still" spot for walking. */
  recenter(): void {
    this.recognizer.movement.recenter();
  }

  /** Current movement/block state plus actions detected since the last poll. */
  poll(): TickInput {
    const actions = this.pending;
    this.pending = [];
    const m = this.recognizer.movement.current;
    return {
      walk: m === 'forward' ? 'forward' : m === 'back' ? 'back' : 'stand',
      blocking: this.recognizer.blocking,
      actions,
    };
  }

  private setStatus(phase: MotionPhase, message: string): void {
    this.status = { phase, message };
    this.onStatus?.(this.status);
  }

  private onResult(s: TrackingSample): void {
    const now = s.resultTimeMs;
    this.fps.add(now, 1);
    this.seen.add(now, s.pose ? 1 : 0);
    this.latency.add(now, now - s.captureTimeMs);
    this.onSample?.(s);
    if (!s.pose) {
      this.latest = s;
      this.posture = null;
      return;
    }
    const pose = this.filter.apply(s.captureTimeMs, s.pose);
    this.latest = { ...s, pose };
    const dt = this.lastPoseT ? Math.min(200, s.captureTimeMs - this.lastPoseT) : 33;
    this.lastPoseT = s.captureTimeMs;
    this.posture = this.postureReader.read(pose, dt);
    const f = this.features.update(s.captureTimeMs, pose);
    if (!f) return;
    const p = this.posture;
    this.posture = {
      ...p,
      reachL: f.arms.left.visible ? f.arms.left.reach3d : p.reachL,
      reachR: f.arms.right.visible ? f.arms.right.reach3d : p.reachR,
      liftL: p.legsSeen && f.legs.left.visible ? Math.max(0, f.legs.left.lift) : 0,
      liftR: p.legsSeen && f.legs.right.visible ? Math.max(0, f.legs.right.lift) : 0,
    };
    for (const d of this.recognizer.update(f)) this.handleDetection(d, now);
    for (const m of this.recognizer.takeMisses()) {
      this.log.unshift({
        label: `${m.side} punch not counted: ${m.reason}`,
        latencyMs: 0,
        at: now,
        miss: true,
      });
      this.log.length = Math.min(this.log.length, 6);
    }
  }

  private handleDetection(d: Detection, now: number): void {
    this.onDetection?.(d);
    if (d.type === 'punch-3d' && d.side !== 'both')
      this.pending.push({ type: 'punch', side: d.side });
    else if ((d.type === 'kick-low' || d.type === 'kick-high') && d.side !== 'both') {
      this.pending.push({
        type: 'kick',
        side: d.side,
        height: d.type === 'kick-high' ? 'high' : 'low',
      });
    }
    const label = LABELS[d.type];
    if (!label) return;
    const pipeline = this.latency.percentile(50);
    this.log.unshift({
      label: d.side === 'both' ? label : `${d.side} ${label}`,
      latencyMs: d.t - d.onsetT + (Number.isFinite(pipeline) ? pipeline : 0),
      at: now,
    });
    this.log.length = Math.min(this.log.length, 6);
  }
}
