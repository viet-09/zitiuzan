#!/usr/bin/env node
// scripts/build-listening-timings.mjs
// Rebuilds data/book/listening.timings.json: each lesson track's speech segments
// [start, end] in tenths of a second, measured with ffmpeg silencedetect
// (noise -35 dB, pauses of 0.4 s or more). js/listening-practice.js places each
// transcript line by its share of the speech and snaps its ends to these pauses.
//
// Needs ffmpeg on PATH. Tracks are downloaded once from the repo's audio-v1
// release into a cache folder (default: .cache/listening-audio, git-ignored).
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

function speechSegments(file) {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'silencedetect=noise=-35dB:d=0.4', '-f', 'null', '-'], { encoding: 'utf8' });
  const log = `${run.stderr || ''}${run.stdout || ''}`;
  const dur = /Duration: (\d+):(\d+):([\d.]+)/.exec(log);
  if (!dur) throw new Error(`no duration for ${file}`);
  const total = +dur[1] * 3600 + +dur[2] * 60 + +dur[3];
  const segments = [];
  let speechFrom = 0;
  let inSilence = false;
  for (const [, kind, at] of log.matchAll(/silence_(start|end): ([\d.]+)/g)) {
    if (kind === 'start') { if (+at - speechFrom > 0.05) segments.push([speechFrom, +at]); inSilence = true; }
    else { speechFrom = +at; inSilence = false; }
  }
  if (!inSilence && total - speechFrom > 0.05) segments.push([speechFrom, total]);
  return { d: Math.round(total * 10), s: segments.map(([a, b]) => [Math.round(a * 10), Math.round(b * 10)]) };
}

const tracks = {};
for (const src of [...sources].sort()) {
  try { tracks[src] = speechSegments(await ensureAudio(src)); } catch (err) { console.error('skipped', src, err.message); }
}
const out = { v: 1, unit: 'tenths of a second', how: 'ffmpeg silencedetect=noise=-35dB:d=0.4 on each track', tracks };
const target = path.join(root, 'data/book/listening.timings.json');
fs.writeFileSync(target, JSON.stringify(out));
console.log(`${Object.keys(tracks).length} tracks → ${path.relative(root, target)} (${fs.statSync(target).size} bytes)`);
