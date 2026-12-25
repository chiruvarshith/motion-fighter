import type { Delegate, HandData, PoseData, PoseModel } from '@/tracking/types';
import type { FaceData, SignTask, TaskInit, TaskInitInfo, TaskResult } from './taskCore';
import type { FromTaskWorker, ToTaskWorker } from './task.worker';

/** parallel: one worker per task. shared: every task in one worker, one after another. */
export type WorkerLayout = 'parallel' | 'shared';

/** Everything that changes how the trackers run (all of it is a Sign Lab setting). */
export interface TrackerSettings {
  readonly layout: WorkerLayout;
  readonly poseModel: PoseModel;
  readonly face: boolean;
  readonly delegates: Readonly<Record<SignTask, Delegate>>;
  /** Face tracker on every Nth frame (1 = all). */
  readonly faceEvery: number;
  /** Hand tracker confidence thresholds (MediaPipe default 0.5). */
  readonly handConfidence: number;
  /**
   * Frames allowed in flight. 1: wait for every tracker before sending the next frame.
   * 2: send the next frame while the slowest tracker finishes, so fast trackers never idle.
   */
  readonly inFlight: number;
}

export interface SignTrackerConfig extends TrackerSettings {
  readonly wasmBaseUrl: string;
}

/** One camera frame with every task's result. Times are main-thread performance.now() ms. */
export interface SignSample {
  readonly frameId: number;
  readonly captureTimeMs: number;
  readonly resultTimeMs: number;
  /** Main-thread cost of copying the frame for the workers. */
  readonly prepMs: number;
  readonly pose: PoseData | null;
  readonly hands: readonly HandData[];
  readonly face: FaceData | null;
  readonly ms: Partial<Record<SignTask, number>>;
}

export interface SignTrackerInfo {
  readonly delegates: Partial<Record<SignTask, Delegate>>;
  readonly initMs: number;
}

export function tasksFor(config: Pick<TrackerSettings, 'face'>): SignTask[] {
  return config.face ? ['pose', 'hands', 'face'] : ['pose', 'hands'];
}

/** Which tasks run in which worker. */
export function workerGroups(config: Pick<TrackerSettings, 'face' | 'layout'>): SignTask[][] {
  const tasks = tasksFor(config);
  return config.layout === 'parallel' ? tasks.map((t) => [t]) : [tasks];
}

export interface Pending {
  captureTimeMs: number;
  prepMs: number;
  results: TaskResult[];
  waiting: number;
}

/**
 * Sends each camera frame to all workers and reports it once every worker has answered.
 * At most `inFlight` frames are in progress; frames arriving beyond that are dropped, so
 * delay never builds up behind a slow tracker. Workers answer in order, so frames finish
 * in order too.
 */
export class SignTracker {
  onResult: ((sample: SignSample) => void) | null = null;
  onError: ((message: string) => void) | null = null;
  private readonly workers: Worker[];
  private readonly pending = new Map<number, Pending>();
  /** Frames submitted and not yet finished (including ones still being copied). */
  private active = 0;
  private disposed = false;

  constructor(readonly config: SignTrackerConfig) {
    this.workers = workerGroups(config).map(
      (_, i) =>
        new Worker(new URL('./task.worker.ts', import.meta.url), {
          type: 'module',
          name: `sign-${i}`,
        }),
    );
  }

  async init(): Promise<SignTrackerInfo> {
    const t0 = performance.now();
    const groups = workerGroups(this.config);
    const infos = await Promise.all(
      this.workers.map((w, i) =>
        this.initWorker(w, {
          tasks: groups[i] ?? [],
          poseModel: this.config.poseModel,
          delegates: this.config.delegates,
          faceEvery: this.config.faceEvery,
          handConfidence: this.config.handConfidence,
          wasmBaseUrl: this.config.wasmBaseUrl,
        }),
      ),
    );
    for (const w of this.workers) {
      w.onmessage = (e: MessageEvent<FromTaskWorker>) => this.handle(e.data);
      w.onerror = (e) => this.onError?.(e.message || 'sign tracking worker crashed');
    }
    return {
      delegates: Object.assign(
        {},
        ...infos.map((i) => i.delegates),
      ) as SignTrackerInfo['delegates'],
      initMs: performance.now() - t0,
    };
  }

  /** Returns false if the frame was dropped because enough frames are already in flight. */
  submit(video: HTMLVideoElement, frameId: number, captureTimeMs: number): boolean {
    if (this.active >= Math.max(1, this.config.inFlight) || this.disposed) return false;
    this.active += 1;
    const t0 = performance.now();
    Promise.all(this.workers.map(() => createImageBitmap(video))).then(
      (bitmaps) => {
        if (this.disposed) {
          bitmaps.forEach((b) => b.close());
          return;
        }
        this.pending.set(frameId, {
          captureTimeMs,
          prepMs: performance.now() - t0,
          results: [],
          waiting: this.workers.length,
        });
        this.workers.forEach((w, i) => {
          const bitmap = bitmaps[i];
          if (!bitmap) return;
          const msg: ToTaskWorker = { type: 'frame', frameId, timestampMs: captureTimeMs, bitmap };
          w.postMessage(msg, [bitmap]);
        });
      },
      (err: unknown) => {
        this.active -= 1;
        this.onError?.(err instanceof Error ? err.message : String(err));
      },
    );
    return true;
  }

  dispose(): void {
    this.disposed = true;
    for (const w of this.workers) {
      w.postMessage({ type: 'close' } satisfies ToTaskWorker);
      setTimeout(() => w.terminate(), 500);
    }
  }

  private initWorker(worker: Worker, init: TaskInit): Promise<TaskInitInfo> {
    return new Promise((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<FromTaskWorker>) => {
        if (e.data.type === 'ready') resolve(e.data.info);
        else if (e.data.type === 'error') reject(new Error(e.data.message));
      };
      worker.onerror = (e) => reject(new Error(e.message || 'sign tracking worker crashed'));
      worker.postMessage({ type: 'init', init } satisfies ToTaskWorker);
    });
  }

  private handle(msg: FromTaskWorker): void {
    if (msg.type === 'ready') return;
    if (msg.type === 'error') {
      if (msg.frameId !== undefined && this.pending.delete(msg.frameId)) this.active -= 1;
      this.onError?.(msg.message);
      return;
    }
    const p = this.pending.get(msg.frameId);
    if (!p) return;
    p.results.push(msg.result);
    p.waiting -= 1;
    if (p.waiting > 0) return;
    this.pending.delete(msg.frameId);
    this.active -= 1;
    this.onResult?.(mergeResults(msg.frameId, p, performance.now()));
  }
}

export function mergeResults(frameId: number, p: Pending, resultTimeMs: number): SignSample {
  let pose: PoseData | null = null;
  let hands: readonly HandData[] = [];
  let face: FaceData | null = null;
  const ms: Partial<Record<SignTask, number>> = {};
  for (const r of p.results) {
    if (r.pose !== undefined) pose = r.pose;
    if (r.hands !== undefined) hands = r.hands;
    if (r.face !== undefined) face = r.face;
    Object.assign(ms, r.ms);
  }
  return {
    frameId,
    captureTimeMs: p.captureTimeMs,
    resultTimeMs,
    prepMs: p.prepMs,
    pose,
    hands,
    face,
    ms,
  };
}
