/**
 * Runs any subset of the pose, hand and face landmarkers on a frame. The Sign Lab gives
 * each task its own worker ("parallel") or puts all three in one worker ("shared"), so the
 * two layouts are measured with the same code.
 */
import {
  FaceLandmarker,
  FilesetResolver,
  HandLandmarker,
  PoseLandmarker,
} from '@mediapipe/tasks-vision';
import {
  filesetForTask,
  gpuCanvas,
  round,
  toPoints,
  type Fileset,
} from '@/tracking/landmarkerCore';
import { FACE_MODEL_URL, HAND_MODEL_URL, POSE_MODEL_URLS } from '@/tracking/models';
import type { Delegate, HandData, PoseData, PoseModel } from '@/tracking/types';

export type SignTask = 'pose' | 'hands' | 'face';
export const SIGN_TASKS: readonly SignTask[] = ['pose', 'hands', 'face'];

export interface FaceData {
  /** 478 landmarks in normalised image coordinates. */
  readonly image: readonly { x: number; y: number; z: number; v: number }[];
  /** Expression scores 0..1 (brows, eyes, mouth...), keyed by MediaPipe's names. */
  readonly blendshapes: Readonly<Record<string, number>>;
}

export interface TaskInit {
  readonly tasks: readonly SignTask[];
  readonly poseModel: PoseModel;
  /** Processor per task (GPU falls back to CPU if it fails). */
  readonly delegates: Readonly<Record<SignTask, Delegate>>;
  /** Run the face tracker on every Nth frame only (1 = every frame); between runs it repeats. */
  readonly faceEvery: number;
  /** Hand detection, presence and tracking confidence (MediaPipe default 0.5; lower holds on longer). */
  readonly handConfidence: number;
  readonly wasmBaseUrl: string;
}

export interface TaskInitInfo {
  /** Delegate actually used per task (GPU may fall back to CPU). */
  readonly delegates: Partial<Record<SignTask, Delegate>>;
  readonly initMs: number;
}

export interface TaskResult {
  readonly pose?: PoseData | null;
  readonly hands?: readonly HandData[];
  readonly face?: FaceData | null;
  /** Inference time per task, ms. */
  readonly ms: Partial<Record<SignTask, number>>;
}

type Source = Parameters<PoseLandmarker['detectForVideo']>[0];
type Landmarker = PoseLandmarker | HandLandmarker | FaceLandmarker;

export class TaskCore {
  private fileset: Fileset | null = null;
  private pose: PoseLandmarker | null = null;
  private hands: HandLandmarker | null = null;
  private face: FaceLandmarker | null = null;
  private lastTs = -1;
  private frames = 0;
  private faceEvery = 1;
  private lastFace: FaceData | null = null;

  async init(init: TaskInit): Promise<TaskInitInfo> {
    const t0 = performance.now();
    const inWorker = typeof window === 'undefined';
    this.fileset = await FilesetResolver.forVisionTasks(init.wasmBaseUrl, inWorker);
    this.faceEvery = Math.max(1, Math.round(init.faceEvery));
    const delegates: Partial<Record<SignTask, Delegate>> = {};
    for (const task of init.tasks) {
      const { landmarker, delegate } = await this.withFallback(task, init, init.delegates[task]);
      delegates[task] = delegate;
      if (task === 'pose') this.pose = landmarker as PoseLandmarker;
      if (task === 'hands') this.hands = landmarker as HandLandmarker;
      if (task === 'face') this.face = landmarker as FaceLandmarker;
    }
    return { delegates, initMs: performance.now() - t0 };
  }

  detect(source: Source, timestampMs: number): TaskResult {
    // MediaPipe requires strictly increasing timestamps.
    const ts = timestampMs <= this.lastTs ? this.lastTs + 1 : timestampMs;
    this.lastTs = ts;
    this.frames += 1;
    const ms: Partial<Record<SignTask, number>> = {};
    const out: { pose?: PoseData | null; hands?: HandData[]; face?: FaceData | null } = {};

    if (this.pose) {
      const t = performance.now();
      const r = this.pose.detectForVideo(source, ts);
      ms.pose = performance.now() - t;
      const image = r.landmarks[0];
      const world = r.worldLandmarks[0];
      out.pose = image && world ? { image: toPoints(image), world: toPoints(world) } : null;
    }
    if (this.hands) {
      const t = performance.now();
      const r = this.hands.detectForVideo(source, ts);
      ms.hands = performance.now() - t;
      out.hands = r.landmarks.map((lm, i) => {
        const category = r.handedness[i]?.[0];
        return {
          handedness: category?.categoryName === 'Left' ? 'Left' : 'Right',
          score: round(category?.score ?? 0),
          image: toPoints(lm),
        };
      });
    }
    if (this.face && this.frames % this.faceEvery !== 0) {
      out.face = this.lastFace; // skipped frame: no time recorded
    } else if (this.face) {
      const t = performance.now();
      const r = this.face.detectForVideo(source, ts);
      ms.face = performance.now() - t;
      const lm = r.faceLandmarks[0];
      const blend: Record<string, number> = {};
      for (const c of r.faceBlendshapes[0]?.categories ?? []) {
        blend[c.categoryName] = Math.round(c.score * 1000) / 1000;
      }
      out.face = lm ? { image: toPoints(lm), blendshapes: blend } : null;
      this.lastFace = out.face;
    }
    return { ...out, ms };
  }

  close(): void {
    this.pose?.close();
    this.hands?.close();
    this.face?.close();
    this.pose = this.hands = this.face = null;
  }

  private async withFallback(
    task: SignTask,
    init: TaskInit,
    wanted: Delegate,
  ): Promise<{ landmarker: Landmarker; delegate: Delegate }> {
    try {
      return { landmarker: await this.create(task, init, wanted), delegate: wanted };
    } catch (err) {
      if (wanted !== 'GPU') throw err;
      console.warn(`${task}: GPU delegate failed, falling back to CPU`, err);
      return { landmarker: await this.create(task, init, 'CPU'), delegate: 'CPU' };
    }
  }

  private create(task: SignTask, init: TaskInit, delegate: Delegate): Promise<Landmarker> {
    if (!this.fileset) throw new Error('fileset not loaded');
    const fileset = filesetForTask(this.fileset, `${task}-${delegate}`);
    const common = { runningMode: 'VIDEO' as const, ...gpuCanvas() };
    switch (task) {
      case 'pose':
        return PoseLandmarker.createFromOptions(fileset, {
          ...common,
          baseOptions: { modelAssetPath: POSE_MODEL_URLS[init.poseModel], delegate },
          numPoses: 1,
        });
      case 'hands':
        return HandLandmarker.createFromOptions(fileset, {
          ...common,
          baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate },
          numHands: 2,
          minHandDetectionConfidence: init.handConfidence,
          minHandPresenceConfidence: init.handConfidence,
          minTrackingConfidence: init.handConfidence,
        });
      case 'face':
        return FaceLandmarker.createFromOptions(fileset, {
          ...common,
          baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate },
          numFaces: 1,
          outputFaceBlendshapes: true,
        });
    }
  }
}
