#!/usr/bin/env node
// scripts/check-syntax.mjs — parse every shipped JavaScript file with `node --check`, so a syntax
// error in a browser-only module that no unit test imports still fails `npm run check`.
// The Edge Functions are TypeScript (Deno): they are parsed (not type-checked) with esbuild, the
// dev dependency the vendor build already uses, so a stray brace in a function also fails the check.
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOTS = ['js', 'scripts', 'supabase/functions/_shared'];
const BATCH = 8;

const files = ['sw.js', ...ROOTS.flatMap((dir) => readdirSync(dir, { recursive: true })
  .filter((name) => /\.m?js$/.test(name))
  .map((name) => join(dir, name)))];

const failures = [];
for (let start = 0; start < files.length; start += BATCH) {
  await Promise.all(files.slice(start, start + BATCH).map((file) => run(process.execPath, ['--check', file])
    .catch((error) => failures.push(`${file}\n${error.stderr || error.message}`))));
}
const tsFiles = readdirSync('supabase/functions', { recursive: true })
  .filter((name) => /\.ts$/.test(name))
  .map((name) => join('supabase/functions', name));
let transform = null;
try {
  ({ transform } = await import('esbuild'));
} catch {
  console.warn('esbuild is not installed — skipping the Edge Function (TypeScript) parse check');
}
if (transform) {
  for (const file of tsFiles) {
    await transform(readFileSync(file, 'utf8'), { loader: 'ts', sourcefile: file })
      .catch((error) => failures.push(`${file}\n${error.message}`));
  }
}
const total = files.length + (transform ? tsFiles.length : 0);
for (const failure of failures) console.error(failure);
console.log(`Syntax check: ${total - failures.length}/${total} files parse`);
process.exitCode = failures.length ? 1 : 0;
