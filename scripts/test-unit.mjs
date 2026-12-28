// Pruebas de las reglas de la app (tests/*.test.ts) con el corredor de Node.
//   npm test
import { spawnSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

const outdir = '.angular/tests';
const tests = readdirSync('tests').filter((f) => f.endsWith('.test.ts'));
rmSync(outdir, { recursive: true, force: true });
await build({
  entryPoints: tests.map((f) => `tests/${f}`),
  outdir,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  packages: 'external',
  format: 'esm',
  platform: 'node',
  sourcemap: 'inline',
  tsconfig: 'tsconfig.json',
  logLevel: 'warning',
});
const files = tests.map((f) => `${outdir}/${f.replace(/\.ts$/, '.mjs')}`);
const { status } = spawnSync(process.execPath, ['--enable-source-maps', '--test', ...files], { stdio: 'inherit' });
process.exit(status ?? 1);
