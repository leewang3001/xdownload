// Package the app via electron-builder's programmatic API.
//
// We deliberately do not go through electron-builder's yargs CLI: when the build
// is launched from an Electron-based Node runtime (process.versions.electron is
// set, e.g. a desktop-bundled Node shim), yargs slices process.argv from index 1
// and treats the CLI script path itself as a positional argument, which breaks
// argument parsing. The programmatic API has no argv parsing and behaves the
// same under any Node runtime. Configuration still comes from electron-builder.yml.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { build, Platform, createTargets } = require('electron-builder');

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targets = createTargets([Platform.WINDOWS], 'portable', 'x64');

try {
  await build({ targets, projectDir, publish: 'never' });
  console.log('[package] done: release/XDownload.exe');
} catch (err) {
  console.error('[package] failed:', err?.stack || err);
  process.exit(1);
}
