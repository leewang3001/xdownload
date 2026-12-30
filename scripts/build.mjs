// Build pipeline: typecheck (tsc) -> renderer (vite) -> main/preload (esbuild).
// Usage: node scripts/build.mjs [--no-typecheck]
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { rmSync, mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));

async function typecheck() {
  const tscBin = require.resolve('typescript/bin/tsc');
  const result = spawnSync(process.execPath, [tscBin, '--noEmit', '-p', resolve(root, 'tsconfig.json')], {
    stdio: 'inherit',
    cwd: root,
  });
  if (result.status !== 0) {
    console.error('[build] TypeScript typecheck failed');
    process.exit(result.status ?? 1);
  }
  console.log('[build] typecheck OK');
}

export async function buildBundles() {
  const { build } = await import('esbuild');
  const common = {
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
    sourcemap: false,
    logLevel: 'warning',
  };
  await build({
    ...common,
    entryPoints: [resolve(root, 'src/main/main.ts')],
    outfile: resolve(root, 'dist/main/main.cjs'),
  });
  await build({
    ...common,
    entryPoints: [resolve(root, 'src/preload/preload.ts')],
    outfile: resolve(root, 'dist/preload/preload.cjs'),
  });
  console.log('[build] main + preload bundles OK');
}

async function buildRenderer() {
  const { build } = await import('vite');
  await build({ configFile: resolve(root, 'vite.config.ts'), logLevel: 'warn' });
  console.log('[build] renderer OK');
}

export async function cleanDist() {
  rmSync(resolve(root, 'dist'), { recursive: true, force: true });
  mkdirSync(resolve(root, 'dist'), { recursive: true });
}

async function main() {
  const t0 = Date.now();
  if (!args.has('--no-typecheck')) {
    await typecheck();
  }
  await cleanDist();
  await buildRenderer();
  await buildBundles();
  console.log(`[build] done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[build] failed:', err);
    process.exit(1);
  });
}
