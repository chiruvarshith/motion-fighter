/** Plain-data tracking types. Everything here is structured-cloneable (worker-safe). */

/** A landmark. Image landmarks: x/y in 0..1 of the frame. World landmarks: metres, hip-centred. */
export interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Visibility / confidence 0..1. */
  readonly v: number;
}

export interface PoseData {
  /** 33 landmarks in normalised image coordinates (not mirrored). */
  readonly image: readonly Point[];
  /** 33 landmarks in metres, origin between the hips. */
  readonly world: readonly Point[];
}

export interface HandData {
  /** Person's own hand, as reported by MediaPipe. */
  readonly handedness: 'Left' | 'Right';
  readonly score: number;
  /** 21 landmarks in normalised image coordinates. */
  readonly image: readonly Point[];
}

export type PoseModel = 'lite' | 'full' | 'heavy';
export type Delegate = 'GPU' | 'CPU';
export type TrackerMode = 'main' | 'worker';
/** off: never run hands. always: every frame. gated: only while a wrist is above the shoulders. */
export type HandsMode = 'off' | 'always' | 'gated';

export interface TrackerConfig {
  readonly mode: TrackerMode;
  readonly model: PoseModel;
  readonly delegate: Delegate;
  readonly hands: HandsMode;
  /** Absolute URL of the folder holding the MediaPipe WASM files. */
  readonly wasmBaseUrl: string;
}

/** One processed camera frame. Times are main-thread `performance.now()` ms. */
export interface TrackingSample {
  readonly frameId: number;
  readonly captureTimeMs: number;
  /** When the result became available on the main thread. */
  readonly resultTimeMs: number;
  /** Main-thread cost of preparing the frame (e.g. createImageBitmap in worker mode). */
  readonly prepMs: number;
  readonly poseMs: number;
  /** 0 when hands were not run for this frame. */
  readonly handsMs: number;
  readonly handsRan: boolean;
  readonly pose: PoseData | null;
  readonly hands: readonly HandData[];
}

export interface TrackerInitInfo {
  /** The delegate actually in use (GPU may fall back to CPU). */
  readonly delegate: Delegate;
  readonly initMs: number;
}
