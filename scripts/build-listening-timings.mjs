#!/usr/bin/env node
// scripts/build-listening-timings.mjs
// Rebuilds data/book/listening.timings.json: when each line of the listening
// transcripts is said. Downloads the tracks once from the repo's audio-v1
// release into a cache folder (default: .cache/listening-audio, git-ignored),
// then places the lines with scripts/align-listening-lines.py, which needs
// Python, faster-whisper and an NVIDIA GPU.
//
// Usage: node scripts/build-listening-timings.mjs [cacheDir]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.resolve(process.argv[2] || path.join(root, '.cache', 'listening-audio'));
const RELEASE = 'https://github.com/viet-09/zitiuzan/releases/download/audio-v1/';
fs.mkdirSync(cacheDir, { recursive: true });

const data = JSON.parse(fs.readFileSync(path.join(root, 'data/book/listening.json'), 'utf8'));
const sources = new Set();
for (const content of Object.values(data)) for (const track of content.audioTracks || []) sources.add(track.src);

async function ensureAudio(src) {
  const name = `lesson-${src.replace(/\//g, '-')}`;
  const file = path.join(cacheDir, name);
  if (fs.existsSync(file)) return file;
  const res = await fetch(RELEASE + encodeURIComponent(name));
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

for (const src of [...sources].sort()) await ensureAudio(src);
const run = spawnSync('python', [path.join(root, 'scripts/align-listening-lines.py'), cacheDir], { stdio: 'inherit' });
if (run.error) console.error(`python: ${run.error.message}`);
process.exit(run.status ?? 1);
