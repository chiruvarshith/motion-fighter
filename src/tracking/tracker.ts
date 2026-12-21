import { LandmarkerCore } from './landmarkerCore';
import type { FromWorker, ToWorker } from './workerProtocol';
import type { HandsMode, TrackerConfig, TrackerInitInfo, TrackingSample } from './types';

/**
 * Runs pose (and optionally hand) tracking on camera frames.
 * Only one frame is in flight at a time; frames submitted while busy are dropped,
 * so latency never builds up behind a slow model.
 */
export interface Tracker {
  readonly config: TrackerConfig;
  init(): Promise<TrackerInitInfo>;
  setHandsMode(mode: HandsMode): Promise<void>;
  /** Returns false if the frame was dropped because the previous one is still processing. */
  submit(video: HTMLVideoElement, frameId: number, captureTimeMs: number): boolean;
  onResult: ((sample: TrackingSample) => void) | null;
  onError: ((message: string) => void) | null;
  dispose(): void;
}

export function createTracker(config: TrackerConfig): Tracker {
  return config.mode === 'worker' ? new WorkerTracker(config) : new MainThreadTracker(config);
}

class MainThreadTracker implements Tracker {
  onResult: ((sample: TrackingSample) => void) | null = null;
  onError: ((message: string) => void) | null = null;
  private readonly core = new LandmarkerCore();
  private config_: TrackerConfig;

  constructor(config: TrackerConfig) {
    this.config_ = config;
  }

  get config(): TrackerConfig {
    return this.config_;
  }

  init(): Promise<TrackerInitInfo> {
    return this.core.init(this.config_);
  }

  async setHandsMode(mode: HandsMode): Promise<void> {
    this.config_ = { ...this.config_, hands: mode };
    await this.core.setHandsMode(mode);
  }

  submit(video: HTMLVideoElement, frameId: number, captureTimeMs: number): boolean {
    try {
      const result = this.core.detect(video, captureTimeMs);
      this.onResult?.({
        frameId,
        captureTimeMs,
        resultTimeMs: performance.now(),
        prepMs: 0,
        ...result,
      });
    } catch (err) {
      this.onError?.(err instanceof Error ? err.message : String(err));
    }
    return true;
  }

  dispose(): void {
    this.core.close();
  }
}

class WorkerTracker implements Tracker {
  onResult: ((sample: TrackingSample) => void) | null = null;
  onError: ((message: string) => void) | null = null;
  private readonly worker: Worker;
  private config_: TrackerConfig;
  private busy = false;
  private disposed = false;
  private readonly pending = new Map<number, { captureTimeMs: number; prepMs: number }>();
  private readyResolve: ((info: TrackerInitInfo) => void) | null = null;
  private readyReject: ((err: Error) => void) | null = null;

  constructor(config: TrackerConfig) {
    this.config_ = config;
    this.worker = new Worker(new URL('./tracking.worker.ts', import.meta.url), {
      type: 'module',
      name: 'tracking',
    });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.handle(e.data);
    this.worker.onerror = (e) => {
      const message = e.message || 'tracking worker crashed';
      this.readyReject?.(new Error(message));
      this.onError?.(message);
    };
  }

  get config(): TrackerConfig {
    return this.config_;
  }

  init(): Promise<TrackerInitInfo> {
    return new Promise((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
      this.post({ type: 'init', config: this.config_ });
    });
  }

  setHandsMode(mode: HandsMode): Promise<void> {
    this.config_ = { ...this.config_, hands: mode };
    this.post({ type: 'hands', mode });
    return Promise.resolve();
  }

  submit(video: HTMLVideoElement, frameId: number, captureTimeMs: number): boolean {
    if (this.busy || this.disposed) return false;
    this.busy = true;
    const t0 = performance.now();
    createImageBitmap(video).then(
      (bitmap) => {
        if (this.disposed) {
          bitmap.close();
          return;
        }
        this.pending.set(frameId, { captureTimeMs, prepMs: performance.now() - t0 });
        this.post({ type: 'frame', frameId, timestampMs: captureTimeMs, bitmap }, [bitmap]);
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
    this.post({ type: 'close' });
    // Give the worker a moment to release GPU resources, then make sure it's gone.
    setTimeout(() => this.worker.terminate(), 500);
  }

  private post(msg: ToWorker, transfer: Transferable[] = []): void {
    this.worker.postMessage(msg, transfer);
  }

  private handle(msg: FromWorker): void {
    switch (msg.type) {
      case 'ready':
        this.readyResolve?.(msg.info);
        this.readyResolve = this.readyReject = null;
        break;
      case 'result': {
        this.busy = false;
        const meta = this.pending.get(msg.frameId);
        this.pending.delete(msg.frameId);
        if (!meta) return;
        this.onResult?.({
          frameId: msg.frameId,
          captureTimeMs: meta.captureTimeMs,
          resultTimeMs: performance.now(),
          prepMs: meta.prepMs,
          ...msg.result,
        });
        break;
      }
      case 'error':
        if (msg.frameId !== undefined) {
          this.busy = false;
          this.pending.delete(msg.frameId);
        }
        if (this.readyReject) {
          this.readyReject(new Error(msg.message));
          this.readyResolve = this.readyReject = null;
        } else {
          this.onError?.(msg.message);
        }
        break;
    }
  }
}
