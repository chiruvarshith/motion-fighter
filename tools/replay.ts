/**
 * Re-scores a teach-your-moves recording with the current detectors.
 *
 *   pnpm replay <recording.json> [--set punch3d.extendedReach=0.85 ...]
 *
 * Prints the live result (what the game saw while recording) next to the replay, so a
 * threshold change can be judged on real movements before it ships.
 */
import { readFileSync } from 'node:fs';
import { SPIKE_THRESHOLDS, type SpikeThresholds } from '@/recognition/spike/detectors';
import { teachSummary, type TeachRecording } from '@/recognition/teach/recording';
import { replayTeach } from '@/recognition/teach/replay';
import { scoreTeach } from '@/recognition/teach/session';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && !a.includes('='));
if (!file) {
  console.error('usage: pnpm replay <recording.json> [--set group.key=value ...]');
  process.exit(1);
}
const rec = JSON.parse(readFileSync(file, 'utf8')) as TeachRecording;
if (rec.kind !== 'motion-fighter-teach-recording') {
  console.error(`not a teach recording: ${String(rec.kind)}`);
  process.exit(1);
}

const thresholds: SpikeThresholds = structuredClone(SPIKE_THRESHOLDS);
for (let i = 0; i < args.length; i++) {
  if (args[i] !== '--set') continue;
  const [path, value] = (args[++i] ?? '').split('=');
  const [group, key] = (path ?? '').split('.');
  const g = (thresholds as unknown as Record<string, Record<string, number>>)[group ?? ''];
  if (!g || !key || !(key in g) || value === undefined) {
    console.error(`unknown threshold: ${path}`);
    process.exit(1);
  }
  g[key] = Number(value);
  console.log(`set ${group}.${key} = ${value}`);
}

const meta = { stance: rec.stance, createdAt: rec.createdAt, appVersion: rec.appVersion };
const live = scoreTeach(rec.sections, rec.cues, rec.detections, rec.idleRanges);
console.log(`${rec.frames.length} frames, ${rec.cues.length} cues\n`);
console.log('# LIVE (recorded in the game)\n');
console.log(teachSummary(live, meta));
console.log('\n# REPLAY (current detectors)\n');
console.log(teachSummary(replayTeach(rec, thresholds).score, meta));
