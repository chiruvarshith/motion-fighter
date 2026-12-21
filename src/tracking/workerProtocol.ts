import type { CoreResult } from './landmarkerCore';
import type { HandsMode, TrackerConfig, TrackerInitInfo } from './types';

export type ToWorker =
  | { readonly type: 'init'; readonly config: TrackerConfig }
  | { readonly type: 'hands'; readonly mode: HandsMode }
  | {
      readonly type: 'frame';
      readonly frameId: number;
      readonly timestampMs: number;
      readonly bitmap: ImageBitmap;
    }
  | { readonly type: 'close' };

export type FromWorker =
  | { readonly type: 'ready'; readonly info: TrackerInitInfo }
  | { readonly type: 'result'; readonly frameId: number; readonly result: CoreResult }
  | { readonly type: 'error'; readonly message: string; readonly frameId?: number };
