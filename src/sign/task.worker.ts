/// <reference lib="webworker" />
import { TaskCore, type TaskInit, type TaskInitInfo, type TaskResult } from './taskCore';

export type ToTaskWorker =
  | { readonly type: 'init'; readonly init: TaskInit }
  | {
      readonly type: 'frame';
      readonly frameId: number;
      readonly timestampMs: number;
      readonly bitmap: ImageBitmap;
    }
  | { readonly type: 'close' };

export type FromTaskWorker =
  | { readonly type: 'ready'; readonly info: TaskInitInfo }
  | { readonly type: 'result'; readonly frameId: number; readonly result: TaskResult }
  | { readonly type: 'error'; readonly message: string; readonly frameId?: number };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const core = new TaskCore();
const send = (msg: FromTaskWorker): void => scope.postMessage(msg);
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

scope.onmessage = (event: MessageEvent<ToTaskWorker>) => {
  const msg = event.data;
  switch (msg.type) {
    case 'init':
      core.init(msg.init).then(
        (info) => send({ type: 'ready', info }),
        (err: unknown) => send({ type: 'error', message: message(err) }),
      );
      break;
    case 'frame':
      try {
        send({
          type: 'result',
          frameId: msg.frameId,
          result: core.detect(msg.bitmap, msg.timestampMs),
        });
      } catch (err) {
        send({ type: 'error', message: message(err), frameId: msg.frameId });
      } finally {
        msg.bitmap.close();
      }
      break;
    case 'close':
      core.close();
      scope.close();
      break;
  }
};
