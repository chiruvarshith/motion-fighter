import type { Delegate, HandData, PoseData, PoseModel } from '@/tracking/types';
import type { FaceData, SignTask, TaskInit, TaskInitInfo, TaskResult } from './taskCore';
import type { FromTaskWorker, ToTaskWorker } from './task.worker';

/** parallel: one worker per task. shared: every task in one worker, one after another. */
export type WorkerLayout = 'parallel' | 'shared';

export interface SignTrackerConfig {
  readonly layout: WorkerLayout;
  readonly poseModel: PoseModel;
  readonly delegate: Delegate;
  readonly face: boolean;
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

export function tasksFor(config: Pick<SignTrackerConfig, 'face'>): SignTask[] {
  return config.face ? ['pose', 'hands', 'face'] : ['pose', 'hands'];
}

/** Which tasks run in which worker. */
export function workerGroups(config: Pick<SignTrackerConfig, 'face' | 'layout'>): SignTask[][] {
  const tasks = tasksFor(config);
  return config.layout === 'parallel' ? tasks.map((t) => [t]) : [tasks];
}

interface Pending {
  captureTimeMs: number;
  prepMs: number;
  results: TaskResult[];
  waiting: number;
}

/**
 * Sends every camera frame to all workers at once and reports when all have answered.
 * One frame in flight at a time: frames arriving while busy are dropped, so latency never
 * builds up behind a slow model.
 */
export class SignTracker {
  onResult: ((sample: SignSample) => void) | null = null;
  onError: ((message: string) => void) | null = null;
  private readonly workers: Worker[];
  private pending: { frameId: number; data: Pending } | null = null;
  private busy = false;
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
          delegate: this.config.delegate,
          wasmBaseUrl: this.config.wasmBaseUrl,
        }),
      ),
    );
    for (const w of this.workers)
      w.onmessage = (e: MessageEvent<FromTaskWorker>) => this.handle(e.data);
    return {
      delegates: Object.assign(
        {},
        ...infos.map((i) => i.delegates),
      ) as SignTrackerInfo['delegates'],
      initMs: performance.now() - t0,
    };
  }

  /** Returns false if the frame was dropped because the previous one is still running. */
  submit(video: HTMLVideoElement, frameId: number, captureTimeMs: number): boolean {
    if (this.busy || this.disposed) return false;
    this.busy = true;
    const t0 = performance.now();
    Promise.all(this.workers.map(() => createImageBitmap(video))).then(
      (bitmaps) => {
        if (this.disposed) {
          bitmaps.forEach((b) => b.close());
          return;
        }
        const prepMs = performance.now() - t0;
        this.pending = {
          frameId,
          data: { captureTimeMs, prepMs, results: [], waiting: this.workers.length },
        };
        this.workers.forEach((w, i) => {
          const bitmap = bitmaps[i];
          if (!bitmap) return;
          const msg: ToTaskWorker = { type: 'frame', frameId, timestampMs: captureTimeMs, bitmap };
          w.postMessage(msg, [bitmap]);
        });
      },
      (err: unknown) => {
        this.busy = false;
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
    const p = this.pending;
    if (msg.type === 'ready') return;
    if (msg.type === 'error') {
      if (p && msg.frameId === p.frameId) {
        this.pending = null;
        this.busy = false;
      }
      this.onError?.(msg.message);
      return;
    }
    if (!p || msg.frameId !== p.frameId) return;
    p.data.results.push(msg.result);
    p.data.waiting -= 1;
    if (p.data.waiting > 0) return;
    this.pending = null;
    this.busy = false;
    this.onResult?.(mergeResults(p.frameId, p.data, performance.now()));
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
