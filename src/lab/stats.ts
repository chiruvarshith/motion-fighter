/** Rolling statistics over a sliding time window (ms). */
export class RollingStat {
  private readonly samples: { t: number; v: number }[] = [];

  constructor(private readonly windowMs = 5000) {}

  add(t: number, v: number): void {
    this.samples.push({ t, v });
    this.trim(t);
  }

  trim(now: number): void {
    const cutoff = now - this.windowMs;
    while (this.samples.length > 0 && (this.samples[0]?.t ?? 0) < cutoff) this.samples.shift();
  }

  clear(): void {
    this.samples.length = 0;
  }

  get count(): number {
    return this.samples.length;
  }

  /** Events per second over the window (uses the actual span once the window is full). */
  rate(now: number): number {
    this.trim(now);
    const first = this.samples[0];
    if (!first || this.samples.length < 2) return 0;
    const span = Math.min(this.windowMs, now - first.t);
    return span > 0 ? ((this.samples.length - 1) * 1000) / span : 0;
  }

  mean(): number {
    if (this.samples.length === 0) return Number.NaN;
    return this.samples.reduce((a, s) => a + s.v, 0) / this.samples.length;
  }

  percentile(p: number): number {
    return percentile(
      this.samples.map((s) => s.v),
      p,
    );
  }
}

/** Nearest-rank percentile (p in 0..100). NaN for an empty list. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))] ?? Number.NaN;
}

export function fmt(n: number, digits = 1): string {
  return Number.isFinite(n) ? n.toFixed(digits) : '–';
}
