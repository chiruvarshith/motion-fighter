// Copies the MediaPipe vision WASM runtime into public/ so we self-host it
// (same version as the npm package, no third-party CDN at runtime).
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// The package's exports map hides package.json, so resolve via node_modules directly.
const pkgDir = join(root, 'node_modules', '@mediapipe', 'tasks-vision');
const src = join(pkgDir, 'wasm');
const dest = join(root, 'public', 'mediapipe', 'wasm');

const files = [
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'vision_wasm_module_internal.js',
  'vision_wasm_module_internal.wasm',
];

mkdirSync(dest, { recursive: true });
let copied = 0;
for (const file of files) {
  const from = join(src, file);
  const to = join(dest, file);
  if (existsSync(to) && statSync(to).size === statSync(from).size) continue;
  copyFileSync(from, to);
  copied++;
}
console.log(`mediapipe wasm: ${copied} copied, ${files.length - copied} up to date`);
