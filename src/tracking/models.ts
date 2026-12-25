import type { PoseModel } from './types';

const MODEL_ROOT = 'https://storage.googleapis.com/mediapipe-models';

/** Official MediaPipe model files, pinned to version 1 (float16). */
export const POSE_MODEL_URLS: Record<PoseModel, string> = {
  lite: `${MODEL_ROOT}/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`,
  full: `${MODEL_ROOT}/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task`,
  heavy: `${MODEL_ROOT}/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task`,
};

export const HAND_MODEL_URL = `${MODEL_ROOT}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`;

export const FACE_MODEL_URL = `${MODEL_ROOT}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`;

/** Download sizes, shown in the UI so first loads aren't a surprise. */
export const MODEL_SIZES_MB: Record<PoseModel | 'hands' | 'face', number> = {
  lite: 5.8,
  full: 9.4,
  heavy: 30.7,
  hands: 7.8,
  face: 3.6,
};

/** Absolute URL of the self-hosted WASM folder (see scripts/copy-mediapipe-wasm.mjs). */
export function defaultWasmBaseUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}mediapipe/wasm`, window.location.href).href;
}
