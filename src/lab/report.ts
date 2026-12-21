import type { TrackerConfig, TrackingSample } from '@/tracking/types';
import type { SpikeThresholds } from '@/recognition/spike/detectors';
import type { TestScore } from './guidedTests';
import { fmt, percentile } from '@/util/stats';

export interface EnvironmentInfo {
  readonly userAgent: string;
  readonly cores: number;
  readonly memoryGB: number | null;
  readonly gpu: string;
  readonly screen: { readonly width: number; readonly height: number; readonly dpr: number };
  readonly camera: {
    readonly label: string;
    readonly width: number;
    readonly height: number;
    readonly fps: number;
  } | null;
}

export interface BenchmarkResult {
  readonly config: Omit<TrackerConfig, 'wasmBaseUrl'>;
  readonly delegateUsed: string;
  readonly initMs: number;
  readonly trackingFps: number;
  readonly cameraFps: number;
  readonly droppedPerSec: number;
  readonly poseMsP50: number;
  readonly poseMsP95: number;
  readonly handsMsP50: number;
  readonly prepMsP50: number;
  readonly latencyMsP50: number;
  readonly latencyMsP95: number;
  readonly pageFps: number;
  readonly longTaskMsPerSec: number;
  readonly posePresentPct: number;
  readonly error?: string;
}

export interface RecordedFrame {
  /** Capture time relative to the recording start, ms. */
  readonly t: number;
  /** Flattened image landmarks: x, y, z, visibility × 33. Empty when no pose. */
  readonly img: readonly number[];
  readonly world: readonly number[];
}

export interface Recording {
  readonly testId: string;
  readonly startedAt: string;
  readonly frames: readonly RecordedFrame[];
}

export interface FullReport {
  readonly kind: 'motion-fighter-m1-spike-report';
  readonly version: 1;
  readonly appVersion: string;
  readonly createdAt: string;
  readonly environment: EnvironmentInfo;
  readonly config: Omit<TrackerConfig, 'wasmBaseUrl'>;
  readonly thresholds: SpikeThresholds;
  readonly benchmarks: readonly BenchmarkResult[];
  readonly tests: readonly TestScore[];
  readonly recordings: readonly Recording[];
}

const r4 = (n: number): number => Math.round(n * 1e4) / 1e4;

export function recordFrame(sample: TrackingSample, startMs: number): RecordedFrame {
  const flat = (pts: readonly { x: number; y: number; z: number; v: number }[]): number[] =>
    pts.flatMap((p) => [r4(p.x), r4(p.y), r4(p.z), r4(p.v)]);
  return {
    t: Math.round((sample.captureTimeMs - startMs) * 10) / 10,
    img: sample.pose ? flat(sample.pose.image) : [],
    world: sample.pose ? flat(sample.pose.world) : [],
  };
}

function gpuName(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return 'no WebGL2';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
  } catch {
    return 'unknown';
  }
}

export function collectEnvironment(camera: EnvironmentInfo['camera']): EnvironmentInfo {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    userAgent: navigator.userAgent,
    cores: navigator.hardwareConcurrency,
    memoryGB: nav.deviceMemory ?? null,
    gpu: gpuName(),
    screen: { width: screen.width, height: screen.height, dpr: devicePixelRatio },
    camera,
  };
}

const configLabel = (c: Omit<TrackerConfig, 'wasmBaseUrl'>): string =>
  `${c.model} · ${c.mode} · ${c.delegate} · hands ${c.hands}`;

/** Short Markdown summary, small enough to paste into a chat. */
export function summaryMarkdown(report: Omit<FullReport, 'recordings'>): string {
  const e = report.environment;
  const lines: string[] = [];
  lines.push(`## Motion Fighter M1 spike report (${report.createdAt.slice(0, 16)})`, '');
  lines.push(`- Browser: ${e.userAgent}`);
  lines.push(`- CPU cores: ${e.cores}, memory: ${e.memoryGB ?? '?'} GB, GPU: ${e.gpu}`);
  if (e.camera)
    lines.push(
      `- Camera: ${e.camera.label}, ${e.camera.width}×${e.camera.height} @ ${fmt(e.camera.fps, 0)} fps`,
    );
  lines.push(`- Current config: ${configLabel(report.config)}`, '');

  if (report.benchmarks.length > 0) {
    lines.push('### Benchmark', '');
    lines.push(
      '| Config | Delegate | Track fps | Pose ms p50/p95 | Hands ms | Prep ms | Latency ms p50/p95 | Page fps | Long tasks ms/s | Pose seen |',
    );
    lines.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const b of report.benchmarks) {
      if (b.error) {
        lines.push(`| ${configLabel(b.config)} | error: ${b.error} | | | | | | | | |`);
        continue;
      }
      lines.push(
        `| ${configLabel(b.config)} | ${b.delegateUsed} | ${fmt(b.trackingFps)} | ${fmt(b.poseMsP50)} / ${fmt(b.poseMsP95)} | ${fmt(b.handsMsP50)} | ${fmt(b.prepMsP50)} | ${fmt(b.latencyMsP50, 0)} / ${fmt(b.latencyMsP95, 0)} | ${fmt(b.pageFps, 0)} | ${fmt(b.longTaskMsPerSec, 0)} | ${fmt(b.posePresentPct, 0)}% |`,
      );
    }
    lines.push('');
  }

  if (report.tests.length > 0) {
    lines.push('### Guided tests', '');
    lines.push(
      '| Test | Stance | Did | Recall | Onset→detect ms p50/p95 | False positives (per min) |',
    );
    lines.push('|---|---|---|---|---|---|');
    for (const t of report.tests) {
      const recall =
        Object.entries(t.recall)
          .map(([k, v]) => `${k} ${fmt(v * 100, 0)}%`)
          .join(', ') || '–';
      const onset =
        Object.entries(t.onsetToDetectMs)
          .filter(([, v]) => v.length > 0)
          .map(([k, v]) => `${k} ${fmt(percentile(v, 50), 0)}/${fmt(percentile(v, 95), 0)}`)
          .join(', ') || '–';
      const fp =
        Object.entries(t.falsePositives)
          .map(([k, v]) => `${k} ${v} (${fmt(t.falsePositivesPerMin[k] ?? 0)})`)
          .join(', ') || 'none';
      lines.push(
        `| ${t.testId} | ${t.stance ?? '–'} | ${t.actual} | ${recall} | ${onset} | ${fp} |`,
      );
    }
    lines.push('');
  }
  return lines.join('\n');
}
