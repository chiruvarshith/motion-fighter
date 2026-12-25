/**
 * Sign Lab: phase 2 of the Sign Translator plan (docs/sign/PLAN.md). Runs hand, face and
 * body tracking together and measures whether they're fast and steady enough for signing.
 */
import '@/lab/lab.css';
import './sign.css';
import { download, h, select } from '@/lab/dom';
import { collectEnvironment, type EnvironmentInfo } from '@/lab/report';
import { CameraError, onVideoFrames, startCamera, type CameraHandle } from '@/tracking/camera';
import { HAND_BONES, POSE } from '@/tracking/landmarks';
import { defaultWasmBaseUrl, MODEL_SIZES_MB } from '@/tracking/models';
import type { Delegate } from '@/tracking/types';
import { fmt, RollingStat } from '@/util/stats';
import { COUNTDOWN_MS, SIGN_TESTS, TOTAL_TEST_MS, type SignTestDef } from './guided';
import {
  SignTracker,
  tasksFor,
  type SignSample,
  type SignTrackerConfig,
  type SignTrackerInfo,
  type TrackerSettings,
} from './signTracker';
import {
  pickBest,
  SPEED_MEASURE_MS,
  SPEED_SETUPS,
  SPEED_WARMUP_MS,
  type SpeedResult,
  type SpeedSetup,
} from './setups';
import {
  gate2,
  pctStr,
  SegmentStats,
  SIDES,
  type GateCheck,
  type HandMatch,
  type SegmentSummary,
  type Side,
} from './stats';
import { SIGN_TASKS, type SignTask } from './taskCore';

// ---------------------------------------------------------------- settings

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
interface Settings extends Mutable<TrackerSettings> {
  resolution: '640x480' | '1280x720';
  /** Keep body and hand points of the guided tests in the report (for replay; stays local). */
  record: boolean;
}
const SETTINGS_KEY = 'mf.sign.settings.v2';
const DEFAULTS: Settings = {
  layout: 'parallel',
  poseModel: 'lite',
  face: true,
  delegates: { pose: 'GPU', hands: 'GPU', face: 'GPU' },
  faceEvery: 1,
  // Lower than MediaPipe's 0.5: first run lost raised hands in 12–49 % of frames.
  handConfidence: 0.3,
  inFlight: 2,
  resolution: '640x480',
  record: false,
};
function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const saved = raw ? (JSON.parse(raw) as Partial<Settings>) : {};
    return { ...DEFAULTS, ...saved, delegates: { ...DEFAULTS.delegates, ...saved.delegates } };
  } catch {
    return { ...DEFAULTS };
  }
}
const settings = loadSettings();
const saveSettings = (): void => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

/** Debug only (tests): shortens every countdown and test, e.g. 0.05. */
const TIME_SCALE = Number(localStorage.getItem('mf.sign.timeScale') ?? '1') || 1;

const SIDE_COLOR: Record<Side, string> = { left: '#f97316', right: '#38bdf8' };

// ---------------------------------------------------------------- state

let camera: CameraHandle | null = null;
let tracker: SignTracker | null = null;
let info: SignTrackerInfo | null = null;
let stopFrames: (() => void) | null = null;
let latest: { sample: SignSample; matches: Record<Side, HandMatch> } | null = null;
/** The settings the running tracker was started with (the speed test changes them). */
let running: TrackerSettings = settings;

const live = {
  camera: new RollingStat(3000),
  results: new RollingStat(3000),
  latency: new RollingStat(3000),
  coverage: new RollingStat(5000),
  task: Object.fromEntries(SIGN_TASKS.map((t) => [t, new RollingStat(3000)])) as Record<
    string,
    RollingStat
  >,
};

interface Run {
  index: number;
  phase: 'countdown' | 'recording';
  phaseEndsAt: number;
  overall: SegmentStats;
  current: SegmentStats;
  done: { def: SignTestDef; summary: SegmentSummary }[];
  startedAt: number;
  frames: RecordedSignFrame[];
}
let run: Run | null = null;

/** Compact body + hand points for offline replay (only when "record" is on). */
interface RecordedSignFrame {
  /** ms since the run started (result time). */
  t: number;
  /** ms from capture to result. */
  lat: number;
  test: string;
  /** 33 body points: x, y, visibility. */
  pose: number[][] | null;
  hands: { label: 'Left' | 'Right'; score: number; points: number[][] }[];
}
const r4 = (n: number): number => Math.round(n * 1e4) / 1e4;

interface Speed {
  index: number;
  phase: 'loading' | 'warmup' | 'measure';
  phaseEndsAt: number;
  stats: SegmentStats;
  results: SpeedResult[];
}
let speed: Speed | null = null;
let speedResults: SpeedResult[] | null = null;
let lastResult: {
  overall: SegmentSummary;
  segments: { id: string; title: string; summary: SegmentSummary }[];
  gate: GateCheck[];
  environment: EnvironmentInfo;
  createdAt: string;
} | null = null;

// ---------------------------------------------------------------- DOM

const video = h('video', { class: 'cam', muted: true, playsInline: true });
const canvas = h('canvas', { class: 'overlay' });
const banner = h('div', { class: 'test-banner hidden' });
const stage = h('div', { class: 'stage' }, h('div', { class: 'mirror' }, video, canvas), banner);
const status = h('div', { class: 'status' }, 'Camera off.');
const statsEl = h('div', { class: 'stats' });
const handChips = h('div', { class: 'sign-chips' });
const startBtn = h('button', { class: 'primary', onclick: () => void start() }, 'Start camera');
const testBtn = h(
  'button',
  { class: 'primary', disabled: true, onclick: () => startRun() },
  `Run the 5 tests (${Math.round(TOTAL_TEST_MS / 1000)} s)`,
);
const speedBtn = h(
  'button',
  { disabled: true, onclick: () => void runSpeedTest() },
  `Speed test (${SPEED_SETUPS.length} setups, about ${Math.round((SPEED_SETUPS.length * (SPEED_WARMUP_MS + SPEED_MEASURE_MS + 4000)) / 1000)} s)`,
);
const results = h('div', { class: 'panel hidden' });
const speedPanel = h('div', { class: 'panel hidden' });

function settingRow(label: string, control: HTMLElement): HTMLElement {
  return h('div', { class: 'row' }, h('span', {}, label), control);
}
const onSetting = (): void => {
  saveSettings();
  if (camera) void restartTracker();
};
const settingsPanel = h(
  'div',
  { class: 'panel' },
  h('h2', {}, 'Setup'),
  settingRow(
    'Workers',
    select(
      [
        { value: 'parallel', label: 'One per tracker (parallel)' },
        { value: 'shared', label: 'All in one worker' },
      ],
      settings.layout,
      (v) => {
        settings.layout = v;
        onSetting();
      },
    ),
  ),
  settingRow(
    'Body model',
    select(
      [
        { value: 'lite', label: `Lite (${MODEL_SIZES_MB.lite} MB)` },
        { value: 'full', label: `Full (${MODEL_SIZES_MB.full} MB)` },
      ],
      settings.poseModel,
      (v) => {
        settings.poseModel = v;
        onSetting();
      },
    ),
  ),
  settingRow(
    'Face tracking',
    select(
      [
        { value: 'on', label: `On (${MODEL_SIZES_MB.face} MB)` },
        { value: 'off', label: 'Off' },
      ],
      settings.face ? 'on' : 'off',
      (v) => {
        settings.face = v === 'on';
        onSetting();
      },
    ),
  ),
  ...(['pose', 'hands', 'face'] as const).map((task) =>
    settingRow(
      `${{ pose: 'Body', hands: 'Hands', face: 'Face' }[task]} tracker on`,
      select(
        [
          { value: 'GPU', label: 'GPU (falls back to CPU)' },
          { value: 'CPU', label: 'CPU' },
        ],
        settings.delegates[task],
        (v: Delegate) => {
          settings.delegates = { ...settings.delegates, [task]: v };
          onSetting();
        },
      ),
    ),
  ),
  settingRow(
    'Face tracker runs',
    select(
      [
        { value: '1', label: 'Every frame' },
        { value: '2', label: 'Every other frame' },
      ],
      String(settings.faceEvery) as '1' | '2',
      (v) => {
        settings.faceEvery = Number(v);
        onSetting();
      },
    ),
  ),
  settingRow(
    'Frames at once',
    select(
      [
        { value: '2', label: '2 (overlapped)' },
        { value: '1', label: '1 (wait for all trackers)' },
      ],
      String(settings.inFlight) as '1' | '2',
      (v) => {
        settings.inFlight = Number(v);
        onSetting();
      },
    ),
  ),
  settingRow(
    'Hand sensitivity',
    select(
      [
        { value: '0.3', label: 'High (holds on longer)' },
        { value: '0.5', label: 'Normal (MediaPipe default)' },
      ],
      String(settings.handConfidence) as '0.3' | '0.5',
      (v) => {
        settings.handConfidence = Number(v);
        onSetting();
      },
    ),
  ),
  settingRow(
    'Save body + hand points',
    select(
      [
        { value: 'off', label: 'No (numbers only)' },
        { value: 'on', label: 'Yes, for replay (keep private)' },
      ],
      settings.record ? 'on' : 'off',
      (v) => {
        settings.record = v === 'on';
        saveSettings();
      },
    ),
  ),
  settingRow(
    'Camera size',
    select(
      [
        { value: '640x480', label: '640 × 480' },
        { value: '1280x720', label: '1280 × 720' },
      ],
      settings.resolution,
      (v) => {
        settings.resolution = v;
        saveSettings();
        if (camera) void start();
      },
    ),
  ),
);

const app = document.getElementById('app');
if (!app) throw new Error('#app missing');
app.append(
  h(
    'header',
    {},
    h('h1', {}, 'Sign Lab · phase 2 tracking test'),
    h(
      'p',
      { class: 'privacy' },
      'Video stays on this device. Reports hold numbers only, unless you turn on saving body + hand points.',
    ),
    h('a', { class: 'back', href: import.meta.env.BASE_URL }, '← Home'),
  ),
  h(
    'main',
    {},
    h(
      'section',
      {},
      stage,
      h('div', { class: 'controls' }, startBtn, speedBtn, testBtn, status),
      handChips,
      h(
        'p',
        { class: 'sign-help' },
        'Sit about an arm’s length or more from the camera, with your head, chest and both hands in view. ' +
          'Orange is your left hand, blue your right.',
      ),
    ),
    h(
      'aside',
      {},
      settingsPanel,
      h('div', { class: 'panel' }, h('h2', {}, 'Live (last few seconds)'), statsEl),
      speedPanel,
      results,
    ),
  ),
);

// ---------------------------------------------------------------- camera & tracker

function setStatus(text: string, error = false): void {
  status.textContent = text;
  status.classList.toggle('error', error);
}

async function start(): Promise<void> {
  startBtn.disabled = true;
  try {
    stopFrames?.();
    camera?.stop();
    const [width = 640, height = 480] = settings.resolution.split('x').map(Number);
    setStatus('Starting camera…');
    camera = await startCamera(video, { width, height, frameRate: 30 });
    canvas.width = camera.width;
    canvas.height = camera.height;
    await restartTracker();
    stopFrames = onVideoFrames(video, onFrame);
    startBtn.textContent = 'Restart camera';
  } catch (err) {
    const msg =
      err instanceof CameraError ? err.message : err instanceof Error ? err.message : String(err);
    setStatus(`Couldn’t start: ${msg}`, true);
  } finally {
    startBtn.disabled = false;
  }
}

function setButtons(): void {
  const idle = tracker !== null && !run && !speed;
  testBtn.disabled = !idle;
  speedBtn.disabled = !idle;
}

async function restartTracker(use: TrackerSettings = settings): Promise<void> {
  if (!speed) cancelRun();
  tracker?.dispose();
  tracker = null;
  info = null;
  setButtons();
  running = use;
  const config: SignTrackerConfig = { ...use, wasmBaseUrl: defaultWasmBaseUrl() };
  const next = new SignTracker(config);
  const mb =
    MODEL_SIZES_MB[use.poseModel] + MODEL_SIZES_MB.hands + (use.face ? MODEL_SIZES_MB.face : 0);
  setStatus(`Loading trackers (about ${mb.toFixed(0)} MB the first time)…`);
  next.onResult = onResult;
  next.onError = (m) => setStatus(`Tracking error: ${m}`, true);
  info = await next.init();
  tracker = next;
  Object.values(live).forEach((s) => s instanceof RollingStat && s.clear());
  Object.values(live.task).forEach((s) => s.clear());
  const used = Object.entries(info.delegates)
    .map(([t, d]) => `${t} ${d}`)
    .join(' · ');
  setStatus(
    `Tracking: ${tasksFor(use).join(' + ')} · ${use.layout} · ${used} · ${use.inFlight} at once` +
      (use.face && use.faceEvery > 1 ? ` · face every ${use.faceEvery}` : ''),
  );
  setButtons();
}

function onFrame(frameId: number, captureTimeMs: number, now: number): void {
  live.camera.add(now, 1);
  tracker?.submit(video, frameId, captureTimeMs);
}

function aspect(): number {
  return camera ? camera.width / camera.height : 4 / 3;
}

function onResult(sample: SignSample): void {
  const t = sample.resultTimeMs;
  live.results.add(t, 1);
  live.latency.add(t, sample.resultTimeMs - sample.captureTimeMs);
  for (const [task, ms] of Object.entries(sample.ms)) live.task[task]?.add(t, ms);

  let matches: Record<Side, HandMatch>;
  if (run?.phase === 'recording') {
    run.overall.add(sample);
    matches = run.current.add(sample);
    if (settings.record) run.frames.push(recordSign(run, sample));
  } else if (speed?.phase === 'measure') {
    matches = speed.stats.add(sample);
  } else {
    matches = new SegmentStats(aspect()).add(sample);
  }
  for (const side of SIDES) {
    if (matches[side].expected) live.coverage.add(t, matches[side].hand ? 1 : 0);
  }
  latest = { sample, matches };
}

function recordSign(r: Run, sample: SignSample): RecordedSignFrame {
  return {
    t: Math.round(sample.resultTimeMs - r.startedAt),
    lat: Math.round(sample.resultTimeMs - sample.captureTimeMs),
    test: SIGN_TESTS[r.index]?.id ?? '?',
    pose: sample.pose ? sample.pose.image.map((p) => [r4(p.x), r4(p.y), r4(p.v)]) : null,
    hands: sample.hands.map((hd) => ({
      label: hd.handedness,
      score: hd.score,
      points: hd.image.map((p) => [r4(p.x), r4(p.y), r4(p.z)]),
    })),
  };
}

// ---------------------------------------------------------------- speed test

async function runSpeedTest(): Promise<void> {
  if (!tracker || run || speed) return;
  speedPanel.classList.add('hidden');
  const base: TrackerSettings = { ...settings };
  speed = {
    index: 0,
    phase: 'loading',
    phaseEndsAt: 0,
    stats: new SegmentStats(aspect()),
    results: [],
  };
  setButtons();
  try {
    for (let i = 0; i < SPEED_SETUPS.length; i++) {
      const setup = SPEED_SETUPS[i];
      if (!setup || !speed) break;
      speed.index = i;
      speed.phase = 'loading';
      await restartTracker({ ...base, ...setup.patch });
      if (!speed) break;
      speed.phase = 'warmup';
      speed.phaseEndsAt = performance.now() + SPEED_WARMUP_MS * TIME_SCALE;
      await waitUntil(() => !speed || performance.now() >= speed.phaseEndsAt);
      if (!speed) break;
      speed.stats = new SegmentStats(aspect());
      speed.phase = 'measure';
      speed.phaseEndsAt = performance.now() + SPEED_MEASURE_MS * TIME_SCALE;
      // Keep measuring until there are enough frames to judge (slow machines), up to 3× as long.
      const hardStop = performance.now() + 3 * SPEED_MEASURE_MS * TIME_SCALE;
      const minFrames = TIME_SCALE < 1 ? 3 : 20;
      await waitUntil(
        () =>
          !speed ||
          performance.now() >= hardStop ||
          (performance.now() >= speed.phaseEndsAt && speed.stats.count >= minFrames),
      );
      if (!speed) break;
      speed.results.push({ setup, summary: speed.stats.summary() });
    }
    speedResults = speed?.results ?? null;
  } catch (err) {
    setStatus(`Speed test failed: ${err instanceof Error ? err.message : String(err)}`, true);
  } finally {
    speed = null;
    banner.classList.add('hidden');
    await restartTracker(settings);
    renderSpeed();
  }
}

function waitUntil(done: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const check = (): void => (done() ? resolve() : void setTimeout(check, 50));
    check();
  });
}

function tickSpeed(now: number): void {
  if (!speed) return;
  const setup = SPEED_SETUPS[speed.index];
  const left = Math.max(0, speed.phaseEndsAt - now) / 1000;
  const label =
    speed.phase === 'loading'
      ? 'Starting trackers…'
      : speed.phase === 'warmup'
        ? 'Warming up…'
        : `Measuring… ${left.toFixed(1)} s`;
  banner.replaceChildren(
    h('h3', {}, `Speed test ${speed.index + 1} of ${SPEED_SETUPS.length}: ${setup?.title ?? ''}`),
    h(
      'p',
      {},
      'Keep both hands raised in front of your chest and move them as if signing, the whole time.',
    ),
    h('div', { class: 'timer' }, label),
    h('button', { onclick: () => (speed = null) }, 'Stop'),
  );
  banner.classList.remove('hidden');
}

function applySetup(setup: SpeedSetup): void {
  Object.assign(settings, setup.patch);
  saveSettings();
  // The setting dropdowns were built from the old values: rebuild the page state simply.
  window.location.reload();
}

function speedMarkdown(): string {
  if (!speedResults) return '';
  const best = pickBest(speedResults);
  return [
    `## Sign Lab speed test (${new Date().toISOString().slice(0, 16)})`,
    '',
    '| Setup | fps | Delay median / 95 % | body / hands / face ms | Hands tracked |',
    '| --- | --- | --- | --- | --- |',
    ...speedResults.map((r) => {
      const t = (k: SignTask): string => fmt(r.summary.taskMs[k]?.p50 ?? NaN, 0);
      return (
        `| ${r.setup === best?.setup ? '**' + r.setup.title + '**' : r.setup.title} | ${fmt(r.summary.fps)} | ` +
        `${fmt(r.summary.latencyMs.p50, 0)} / ${fmt(r.summary.latencyMs.p95, 0)} ms | ` +
        `${t('pose')} / ${t('hands')} / ${t('face')} | ${pctStr(r.summary.hands.coverage)} |`
      );
    }),
    '',
    `Hand sensitivity ${settings.handConfidence}, workers ${settings.layout}, body model ${settings.poseModel}.`,
  ].join('\n');
}

function renderSpeed(): void {
  if (!speedResults || speedResults.length === 0) return;
  const best = pickBest(speedResults);
  speedPanel.replaceChildren(
    h('h2', {}, 'Speed test'),
    h(
      'table',
      { class: 'sign-table' },
      h(
        'tr',
        {},
        h('th', {}, 'Setup'),
        h('th', {}, 'fps'),
        h('th', {}, 'Delay'),
        h('th', {}, 'Hands'),
        h('th', {}, ''),
      ),
      ...speedResults.map((r) =>
        h(
          'tr',
          { class: r.setup === best?.setup ? 'ok' : '' },
          h('td', {}, `${r.setup === best?.setup ? '★ ' : ''}${r.setup.title}`),
          h('td', {}, fmt(r.summary.fps)),
          h('td', {}, `${fmt(r.summary.latencyMs.p50, 0)} ms`),
          h('td', {}, pctStr(r.summary.hands.coverage)),
          h('td', {}, h('button', { onclick: () => applySetup(r.setup) }, 'Use')),
        ),
      ),
    ),
    h(
      'div',
      { class: 'row-buttons' },
      h(
        'button',
        {
          onclick: (e: Event) => {
            const btn = e.currentTarget as HTMLButtonElement;
            void navigator.clipboard.writeText(speedMarkdown()).then(() => {
              btn.textContent = 'Copied';
            });
          },
        },
        'Copy speed results',
      ),
    ),
  );
  speedPanel.classList.remove('hidden');
}

// ---------------------------------------------------------------- guided tests

function startRun(): void {
  if (!tracker) return;
  results.classList.add('hidden');
  run = {
    index: 0,
    phase: 'countdown',
    phaseEndsAt: performance.now() + COUNTDOWN_MS * TIME_SCALE,
    overall: new SegmentStats(aspect()),
    current: new SegmentStats(aspect(), SIGN_TESTS[0]?.still ?? false),
    done: [],
    startedAt: performance.now(),
    frames: [],
  };
  setButtons();
}

function cancelRun(): void {
  run = null;
  banner.classList.add('hidden');
}

function tickRun(now: number): void {
  if (!run) return;
  const def = SIGN_TESTS[run.index];
  if (!def) return;
  if (now >= run.phaseEndsAt) {
    if (run.phase === 'countdown') {
      run.phase = 'recording';
      run.phaseEndsAt = now + def.durationMs * TIME_SCALE;
    } else {
      run.done.push({ def, summary: run.current.summary() });
      run.index += 1;
      const next = SIGN_TESTS[run.index];
      if (!next) {
        finishRun(run);
        return;
      }
      run.phase = 'countdown';
      run.phaseEndsAt = now + COUNTDOWN_MS * TIME_SCALE;
      run.current = new SegmentStats(aspect(), next.still ?? false);
    }
  }
  const left = Math.max(0, run.phaseEndsAt - now) / 1000;
  const label =
    run.phase === 'countdown' ? `Get ready… ${Math.ceil(left)}` : `${left.toFixed(1)} s`;
  banner.replaceChildren(
    h('h3', {}, `Test ${run.index + 1} of ${SIGN_TESTS.length}: ${def.title}`),
    h('p', {}, def.instruction),
    h('div', { class: 'timer' }, label),
    h(
      'button',
      {
        onclick: () => {
          cancelRun();
          setButtons();
        },
      },
      'Stop',
    ),
  );
  banner.classList.remove('hidden');
}

function finishRun(r: Run): void {
  run = null;
  banner.classList.add('hidden');
  setButtons();
  recordedFrames = settings.record ? r.frames : null;
  const overall = r.overall.summary();
  const segments = r.done.map((d) => ({ id: d.def.id, title: d.def.title, summary: d.summary }));
  const cam = camera;
  const cameraFps = cam?.frameRate ?? 30;
  lastResult = {
    overall,
    segments,
    gate: gate2(overall, segments, cameraFps),
    environment: collectEnvironment(
      cam ? { label: cam.label, width: cam.width, height: cam.height, fps: cameraFps } : null,
    ),
    createdAt: new Date().toISOString(),
  };
  renderResults();
}

let recordedFrames: RecordedSignFrame[] | null = null;

function report(): object {
  return {
    kind: 'motion-fighter-sign-spike',
    version: 2,
    ...lastResult,
    config: running,
    trackerInfo: info,
    speedTest: speedResults?.map((r) => ({
      id: r.setup.id,
      title: r.setup.title,
      summary: r.summary,
    })),
    ...(recordedFrames ? { frames: recordedFrames } : {}),
  };
}

function summaryMarkdown(): string {
  if (!lastResult) return '';
  const r = lastResult;
  const e = r.environment;
  const o = r.overall;
  const lines = [
    `## Sign Lab phase 2 report (${r.createdAt.slice(0, 16)})`,
    '',
    `- Browser: ${e.userAgent}`,
    `- Machine: ${e.cores} cores, ${e.memoryGB ?? '?'} GB, GPU ${e.gpu}`,
    `- Camera: ${e.camera ? `${e.camera.width}×${e.camera.height} @ ${fmt(e.camera.fps, 0)} fps` : '?'}`,
    `- Setup: ${tasksFor(running).join(' + ')}, ${running.layout}, body ${running.poseModel}, ` +
      `${running.inFlight} frame(s) at once, face every ${running.faceEvery}, hand sensitivity ${running.handConfidence}` +
      (info ? `, processors ${JSON.stringify(info.delegates)}` : ''),
    `- Overall: ${fmt(o.fps)} fps, delay ${fmt(o.latencyMs.p50, 0)} / ${fmt(o.latencyMs.p95, 0)} ms (median / 95 %)` +
      `, per tracker ${Object.entries(o.taskMs)
        .map(([t, p]) => `${t} ${fmt(p.p50, 0)} ms`)
        .join(', ')}`,
    '',
    '| Test | fps | Hands tracked | Missed: no hand / not paired | Both raised: 0 / 1 / 2 hands seen | Longest gap | Label right | Jitter |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...r.segments.map((s) => {
      const hd = s.summary.hands;
      return (
        `| ${s.title} | ${fmt(s.summary.fps)} | ${pctStr(hd.coverage)} | ${hd.missDetector} / ${hd.missPairing} | ` +
        `${hd.bothRaisedSeen.join(' / ')} | ${fmt(hd.longestGapMs, 0)} ms | ${pctStr(hd.labelAsGiven)} | ` +
        `${s.summary.jitter === null ? '–' : fmt(s.summary.jitter, 3)} |`
      );
    }),
    '',
    `Gate 2: ${r.gate.every((g) => g.pass) ? '**PASS**' : '**not yet**'}`,
    ...r.gate.map((g) => `- ${g.pass ? '✅' : '❌'} ${g.label}: ${g.value} (target ${g.target})`),
  ];
  return lines.join('\n');
}

function renderResults(): void {
  if (!lastResult) return;
  const r = lastResult;
  const pass = r.gate.every((g) => g.pass);
  results.replaceChildren(
    h('h2', {}, 'Results'),
    h(
      'p',
      { class: pass ? 'sign-pass' : 'sign-fail' },
      pass ? 'Gate 2 passed' : 'Gate 2 not passed yet',
    ),
    h(
      'table',
      { class: 'sign-table' },
      h('tr', {}, h('th', {}, 'Check'), h('th', {}, 'Result'), h('th', {}, 'Target')),
      ...r.gate.map((g) =>
        h(
          'tr',
          { class: g.pass ? 'ok' : 'bad' },
          h('td', {}, `${g.pass ? '✓' : '✗'} ${g.label}`),
          h('td', {}, g.value),
          h('td', {}, g.target),
        ),
      ),
    ),
    h(
      'div',
      { class: 'row-buttons' },
      h(
        'button',
        {
          onclick: () =>
            download(
              `sign-spike-${r.createdAt.slice(0, 16).replace(/[:T]/g, '-')}.json`,
              JSON.stringify(report(), null, 2),
            ),
        },
        'Download report',
      ),
      h(
        'button',
        {
          onclick: (e: Event) => {
            const btn = e.currentTarget as HTMLButtonElement;
            void navigator.clipboard.writeText(summaryMarkdown()).then(() => {
              btn.textContent = 'Copied';
            });
          },
        },
        'Copy summary',
      ),
      h('button', { onclick: () => startRun() }, 'Run again'),
    ),
  );
  results.classList.remove('hidden');
}

// ---------------------------------------------------------------- drawing & live stats

const UPPER_BODY: readonly (readonly [number, number])[] = [
  [POSE.leftShoulder, POSE.rightShoulder],
  [POSE.leftShoulder, POSE.leftElbow],
  [POSE.leftElbow, POSE.leftWrist],
  [POSE.rightShoulder, POSE.rightElbow],
  [POSE.rightElbow, POSE.rightWrist],
];

function draw(): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width: w, height: hgt } = canvas;
  ctx.clearRect(0, 0, w, hgt);
  if (!latest) return;
  const { sample, matches } = latest;
  const scale = w / 640;
  ctx.lineCap = 'round';

  const face = sample.face?.image ?? [];
  ctx.fillStyle = 'rgba(236,235,242,0.55)';
  for (let i = 0; i < face.length; i += 3) {
    const p = face[i];
    if (p) ctx.fillRect(p.x * w - scale, p.y * hgt - scale, 2 * scale, 2 * scale);
  }

  const img = sample.pose?.image;
  if (img) {
    ctx.strokeStyle = 'rgba(236,235,242,0.6)';
    ctx.lineWidth = 3 * scale;
    for (const [a, b] of UPPER_BODY) {
      const pa = img[a];
      const pb = img[b];
      if (!pa || !pb || Math.min(pa.v, pb.v) < 0.3) continue;
      ctx.beginPath();
      ctx.moveTo(pa.x * w, pa.y * hgt);
      ctx.lineTo(pb.x * w, pb.y * hgt);
      ctx.stroke();
    }
  }

  for (const hand of sample.hands) {
    const side = SIDES.find((s) => matches[s].hand === hand);
    ctx.strokeStyle = side ? SIDE_COLOR[side] : '#8a8794';
    ctx.lineWidth = 2.5 * scale;
    for (const [a, b] of HAND_BONES) {
      const pa = hand.image[a];
      const pb = hand.image[b];
      if (!pa || !pb) continue;
      ctx.beginPath();
      ctx.moveTo(pa.x * w, pa.y * hgt);
      ctx.lineTo(pb.x * w, pb.y * hgt);
      ctx.stroke();
    }
  }
}

function renderLive(now: number): void {
  const taskLines = SIGN_TASKS.filter((t) => live.task[t]?.count).map((t) =>
    h(
      'div',
      { class: 'row' },
      h('span', {}, `${t} tracker`),
      h('b', {}, `${fmt(live.task[t]?.percentile(50) ?? NaN, 0)} ms`),
    ),
  );
  const cov = live.coverage.count > 0 ? live.coverage.mean() : Number.NaN;
  statsEl.replaceChildren(
    h(
      'div',
      { class: 'row' },
      h('span', {}, 'Camera'),
      h('b', {}, `${fmt(live.camera.rate(now))} fps`),
    ),
    h(
      'div',
      { class: 'row' },
      h('span', {}, 'Tracking'),
      h('b', {}, `${fmt(live.results.rate(now))} fps`),
    ),
    h(
      'div',
      { class: 'row' },
      h('span', {}, 'Delay, median / 95 %'),
      h(
        'b',
        {},
        `${fmt(live.latency.percentile(50), 0)} / ${fmt(live.latency.percentile(95), 0)} ms`,
      ),
    ),
    ...taskLines,
    h('div', { class: 'row' }, h('span', {}, 'Raised hands tracked'), h('b', {}, pctStr(cov))),
  );
  const m = latest?.matches;
  handChips.replaceChildren(
    ...SIDES.map((side) => {
      const s = m?.[side];
      const state = !s?.expected ? 'down' : s.hand ? 'ok' : 'lost';
      const text = { down: 'not raised', ok: 'tracked', lost: 'LOST' }[state];
      return h(
        'span',
        { class: `sign-chip ${state}`, style: `--c:${SIDE_COLOR[side]}` },
        `${side === 'left' ? 'Left' : 'Right'} hand: ${text}`,
      );
    }),
  );
}

let lastLive = 0;
function frame(now: number): void {
  tickRun(now);
  tickSpeed(now);
  draw();
  if (now - lastLive > 250) {
    lastLive = now;
    renderLive(now);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Debug handle for tests and the browser console.
(window as unknown as { mfSign: unknown }).mfSign = {
  latest: () => latest?.sample ?? null,
  result: () => lastResult,
  speed: () => speedResults,
};
