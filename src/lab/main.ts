/**
 * M1 Tracking Lab: measures whether webcam body tracking is fast and reliable enough for
 * Motion Fighter, and collects data (benchmarks, guided tests, recordings) for ADR 0002.
 */
import './lab.css';
import {
  SPIKE_THRESHOLDS,
  SpikeRecognizer,
  type Detection,
  type SpikeThresholds,
} from '@/recognition/spike/detectors';
import { FeatureExtractor, type FeatureFrame } from '@/recognition/spike/features';
import { PoseFilter } from '@/tracking/poseFilter';
import {
  CameraError,
  listCameras,
  onVideoFrames,
  startCamera,
  type CameraHandle,
} from '@/tracking/camera';
import { defaultWasmBaseUrl, MODEL_SIZES_MB } from '@/tracking/models';
import { POSE } from '@/tracking/landmarks';
import { createTracker, type Tracker } from '@/tracking/tracker';
import type {
  Delegate,
  HandsMode,
  PoseModel,
  TrackerConfig,
  TrackerInitInfo,
  TrackerMode,
  TrackingSample,
} from '@/tracking/types';
import { download, h, select } from './dom';
import { GUIDED_TESTS, scoreTest, type GuidedTestDef, type TestScore } from './guidedTests';
import { drawOverlay } from './overlay';
import {
  collectEnvironment,
  recordFrame,
  summaryMarkdown,
  type BenchmarkResult,
  type FullReport,
  type RecordedFrame,
  type Recording,
} from './report';
import { fmt, percentile, RollingStat } from '@/util/stats';

// ---------------------------------------------------------------- state

type Settings = { -readonly [K in keyof Omit<TrackerConfig, 'wasmBaseUrl'>]: TrackerConfig[K] } & {
  deviceId: string;
  resolution: '640x480' | '1280x720';
  showVideo: boolean;
  /** One-Euro smoothing of landmarks before detection. */
  smoothing: boolean;
  /** Set by the side check if the camera image is mirrored. */
  swapSides: boolean;
  /** Which way the player's fighter faces on screen (decides what "forward" is). */
  facing: 'right' | 'left';
};

// v2: defaults changed after benchmark #1 (full model), and new calibration fields.
const SETTINGS_KEY = 'mf.lab.settings.v2';
const defaults: Settings = {
  mode: 'worker',
  model: 'full',
  delegate: 'GPU',
  hands: 'off',
  deviceId: '',
  resolution: '1280x720',
  showVideo: true,
  smoothing: true,
  swapSides: false,
  facing: 'right',
};

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...defaults, ...(JSON.parse(raw) as Partial<Settings>) } : { ...defaults };
  } catch {
    return { ...defaults };
  }
}

const settings = loadSettings();
const saveSettings = (): void => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

let camera: CameraHandle | null = null;
let stopFrames: (() => void) | null = null;
let tracker: Tracker | null = null;
let trackerInfo: TrackerInitInfo | null = null;
let trackerGeneration = 0;
let latest: TrackingSample | null = null;
let latestDrawn = -1;

const features = new FeatureExtractor();
features.swapSides = settings.swapSides;
const poseFilter = new PoseFilter();
let thresholds: SpikeThresholds = structuredClone(SPIKE_THRESHOLDS);
function makeRecognizer(): SpikeRecognizer {
  const r = new SpikeRecognizer(thresholds);
  r.movement.facing = settings.facing;
  return r;
}
let recognizer = makeRecognizer();
let latestFeatures: FeatureFrame | null = null;

const stats = {
  camera: new RollingStat(),
  results: new RollingStat(),
  dropped: new RollingStat(),
  poseMs: new RollingStat(),
  handsMs: new RollingStat(),
  prepMs: new RollingStat(),
  latency: new RollingStat(),
  drawLatency: new RollingStat(),
  raf: new RollingStat(),
  longTasks: new RollingStat(),
  posePresent: new RollingStat(),
};
const clearStats = (): void => Object.values(stats).forEach((s) => s.clear());

const detectionLog: Detection[] = [];
const counters = new Map<string, number>();
const benchmarks: BenchmarkResult[] = [];
const testScores: TestScore[] = [];
const recordings: Recording[] = [];

interface ActiveTest {
  def: GuidedTestDef;
  phase: 'countdown' | 'running' | 'review';
  phaseStart: number;
  startCapture: number;
  detections: Detection[];
  frames: RecordedFrame[];
  durationS: number;
}
let activeTest: ActiveTest | null = null;
let benchmarkRunning = false;
const highlights = new Map<string, number>();

// ---------------------------------------------------------------- DOM

const app = document.getElementById('app');
if (!app) throw new Error('#app missing');

const video = h('video', { class: 'cam', muted: true, playsinline: true, autoplay: true });
const canvas = h('canvas', { class: 'overlay', width: 1280, height: 720 });
const flash = h('div', { class: 'flash' });
const statusLine = h('div', { class: 'status' }, 'Camera is off.');
const testBanner = h('div', { class: 'test-banner hidden' });
const moveDot = h('div', { class: 'move-dot' });
const moveLabel = h('div', { class: 'move-label' }, 'stand');
const moveBar = h(
  'div',
  { class: 'move-bar' },
  h('div', { class: 'move-zone' }),
  h('div', { class: 'move-center' }),
  moveDot,
  moveLabel,
);
const stage = h(
  'div',
  { class: 'stage' },
  h('div', { class: 'mirror' }, video, canvas),
  flash,
  moveBar,
  testBanner,
);
const startBtn = h('button', { class: 'primary', onclick: () => void startAll() }, 'Start camera');

const statsBox = h('div', { class: 'stats' });
const countersBox = h('div', { class: 'counters' });
const logBox = h('ol', { class: 'log' });
const meterBox = h('div', { class: 'meters' });
const calibNote = h('p', { class: 'muted' });
const benchBox = h('div', { class: 'bench' });
const testsBox = h('div', { class: 'tests' });
const resultsBox = h('div', { class: 'results' });

const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('2D canvas unavailable');

function settingsPanel(): HTMLElement {
  const cameraSelect = h('select', {
    onchange: (e: Event) => {
      settings.deviceId = (e.target as HTMLSelectElement).value;
      saveSettings();
      void restartCamera();
    },
  });
  const refreshCameras = async (): Promise<void> => {
    const cams = await listCameras();
    cameraSelect.replaceChildren(
      h('option', { value: '' }, 'Default camera'),
      ...cams.map((c, i) => h('option', { value: c.deviceId }, c.label || `Camera ${i + 1}`)),
    );
    cameraSelect.value = settings.deviceId;
  };
  void refreshCameras();
  navigator.mediaDevices?.addEventListener?.('devicechange', () => void refreshCameras());

  const row = (label: string, control: HTMLElement): HTMLElement =>
    h('label', { class: 'row' }, h('span', {}, label), control);

  const onTrackerChange =
    <K extends 'model' | 'delegate' | 'mode'>(k: K) =>
    (v: Settings[K]): void => {
      settings[k] = v;
      saveSettings();
      void restartTracker();
    };

  return h(
    'section',
    { class: 'panel' },
    h('h2', {}, 'Settings'),
    row('Camera', cameraSelect),
    row(
      'Resolution',
      select(
        [
          { value: '1280x720', label: '1280×720' },
          { value: '640x480', label: '640×480' },
        ],
        settings.resolution,
        (v) => {
          settings.resolution = v;
          saveSettings();
          void restartCamera();
        },
      ),
    ),
    row(
      'Pose model',
      select<PoseModel>(
        (['lite', 'full', 'heavy'] as const).map((m) => ({
          value: m,
          label: `${m} (${MODEL_SIZES_MB[m]} MB)`,
        })),
        settings.model,
        onTrackerChange('model'),
      ),
    ),
    row(
      'Runs on',
      select<TrackerMode>(
        [
          { value: 'worker', label: 'Web Worker' },
          { value: 'main', label: 'Main thread' },
        ],
        settings.mode,
        onTrackerChange('mode'),
      ),
    ),
    row(
      'Delegate',
      select<Delegate>(
        [
          { value: 'GPU', label: 'GPU' },
          { value: 'CPU', label: 'CPU' },
        ],
        settings.delegate,
        onTrackerChange('delegate'),
      ),
    ),
    row(
      'Hand tracking',
      select<HandsMode>(
        [
          { value: 'off', label: 'Off' },
          { value: 'gated', label: 'Only when hands raised' },
          { value: 'always', label: 'Every frame' },
        ],
        settings.hands,
        (v) => {
          settings.hands = v;
          saveSettings();
          void tracker?.setHandsMode(v);
        },
      ),
    ),
    row(
      'Show video',
      h('input', {
        type: 'checkbox',
        checked: settings.showVideo,
        onchange: (e: Event) => {
          settings.showVideo = (e.target as HTMLInputElement).checked;
          saveSettings();
          video.classList.toggle('hidden-video', !settings.showVideo);
        },
      }),
    ),
    row(
      'Smoothing (One-Euro)',
      h('input', {
        type: 'checkbox',
        checked: settings.smoothing,
        onchange: (e: Event) => {
          settings.smoothing = (e.target as HTMLInputElement).checked;
          saveSettings();
          poseFilter.reset();
        },
      }),
    ),
  );
}

function calibrationPanel(): HTMLElement {
  const sideText = (): string =>
    settings.swapSides ? 'Sides: swapped (camera mirrors)' : 'Sides: normal';
  const sideStatus = h('span', { class: 'muted' }, sideText());
  return h(
    'section',
    { class: 'panel' },
    h('h2', {}, 'Calibration'),
    h(
      'div',
      { class: 'row-buttons' },
      h(
        'button',
        {
          onclick: () =>
            startSideCheck((swapped) => {
              settings.swapSides = swapped;
              features.swapSides = swapped;
              saveSettings();
              sideStatus.textContent = sideText();
            }),
        },
        'Check left / right',
      ),
      sideStatus,
    ),
    h(
      'div',
      { class: 'row-buttons' },
      h(
        'button',
        {
          onclick: () => {
            recognizer.movement.recenter();
            calibNote.textContent = 'Standing spot set to where you are now.';
          },
        },
        'Set standing spot',
      ),
      select(
        [
          { value: 'right', label: 'My fighter faces right →' },
          { value: 'left', label: '← My fighter faces left' },
        ],
        settings.facing,
        (v) => {
          settings.facing = v;
          recognizer.movement.facing = v;
          saveSettings();
        },
      ),
    ),
    calibNote,
    h(
      'p',
      { class: 'muted' },
      'Walking: step about half a step sideways toward the side your fighter faces and stay there to walk forward; step the other way to walk back; return to your standing spot to stop.',
    ),
  );
}

function thresholdsPanel(): HTMLElement {
  const body = h('div', { class: 'thresholds' });
  const render = (): void => {
    body.replaceChildren();
    for (const [group, values] of Object.entries(thresholds)) {
      if (typeof values === 'number') {
        body.append(
          numberInput(group, values, (v) => ((thresholds as Record<string, unknown>)[group] = v)),
        );
        continue;
      }
      body.append(h('h3', {}, group));
      for (const [name, value] of Object.entries(values as Record<string, number>)) {
        body.append(
          numberInput(name, value, (v) => ((values as Record<string, number>)[name] = v)),
        );
      }
    }
  };
  const numberInput = (name: string, value: number, set: (v: number) => void): HTMLElement =>
    h(
      'label',
      { class: 'row small' },
      h('span', {}, name),
      h('input', {
        type: 'number',
        step: 'any',
        value: String(value),
        onchange: (e: Event) => {
          const v = Number((e.target as HTMLInputElement).value);
          if (Number.isFinite(v)) set(v);
        },
      }),
    );
  render();
  return h(
    'details',
    { class: 'panel' },
    h('summary', {}, 'Detector thresholds (live)'),
    body,
    h(
      'button',
      {
        onclick: () => {
          thresholds = structuredClone(SPIKE_THRESHOLDS);
          recognizer = makeRecognizer();
          render();
        },
      },
      'Reset to defaults',
    ),
  );
}

app.append(
  h(
    'header',
    {},
    h('h1', {}, 'Motion Fighter · Tracking Lab (M1)'),
    h(
      'p',
      { class: 'privacy' },
      'Your camera video stays in this browser and is never uploaded. Downloaded reports contain only body-point numbers, never images.',
    ),
    h('a', { href: import.meta.env.BASE_URL, class: 'back' }, '← Game'),
  ),
  h(
    'main',
    {},
    h(
      'div',
      { class: 'left' },
      stage,
      h('div', { class: 'controls' }, startBtn, statusLine),
      testsPanel(),
    ),
    h(
      'div',
      { class: 'right' },
      h('section', { class: 'panel' }, h('h2', {}, 'Live stats'), statsBox),
      h('section', { class: 'panel' }, h('h2', {}, 'Detections'), meterBox, countersBox, logBox),
      calibrationPanel(),
      settingsPanel(),
      thresholdsPanel(),
      benchmarkPanel(),
      reportPanel(),
    ),
  ),
);
video.classList.toggle('hidden-video', !settings.showVideo);

// ---------------------------------------------------------------- camera + tracker

function setStatus(text: string, kind: 'info' | 'error' = 'info'): void {
  statusLine.textContent = text;
  statusLine.classList.toggle('error', kind === 'error');
}

async function startAll(): Promise<void> {
  startBtn.disabled = true;
  await restartCamera();
  startBtn.textContent = 'Restart camera';
  startBtn.disabled = false;
}

async function restartCamera(): Promise<void> {
  stopFrames?.();
  stopFrames = null;
  camera?.stop();
  camera = null;
  const [width, height] = settings.resolution.split('x').map(Number) as [number, number];
  setStatus('Starting camera…');
  try {
    camera = await startCamera(video, {
      ...(settings.deviceId ? { deviceId: settings.deviceId } : {}),
      width,
      height,
      frameRate: 30,
    });
  } catch (err) {
    const msg = err instanceof CameraError ? err.message : String(err);
    setStatus(`Camera error: ${msg}`, 'error');
    return;
  }
  canvas.width = camera.width;
  canvas.height = camera.height;
  stopFrames = onVideoFrames(video, onCameraFrame);
  if (!tracker) await restartTracker();
  else setStatus(statusText());
}

function currentConfig(): TrackerConfig {
  return {
    mode: settings.mode,
    model: settings.model,
    delegate: settings.delegate,
    hands: settings.hands,
    wasmBaseUrl: defaultWasmBaseUrl(),
  };
}

async function restartTracker(config: TrackerConfig = currentConfig()): Promise<void> {
  const gen = ++trackerGeneration;
  tracker?.dispose();
  tracker = null;
  trackerInfo = null;
  latest = null;
  features.reset();
  poseFilter.reset();
  clearStats();
  setStatus(`Loading ${config.model} model (${config.mode}, ${config.delegate})…`);
  const next = createTracker(config);
  next.onResult = onResult;
  next.onError = (m) => setStatus(`Tracking error: ${m}`, 'error');
  try {
    const info = await next.init();
    if (gen !== trackerGeneration) {
      next.dispose();
      return;
    }
    tracker = next;
    trackerInfo = info;
    setStatus(statusText());
  } catch (err) {
    next.dispose();
    if (gen === trackerGeneration) setStatus(`Could not start tracking: ${String(err)}`, 'error');
    throw err;
  }
}

function statusText(): string {
  if (!camera) return 'Camera is off.';
  if (!tracker || !trackerInfo) return 'Loading tracker…';
  const c = tracker.config;
  return `Tracking: ${c.model} model · ${c.mode === 'worker' ? 'Web Worker' : 'main thread'} · ${trackerInfo.delegate} · loaded in ${fmt(trackerInfo.initMs / 1000)} s`;
}

function onCameraFrame(frameId: number, captureTimeMs: number, now: number): void {
  stats.camera.add(now, 1);
  if (!tracker || video.readyState < 2) return;
  if (!tracker.submit(video, frameId, captureTimeMs)) stats.dropped.add(now, 1);
}

function onResult(s: TrackingSample): void {
  const now = s.resultTimeMs;
  latest = s;
  stats.results.add(now, 1);
  stats.poseMs.add(now, s.poseMs);
  if (s.handsRan) stats.handsMs.add(now, s.handsMs);
  if (tracker?.config.mode === 'worker') stats.prepMs.add(now, s.prepMs);
  stats.latency.add(now, now - s.captureTimeMs);
  stats.posePresent.add(now, s.pose ? 1 : 0);

  // Recordings keep the raw landmarks, so they can be replayed with any filter later.
  if (activeTest?.phase === 'running')
    activeTest.frames.push(recordFrame(s, activeTest.startCapture));
  if (!s.pose) return;
  const pose = settings.smoothing ? poseFilter.apply(s.captureTimeMs, s.pose) : s.pose;
  latest = { ...s, pose };
  sideCheck?.onPose(pose);
  const f = features.update(s.captureTimeMs, pose);
  if (!f) return;
  latestFeatures = f;
  for (const d of recognizer.update(f)) onDetection(d);
}

// ---------------------------------------------------------------- detections

const LABELS: Record<Detection['type'], string> = {
  'punch-3d': 'PUNCH',
  'punch-2d': 'punch (2D)',
  'kick-low': 'LOW KICK',
  'kick-high': 'HIGH KICK',
  'block-start': 'BLOCK',
  'block-end': 'block released',
  'walk-forward-start': 'WALK FORWARD →',
  'walk-back-start': '← WALK BACK',
  'walk-stop': 'stop',
};

function onDetection(d: Detection): void {
  const key = `${d.type}:${d.side}`;
  counters.set(key, (counters.get(key) ?? 0) + 1);
  detectionLog.unshift(d);
  detectionLog.length = Math.min(detectionLog.length, 14);
  if (activeTest?.phase === 'running') activeTest.detections.push(d);

  const now = performance.now();
  // Overlay limbs are MediaPipe's sides; undo the swap so the right limb flashes.
  const lmSide =
    settings.swapSides && d.side !== 'both' ? (d.side === 'left' ? 'right' : 'left') : d.side;
  if (d.type.startsWith('punch')) highlights.set(`arm:${lmSide}`, now);
  if (d.type.startsWith('kick')) highlights.set(`leg:${lmSide}`, now);
  if (d.type === 'block-start') highlights.set('guard', now);
  if (d.type !== 'punch-2d' && d.type !== 'block-end' && d.type !== 'walk-stop') {
    const side = d.side === 'both' ? '' : `${d.side.toUpperCase()} `;
    flash.textContent = `${side}${LABELS[d.type]}`;
    flash.classList.remove('show');
    void flash.offsetWidth; // restart the CSS animation
    flash.classList.add('show');
  }
}

function renderMeters(): void {
  const f = latestFeatures;
  const p = thresholds.punch3d;
  const arm = (side: 'left' | 'right'): HTMLElement => {
    const a = f?.arms[side];
    const reach = a?.reach3d ?? 0;
    const pct = (v: number): string => `${Math.max(0, Math.min(100, v * 100))}%`;
    return h(
      'div',
      { class: 'meter' },
      h('span', { class: 'meter-name' }, side === 'left' ? 'Left arm' : 'Right arm'),
      h(
        'div',
        { class: 'meter-track' },
        h('div', { class: 'meter-mark', style: `left:${pct(p.retractedReach)}` }),
        h('div', { class: 'meter-mark hi', style: `left:${pct(p.extendedReach)}` }),
        h('div', { class: 'meter-fill', style: `width:${pct(reach)}` }),
      ),
      h(
        'span',
        { class: 'meter-vals' },
        a
          ? `${fmt(reach * 100, 0)}% · ${fmt(a.elbowAngle3d, 0)}° · ${fmt(a.radialSpeed3d)} m/s`
          : '–',
      ),
    );
  };
  meterBox.replaceChildren(
    arm('left'),
    arm('right'),
    h(
      'p',
      { class: 'muted small' },
      'Bar = how far the fist is out (thin marks: guard and punch thresholds) · elbow angle · outward speed',
    ),
  );
}

function renderMovement(): void {
  const m = recognizer.movement;
  const t = thresholds.movement;
  // Bar spans ±1.5 shoulder widths.
  const toPct = (v: number): number => 50 + (Math.max(-1.5, Math.min(1.5, v)) / 1.5) * 50;
  moveDot.style.left = `${toPct(m.offset)}%`;
  const zone = moveBar.querySelector<HTMLElement>('.move-zone');
  if (zone) {
    zone.style.left = `${toPct(-t.deadZone)}%`;
    zone.style.width = `${toPct(t.deadZone) - toPct(-t.deadZone)}%`;
  }
  const state = m.current;
  moveLabel.textContent = !m.hasCenter
    ? 'finding your spot…'
    : state === 'forward'
      ? settings.facing === 'right'
        ? 'WALK FORWARD →'
        : '← WALK FORWARD'
      : state === 'back'
        ? settings.facing === 'right'
          ? '← WALK BACK'
          : 'WALK BACK →'
        : 'standing';
  moveBar.dataset['state'] = state;
}

function renderDetections(): void {
  renderMeters();
  const rows = [...counters.entries()].sort(([a], [b]) => a.localeCompare(b));
  countersBox.replaceChildren(
    rows.length === 0
      ? h('p', { class: 'muted' }, 'No detections yet. Try a punch!')
      : h(
          'table',
          {},
          ...rows.map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', {}, String(v)))),
        ),
    rows.length > 0
      ? h(
          'button',
          {
            class: 'small',
            onclick: () => {
              counters.clear();
              detectionLog.length = 0;
            },
          },
          'Clear',
        )
      : '',
  );
  const pipeline = stats.latency.percentile(50);
  logBox.replaceChildren(
    ...detectionLog.map((d) => {
      const motion = d.t - d.onsetT;
      return h(
        'li',
        {},
        h('b', {}, `${d.type} ${d.side}`),
        ` · move→detect ${fmt(motion, 0)} ms · total ≈ ${fmt(motion + pipeline, 0)} ms`,
      );
    }),
  );
}

// ---------------------------------------------------------------- render loop + stats

let lastStatsRender = 0;
let lastRaf = performance.now();

function frame(now: number): void {
  stats.raf.add(now, now - lastRaf);
  lastRaf = now;

  for (const [k, t] of highlights) if (now - t > 250) highlights.delete(k);
  if (latest && latest.frameId !== latestDrawn) {
    latestDrawn = latest.frameId;
    // rAF's timestamp is the frame start, which can be before the result arrived.
    stats.drawLatency.add(now, performance.now() - latest.captureTimeMs);
  }
  drawOverlay(ctx!, latest, { limbs: new Set(highlights.keys()) });

  if (activeTest) updateTest(now);
  if (sideCheck) sideCheck.tick(now);
  renderMovement();
  if (now - lastStatsRender > 250) {
    lastStatsRender = now;
    renderStats(now);
    renderDetections();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

if (
  'PerformanceObserver' in window &&
  PerformanceObserver.supportedEntryTypes?.includes('longtask')
) {
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) stats.longTasks.add(e.startTime + e.duration, e.duration);
  }).observe({ type: 'longtask', buffered: false });
}

function longTaskMsPerSec(now: number): number {
  stats.longTasks.trim(now);
  return (stats.longTasks.mean() * stats.longTasks.count) / 5 || 0;
}

function renderStats(now: number): void {
  const pose = stats.posePresent.mean();
  const items: [string, string, string?][] = [
    [
      'Camera',
      camera ? `${camera.width}×${camera.height} · ${fmt(stats.camera.rate(now))} fps` : 'off',
    ],
    ['Tracking', `${fmt(stats.results.rate(now))} fps`, 'goal ≥ 25'],
    ['Frames skipped', `${fmt(stats.dropped.rate(now))} /s`],
    [
      'Pose model',
      `${fmt(stats.poseMs.percentile(50))} ms (p95 ${fmt(stats.poseMs.percentile(95))})`,
    ],
    [
      'Hands model',
      stats.handsMs.count
        ? `${fmt(stats.handsMs.percentile(50))} ms · ${fmt(stats.handsMs.rate(now))} runs/s`
        : '–',
    ],
    [
      'Frame copy',
      tracker?.config.mode === 'worker' ? `${fmt(stats.prepMs.percentile(50))} ms` : '–',
    ],
    [
      'Latency capture→result',
      `${fmt(stats.latency.percentile(50), 0)} ms (p95 ${fmt(stats.latency.percentile(95), 0)})`,
      'goal ≤ 100',
    ],
    [
      'Latency capture→screen',
      `${fmt(stats.drawLatency.percentile(50), 0)} ms (p95 ${fmt(stats.drawLatency.percentile(95), 0)})`,
    ],
    [
      'Page',
      `${fmt(1000 / stats.raf.mean(), 0)} fps · long tasks ${fmt(longTaskMsPerSec(now), 0)} ms/s`,
      'goal 60 fps',
    ],
    ['Body seen', Number.isFinite(pose) ? `${fmt(pose * 100, 0)}% of frames` : '–'],
  ];
  statsBox.replaceChildren(
    h(
      'table',
      {},
      ...items.map(([k, v, goal]) =>
        h('tr', {}, h('th', {}, k), h('td', {}, v), h('td', { class: 'muted' }, goal ?? '')),
      ),
    ),
  );
}

// ---------------------------------------------------------------- benchmark

function benchmarkPanel(): HTMLElement {
  const btn = h('button', { onclick: () => void runBenchmark(btn) }, 'Run benchmark (~2½ min)');
  return h(
    'section',
    { class: 'panel' },
    h('h2', {}, 'Benchmark'),
    h(
      'p',
      { class: 'muted' },
      'Stand in view (moving a little) while it tries every model / thread / hands combination. The first run downloads the models (about 55 MB).',
    ),
    btn,
    benchBox,
  );
}

const BENCH_CONFIGS: Omit<TrackerConfig, 'wasmBaseUrl'>[] = [
  { model: 'lite', mode: 'main', delegate: 'GPU', hands: 'off' },
  { model: 'lite', mode: 'worker', delegate: 'GPU', hands: 'off' },
  { model: 'full', mode: 'main', delegate: 'GPU', hands: 'off' },
  { model: 'full', mode: 'worker', delegate: 'GPU', hands: 'off' },
  { model: 'heavy', mode: 'worker', delegate: 'GPU', hands: 'off' },
  { model: 'lite', mode: 'worker', delegate: 'GPU', hands: 'always' },
  { model: 'full', mode: 'worker', delegate: 'GPU', hands: 'always' },
  { model: 'full', mode: 'worker', delegate: 'GPU', hands: 'gated' },
  { model: 'lite', mode: 'worker', delegate: 'CPU', hands: 'off' },
];

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function runBenchmark(btn: HTMLButtonElement): Promise<void> {
  if (!camera) {
    setStatus('Start the camera first.', 'error');
    return;
  }
  if (benchmarkRunning || activeTest) return;
  benchmarkRunning = true;
  btn.disabled = true;
  benchmarks.length = 0;
  for (const [i, cfg] of BENCH_CONFIGS.entries()) {
    benchBox.textContent = `Running ${i + 1}/${BENCH_CONFIGS.length}: ${cfg.model} · ${cfg.mode} · ${cfg.delegate} · hands ${cfg.hands}…`;
    try {
      await restartTracker({ ...cfg, wasmBaseUrl: defaultWasmBaseUrl() });
      await sleep(3000); // warm-up
      clearStats();
      await sleep(8000);
      const now = performance.now();
      benchmarks.push({
        config: cfg,
        delegateUsed: trackerInfo?.delegate ?? '?',
        initMs: trackerInfo?.initMs ?? Number.NaN,
        trackingFps: stats.results.rate(now),
        cameraFps: stats.camera.rate(now),
        droppedPerSec: stats.dropped.rate(now),
        poseMsP50: stats.poseMs.percentile(50),
        poseMsP95: stats.poseMs.percentile(95),
        handsMsP50: stats.handsMs.percentile(50),
        prepMsP50: stats.prepMs.percentile(50),
        latencyMsP50: stats.latency.percentile(50),
        latencyMsP95: stats.latency.percentile(95),
        pageFps: 1000 / stats.raf.mean(),
        longTaskMsPerSec: longTaskMsPerSec(now),
        posePresentPct: stats.posePresent.mean() * 100,
      });
    } catch (err) {
      benchmarks.push({
        config: cfg,
        delegateUsed: '-',
        initMs: Number.NaN,
        trackingFps: 0,
        cameraFps: 0,
        droppedPerSec: 0,
        poseMsP50: Number.NaN,
        poseMsP95: Number.NaN,
        handsMsP50: Number.NaN,
        prepMsP50: Number.NaN,
        latencyMsP50: Number.NaN,
        latencyMsP95: Number.NaN,
        pageFps: Number.NaN,
        longTaskMsPerSec: Number.NaN,
        posePresentPct: 0,
        error: String(err),
      });
    }
  }
  benchBox.replaceChildren(benchTable());
  await restartTracker();
  benchmarkRunning = false;
  btn.disabled = false;
}

function benchTable(): HTMLElement {
  return h(
    'table',
    { class: 'grid' },
    h(
      'tr',
      {},
      ...['Config', 'fps', 'pose ms', 'latency ms', 'page fps'].map((t) => h('th', {}, t)),
    ),
    ...benchmarks.map((b) =>
      h(
        'tr',
        {},
        h(
          'td',
          {},
          `${b.config.model} · ${b.config.mode} · ${b.delegateUsed} · hands ${b.config.hands}`,
        ),
        h('td', {}, b.error ? 'error' : fmt(b.trackingFps)),
        h('td', {}, `${fmt(b.poseMsP50)} / ${fmt(b.poseMsP95)}`),
        h('td', {}, `${fmt(b.latencyMsP50, 0)} / ${fmt(b.latencyMsP95, 0)}`),
        h('td', {}, fmt(b.pageFps, 0)),
      ),
    ),
  );
}

// ---------------------------------------------------------------- guided tests

function testsPanel(): HTMLElement {
  renderTests();
  return h(
    'section',
    { class: 'panel' },
    h('h2', {}, 'Guided tests'),
    h(
      'p',
      { class: 'muted' },
      'Do these in order. Stand 2–3 m from the camera with your whole body in view. Each test records your body points so we can tune the detectors later.',
    ),
    testsBox,
    resultsBox,
  );
}

function renderTests(): void {
  testsBox.replaceChildren(
    h(
      'ol',
      { class: 'test-list' },
      ...GUIDED_TESTS.map((def) => {
        const done = testScores.some((s) => s.testId === def.id);
        return h(
          'li',
          { class: done ? 'done' : '' },
          h('span', {}, `${done ? '✓ ' : ''}${def.title}`),
          h('button', { class: 'small', onclick: () => startTest(def) }, done ? 'Redo' : 'Start'),
        );
      }),
    ),
  );
  resultsBox.replaceChildren(
    testScores.length === 0
      ? ''
      : h(
          'table',
          { class: 'grid' },
          h('tr', {}, ...['Test', 'Did', 'Recall', 'False +'].map((t) => h('th', {}, t))),
          ...testScores.map((s) =>
            h(
              'tr',
              {},
              h('td', {}, s.testId),
              h('td', {}, String(s.actual)),
              h(
                'td',
                {},
                Object.entries(s.recall)
                  .map(([k, v]) => `${k} ${fmt(v * 100, 0)}%`)
                  .join(', ') || '–',
              ),
              h(
                'td',
                {},
                Object.entries(s.falsePositives)
                  .map(([k, v]) => `${k} ${v}`)
                  .join(', ') || '0',
              ),
            ),
          ),
        ),
  );
}

function startTest(def: GuidedTestDef): void {
  if (!tracker || !camera) {
    setStatus('Start the camera first.', 'error');
    return;
  }
  if (benchmarkRunning) return;
  activeTest = {
    def,
    phase: 'countdown',
    phaseStart: performance.now(),
    startCapture: 0,
    detections: [],
    frames: [],
    durationS: 0,
  };
  testBanner.classList.remove('hidden');
}

function updateTest(now: number): void {
  const t = activeTest;
  if (!t) return;
  const elapsed = (now - t.phaseStart) / 1000;
  if (t.phase === 'countdown') {
    const left = Math.ceil(5 - elapsed);
    if (left <= 0) {
      t.phase = 'running';
      t.phaseStart = now;
      t.startCapture = latest?.captureTimeMs ?? now;
      recognizer = makeRecognizer(); // also re-centres movement on where you stand now
      features.reset();
      poseFilter.reset();
      renderBanner(t, 'GO!');
    } else {
      renderBanner(t, `Get ready… ${left}`);
    }
  } else if (t.phase === 'running') {
    const left = Math.max(0, t.def.durationS - elapsed);
    if (left <= 0) finishRunning(t, now);
    else renderBanner(t, `${fmt(left, 0)} s left`);
  }
}

let lastBannerKey = '';
function renderBanner(t: ActiveTest, timer: string): void {
  const key = `${t.def.id}|${t.phase}|${timer}`;
  if (key === lastBannerKey) return;
  lastBannerKey = key;
  testBanner.replaceChildren(
    h('h3', {}, t.def.title),
    h('p', {}, t.def.instructions),
    h('div', { class: 'timer' }, timer),
    t.phase === 'running'
      ? h('button', { onclick: () => finishRunning(t, performance.now()) }, 'Done early')
      : h('button', { onclick: cancelTest }, 'Cancel'),
  );
}

function finishRunning(t: ActiveTest, now: number): void {
  t.phase = 'review';
  t.durationS = (now - t.phaseStart) / 1000;
  lastBannerKey = '';
  const expected = t.def.target?.count ?? 0;
  const input = h('input', { type: 'number', min: 0, value: String(expected), class: 'actual' });
  testBanner.replaceChildren(
    h('h3', {}, `${t.def.title}: finished`),
    t.def.target
      ? h('label', {}, 'How many did you actually do? ', input)
      : h(
          'p',
          {},
          'You were not supposed to do any moves, so anything detected counts as a false positive.',
        ),
    h(
      'div',
      { class: 'row-buttons' },
      h(
        'button',
        {
          class: 'primary',
          onclick: () => saveTest(t, t.def.target ? Number(input.value) : 0),
        },
        'Save result',
      ),
      h('button', { onclick: cancelTest }, 'Discard'),
    ),
  );
}

function saveTest(t: ActiveTest, actual: number): void {
  const score = scoreTest(t.def, t.detections, Number.isFinite(actual) ? actual : 0, t.durationS);
  const existing = testScores.findIndex((s) => s.testId === t.def.id);
  if (existing >= 0) testScores.splice(existing, 1, score);
  else testScores.push(score);
  const recIdx = recordings.findIndex((r) => r.testId === t.def.id);
  const rec: Recording = {
    testId: t.def.id,
    startedAt: new Date().toISOString(),
    frames: t.frames,
  };
  if (recIdx >= 0) recordings.splice(recIdx, 1, rec);
  else recordings.push(rec);
  cancelTest();
  renderTests();
}

function cancelTest(): void {
  activeTest = null;
  lastBannerKey = '';
  testBanner.classList.add('hidden');
}

// ---------------------------------------------------------------- side check

interface SideCheck {
  onPose(pose: NonNullable<TrackingSample['pose']>): void;
  tick(now: number): void;
}
let sideCheck: SideCheck | null = null;

/**
 * Asks the player to raise their RIGHT hand, then checks which MediaPipe wrist went up.
 * If MediaPipe's "left" wrist is the raised one, the camera image is mirrored: swap sides.
 */
function startSideCheck(done: (swapped: boolean) => void): void {
  if (!tracker || !camera || activeTest || benchmarkRunning) {
    setStatus('Start the camera first (and finish any running test).', 'error');
    return;
  }
  const start = performance.now();
  let votes = 0;
  let samples = 0;
  testBanner.classList.remove('hidden');
  const show = (title: string, text: string): void =>
    testBanner.replaceChildren(h('h3', {}, title), h('p', {}, text));
  sideCheck = {
    onPose(pose) {
      const t = performance.now() - start;
      if (t < 3000 || t > 5000) return;
      const lw = pose.image[POSE.leftWrist];
      const rw = pose.image[POSE.rightWrist];
      const nose = pose.image[POSE.nose];
      if (!lw || !rw || !nose) return;
      samples++;
      // Image y grows downward: the raised wrist has the smaller y.
      if (rw.y < nose.y && rw.y < lw.y) votes++;
      else if (lw.y < nose.y && lw.y < rw.y) votes--;
    },
    tick(now) {
      const t = now - start;
      if (t < 3000) {
        show(
          'Left / right check',
          `Raise your RIGHT hand high above your head and keep it there… ${Math.ceil((3000 - t) / 1000)}`,
        );
      } else if (t < 5000) {
        show('Left / right check', 'Hold it…');
      } else {
        sideCheck = null;
        if (samples < 10 || Math.abs(votes) < samples * 0.6) {
          show(
            'Left / right check',
            'Could not tell which hand was raised. Make sure your whole upper body is visible and try again.',
          );
        } else {
          const swapped = votes < 0;
          done(swapped);
          show(
            'Left / right check',
            swapped
              ? 'Your camera mirrors the image, so left and right are now swapped to match you.'
              : 'Left and right are correct for your camera.',
          );
        }
        setTimeout(() => {
          if (!activeTest) testBanner.classList.add('hidden');
        }, 3500);
      }
    },
  };
}

// ---------------------------------------------------------------- report

function buildReport(): FullReport {
  return {
    kind: 'motion-fighter-m1-spike-report',
    version: 1,
    appVersion: __APP_VERSION__,
    createdAt: new Date().toISOString(),
    environment: collectEnvironment(
      camera
        ? {
            label: camera.label,
            width: camera.width,
            height: camera.height,
            fps: stats.camera.rate(performance.now()),
          }
        : null,
    ),
    config: {
      mode: settings.mode,
      model: settings.model,
      delegate: settings.delegate,
      hands: settings.hands,
    },
    thresholds,
    benchmarks,
    tests: testScores,
    recordings,
  };
}

function reportPanel(): HTMLElement {
  const note = h('p', { class: 'muted' });
  return h(
    'section',
    { class: 'panel' },
    h('h2', {}, 'Report'),
    h(
      'p',
      { class: 'muted' },
      'When you are done: copy the summary and paste it into the chat, and download the full report (it includes the recordings) into the repo folder docs/spike/.',
    ),
    h(
      'div',
      { class: 'row-buttons' },
      h(
        'button',
        {
          class: 'primary',
          onclick: () => {
            const { recordings: _omit, ...rest } = buildReport();
            const text = summaryMarkdown(rest);
            navigator.clipboard.writeText(text).then(
              () => (note.textContent = 'Summary copied to clipboard.'),
              () => {
                download('m1-spike-summary.md', text, 'text/markdown');
                note.textContent = 'Clipboard blocked, so the summary was downloaded instead.';
              },
            );
          },
        },
        'Copy summary',
      ),
      h(
        'button',
        {
          onclick: () => {
            const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
            download(`m1-spike-report-${stamp}.json`, JSON.stringify(buildReport()));
            note.textContent = `Downloaded (${recordings.length} recordings).`;
          },
        },
        'Download full report',
      ),
    ),
    note,
  );
}

// Make percentile available for quick console checks while tuning.
Object.assign(window, { mfLab: { stats, percentile, buildReport } });
