export interface CameraOptions {
  readonly deviceId?: string;
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
}

export interface CameraHandle {
  readonly video: HTMLVideoElement;
  readonly stream: MediaStream;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
  stop(): void;
}

export class CameraError extends Error {
  constructor(
    message: string,
    readonly reason: 'unsupported' | 'denied' | 'not-found' | 'in-use' | 'other',
  ) {
    super(message);
    this.name = 'CameraError';
  }
}

export async function listCameras(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'videoinput');
}

function toCameraError(err: unknown): CameraError {
  const name = err instanceof DOMException ? err.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return new CameraError('Camera permission was denied.', 'denied');
    case 'NotFoundError':
    case 'OverconstrainedError':
      return new CameraError('No matching camera was found.', 'not-found');
    case 'NotReadableError':
      return new CameraError('The camera is in use by another app.', 'in-use');
    default:
      return new CameraError(err instanceof Error ? err.message : String(err), 'other');
  }
}

export async function startCamera(
  video: HTMLVideoElement,
  opts: CameraOptions,
): Promise<CameraHandle> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new CameraError(
      'This browser cannot access a camera (HTTPS is required).',
      'unsupported',
    );
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        ...(opts.deviceId ? { deviceId: { exact: opts.deviceId } } : {}),
        width: { ideal: opts.width },
        height: { ideal: opts.height },
        frameRate: { ideal: opts.frameRate },
      },
    });
  } catch (err) {
    throw toCameraError(err);
  }

  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();

  const track = stream.getVideoTracks()[0];
  const settings = track?.getSettings() ?? {};
  return {
    video,
    stream,
    label: track?.label ?? 'camera',
    width: settings.width ?? video.videoWidth,
    height: settings.height ?? video.videoHeight,
    frameRate: settings.frameRate ?? opts.frameRate,
    stop: () => {
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}

export type FrameCallback = (frameId: number, captureTimeMs: number, nowMs: number) => void;

/**
 * Calls `cb` once per new camera frame. Uses requestVideoFrameCallback, whose
 * `captureTime` (Chrome, local cameras) lets us measure true capture-to-result latency.
 * Returns a function that stops the loop.
 */
export function onVideoFrames(video: HTMLVideoElement, cb: FrameCallback): () => void {
  let stopped = false;
  let handle = 0;
  const loop = (now: number, meta: VideoFrameCallbackMetadata): void => {
    if (stopped) return;
    cb(meta.presentedFrames, meta.captureTime ?? meta.expectedDisplayTime ?? now, now);
    handle = video.requestVideoFrameCallback(loop);
  };
  handle = video.requestVideoFrameCallback(loop);
  return () => {
    stopped = true;
    video.cancelVideoFrameCallback(handle);
  };
}
