/// <reference lib="webworker" />
import { LandmarkerCore } from './landmarkerCore';
import type { FromWorker, ToWorker } from './workerProtocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const core = new LandmarkerCore();

function send(msg: FromWorker): void {
  scope.postMessage(msg);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

scope.onmessage = (event: MessageEvent<ToWorker>) => {
  const msg = event.data;
  switch (msg.type) {
    case 'init':
      core.init(msg.config).then(
        (info) => send({ type: 'ready', info }),
        (err: unknown) => send({ type: 'error', message: errorMessage(err) }),
      );
      break;
    case 'hands':
      core
        .setHandsMode(msg.mode)
        .catch((err: unknown) => send({ type: 'error', message: errorMessage(err) }));
      break;
    case 'frame':
      try {
        const result = core.detect(msg.bitmap, msg.timestampMs);
        send({ type: 'result', frameId: msg.frameId, result });
      } catch (err) {
        send({ type: 'error', message: errorMessage(err), frameId: msg.frameId });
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
