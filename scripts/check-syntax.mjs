#!/usr/bin/env node
// scripts/check-syntax.mjs — parse every shipped JavaScript file with `node --check`, so a syntax
// error in a browser-only module that no unit test imports still fails `npm run check`.
// The Edge Functions are TypeScript (Deno) and are not covered here.
import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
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
for (const failure of failures) console.error(failure);
console.log(`Syntax check: ${files.length - failures.length}/${files.length} files parse`);
process.exitCode = failures.length ? 1 : 0;
