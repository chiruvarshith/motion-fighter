/**
 * Owns the MediaPipe landmarkers. Runs identically on the main thread and inside the
 * tracking worker, so the two modes can be compared fairly.
 */
import {
  FilesetResolver,
  HandLandmarker,
  PoseLandmarker,
  type HandLandmarkerResult,
  type Landmark,
  type NormalizedLandmark,
  type PoseLandmarkerResult,
} from '@mediapipe/tasks-vision';
import { POSE } from './landmarks';
import { HAND_MODEL_URL, POSE_MODEL_URLS } from './models';
import type {
  Delegate,
  HandData,
  HandsMode,
  Point,
  PoseData,
  TrackerConfig,
  TrackerInitInfo,
} from './types';

export interface CoreResult {
  readonly pose: PoseData | null;
  readonly hands: readonly HandData[];
  readonly poseMs: number;
  readonly handsMs: number;
  readonly handsRan: boolean;
}

type Source = Parameters<PoseLandmarker['detectForVideo']>[0];
export type Fileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

/**
 * Each task needs the WASM loader script to run once. In a module worker the loader is
 * pulled in with import(), which the browser caches per URL, so a second task would find
 * no ModuleFactory. A per-task query string gives every task its own fresh module.
 */
export function filesetForTask(fileset: Fileset, task: string): Fileset {
  const url = new URL(fileset.wasmLoaderPath);
  url.searchParams.set('task', task);
  return { ...fileset, wasmLoaderPath: url.href };
}

export const round = (n: number): number => Math.round(n * 1e5) / 1e5;

export function toPoints(list: readonly (NormalizedLandmark | Landmark)[]): Point[] {
  return list.map((p) => ({ x: round(p.x), y: round(p.y), z: round(p.z), v: round(p.visibility) }));
}

/** In a worker there is no DOM canvas; give each GPU task its own OffscreenCanvas. */
export function gpuCanvas(): { canvas: OffscreenCanvas } | Record<string, never> {
  const inWorker = typeof window === 'undefined';
  return inWorker && typeof OffscreenCanvas !== 'undefined'
    ? { canvas: new OffscreenCanvas(1, 1) }
    : {};
}

export class LandmarkerCore {
  private pose: PoseLandmarker | null = null;
  private hands: HandLandmarker | null = null;
  private handsMode: HandsMode = 'off';
  private delegate: Delegate = 'GPU';
  private fileset: Fileset | null = null;
  private lastTs = -1;

  async init(config: TrackerConfig): Promise<TrackerInitInfo> {
    const t0 = performance.now();
    // Module workers need the ES-module loader (importScripts throws there); the main thread
    // injects a classic <script> tag, so it needs the classic loader.
    const inWorker = typeof window === 'undefined';
    this.fileset = await FilesetResolver.forVisionTasks(config.wasmBaseUrl, inWorker);
    this.delegate = config.delegate;
    try {
      this.pose = await this.createPose(config, this.delegate);
    } catch (err) {
      if (this.delegate !== 'GPU') throw err;
      console.warn('GPU delegate failed, falling back to CPU', err);
      this.delegate = 'CPU';
      this.pose = await this.createPose(config, this.delegate);
    }
    await this.setHandsMode(config.hands);
    return { delegate: this.delegate, initMs: performance.now() - t0 };
  }

  async setHandsMode(mode: HandsMode): Promise<void> {
    this.handsMode = mode;
    if (mode !== 'off' && !this.hands && this.fileset) {
      this.hands = await HandLandmarker.createFromOptions(this.filesetFor('hands'), {
        baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate: this.delegate },
        runningMode: 'VIDEO',
        numHands: 2,
        ...gpuCanvas(),
      });
    }
  }

  detect(source: Source, timestampMs: number): CoreResult {
    if (!this.pose) throw new Error('LandmarkerCore not initialised');
    // MediaPipe requires strictly increasing timestamps.
    const ts = timestampMs <= this.lastTs ? this.lastTs + 1 : timestampMs;
    this.lastTs = ts;

    const p0 = performance.now();
    const poseResult: PoseLandmarkerResult = this.pose.detectForVideo(source, ts);
    const poseMs = performance.now() - p0;

    const image = poseResult.landmarks[0];
    const world = poseResult.worldLandmarks[0];
    const pose: PoseData | null =
      image && world ? { image: toPoints(image), world: toPoints(world) } : null;

    let hands: HandData[] = [];
    let handsMs = 0;
    let handsRan = false;
    if (this.hands && this.shouldRunHands(pose)) {
      const h0 = performance.now();
      const handResult: HandLandmarkerResult = this.hands.detectForVideo(source, ts);
      handsMs = performance.now() - h0;
      handsRan = true;
      hands = handResult.landmarks.map((lm, i) => {
        const category = handResult.handedness[i]?.[0];
        return {
          handedness: category?.categoryName === 'Left' ? 'Left' : 'Right',
          score: round(category?.score ?? 0),
          image: toPoints(lm),
        };
      });
    }

    return { pose, hands, poseMs, handsMs, handsRan };
  }

  close(): void {
    this.pose?.close();
    this.hands?.close();
    this.pose = null;
    this.hands = null;
  }

  private shouldRunHands(pose: PoseData | null): boolean {
    if (this.handsMode === 'always') return true;
    if (this.handsMode === 'off' || !pose) return false;
    // Gated: only when a wrist is raised above shoulder height (image y grows downward).
    const img = pose.image;
    const shoulderY = Math.min(img[POSE.leftShoulder]?.y ?? 1, img[POSE.rightShoulder]?.y ?? 1);
    const wristY = Math.min(img[POSE.leftWrist]?.y ?? 1, img[POSE.rightWrist]?.y ?? 1);
    return wristY < shoulderY;
  }

  private filesetFor(task: string): Fileset {
    if (!this.fileset) throw new Error('fileset not loaded');
    return filesetForTask(this.fileset, task);
  }

  private createPose(config: TrackerConfig, delegate: Delegate): Promise<PoseLandmarker> {
    return PoseLandmarker.createFromOptions(this.filesetFor(`pose-${delegate}`), {
      baseOptions: { modelAssetPath: POSE_MODEL_URLS[config.model], delegate },
      runningMode: 'VIDEO',
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
      ...gpuCanvas(),
    });
  }
}
