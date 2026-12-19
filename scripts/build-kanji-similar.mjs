#!/usr/bin/env node
// Builds data/kanji-similar.json: for each kanji the book teaches, the other book kanji
// that LOOK like it, derived from the stroke outlines already in data/kanji-strokes.json.
//
// Why strokes and not pixels: KanjiVG draws a component (青, 寺, 門, 氵…) from the same
// template wherever it appears, so two kanji that share a component in the same place
// share near-identical stroke paths. Counting those shared strokes finds 精/清, 積/績/責,
// 険/検 and 未/末, while two busy kanji that merely fill the box the same way (what a
// pixel overlap would match) share none.
//
//   similarity(A, B) = 2 · matched strokes / (strokes of A + strokes of B)    (Dice)
//
// where a stroke of A matches a stroke of B (one to one) when their 16 evenly spaced
// points lie on average within MATCH_DISTANCE of each other, in the 0..1 character box.
//
// The output is derived from KanjiVG and therefore carries its licence (CC BY-SA 3.0)
// and attribution, like data/kanji-strokes.json. Run: node scripts/build-kanji-similar.mjs

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAMPLES = 16;
const MATCH_DISTANCE = 0.045;
const MIN_SIMILARITY = 0.4;
const KEEP = 5;

/** KanjiVG path data (M m C c S s, which is all the file uses) as absolute polyline points. */
export function pathPoints(d, steps = 8) {
  const tokens = String(d).match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g) || [];
  const points = [];
  let index = 0;
  let command = '';
  let x = 0;
  let y = 0;
  let lastControl = null;
  const number = () => Number(tokens[index++]);
  const cubic = (x1, y1, x2, y2, x3, y3) => {
    const x0 = x;
    const y0 = y;
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      const u = 1 - t;
      points.push({
        x: u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
        y: u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
      });
    }
    lastControl = { x: x2, y: y2 };
    x = x3;
    y = y3;
  };
  while (index < tokens.length) {
    if (/[A-Za-z]/.test(tokens[index])) command = tokens[index++];
    const relative = command === command.toLowerCase();
    const ox = relative ? x : 0;
    const oy = relative ? y : 0;
    switch (command.toUpperCase()) {
      case 'M': {
        x = ox + number();
        y = oy + number();
        points.push({ x, y });
        lastControl = null;
        // Further pairs after a moveto are linetos.
        command = relative ? 'l' : 'L';
        break;
      }
      case 'L': {
        x = ox + number();
        y = oy + number();
        points.push({ x, y });
        lastControl = null;
        break;
      }
      case 'C': {
        const x1 = ox + number(); const y1 = oy + number();
        const x2 = ox + number(); const y2 = oy + number();
        const x3 = ox + number(); const y3 = oy + number();
        cubic(x1, y1, x2, y2, x3, y3);
        break;
      }
      case 'S': {
        const x1 = lastControl ? 2 * x - lastControl.x : x;
        const y1 = lastControl ? 2 * y - lastControl.y : y;
        const x2 = ox + number(); const y2 = oy + number();
        const x3 = ox + number(); const y3 = oy + number();
        cubic(x1, y1, x2, y2, x3, y3);
        break;
      }
      default:
        // An unknown command: skip its token rather than loop forever.
        index += 1;
    }
  }
  return points;
}

function resample(points, count = SAMPLES) {
  if (points.length < 2) return points.length ? Array.from({ length: count }, () => points[0]) : [];
  const lengths = [0];
  for (let i = 1; i < points.length; i += 1) {
    lengths.push(lengths[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  }
  const total = lengths[lengths.length - 1] || 1;
  const out = [];
  let segment = 1;
  for (let k = 0; k < count; k += 1) {
    const target = (total * k) / (count - 1);
    while (segment < points.length - 1 && lengths[segment] < target) segment += 1;
    const span = lengths[segment] - lengths[segment - 1] || 1;
    const ratio = Math.min(1, Math.max(0, (target - lengths[segment - 1]) / span));
    const a = points[segment - 1];
    const b = points[segment];
    out.push({ x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio });
  }
  return out;
}

function strokeDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y);
  return sum / a.length;
}

/** Strokes of A matched one to one with a stroke of B, nearest pairs first. */
export function matchedStrokes(strokesA, strokesB, limit = MATCH_DISTANCE) {
  const pairs = [];
  strokesA.forEach((a, i) => strokesB.forEach((b, j) => {
    // Cheap reject: ends far apart cannot average under the limit.
    if (Math.abs(a[0].x - b[0].x) > limit * 4 || Math.abs(a[0].y - b[0].y) > limit * 4) return;
    const distance = strokeDistance(a, b);
    if (distance <= limit) pairs.push([distance, i, j]);
  }));
  pairs.sort((p, q) => p[0] - q[0]);
  const usedA = new Set();
  const usedB = new Set();
  let matched = 0;
  for (const [, i, j] of pairs) {
    if (usedA.has(i) || usedB.has(j)) continue;
    usedA.add(i);
    usedB.add(j);
    matched += 1;
  }
  return matched;
}

export function similarity(strokesA, strokesB) {
  const total = strokesA.length + strokesB.length;
  return total ? (2 * matchedStrokes(strokesA, strokesB)) / total : 0;
}

function main() {
  const strokes = JSON.parse(readFileSync(join(root, 'data/kanji-strokes.json'), 'utf8'));
  const book = JSON.parse(readFileSync(join(root, 'data/book/kanji.json'), 'utf8'));
  const viewBox = Number(strokes.viewBox) || 109;
  const taught = [...new Set(Object.values(book).flatMap((lesson) => (lesson.kanji || []).map((card) => card.char)))];
  const shapes = new Map();
  for (const char of taught) {
    const paths = strokes.strokes?.[char];
    if (!Array.isArray(paths) || !paths.length) continue;
    shapes.set(char, paths.map((d) => resample(pathPoints(d).map((p) => ({ x: p.x / viewBox, y: p.y / viewBox })))));
  }
  const chars = [...shapes.keys()];
  const neighbours = new Map(chars.map((char) => [char, []]));
  for (let i = 0; i < chars.length; i += 1) {
    for (let j = i + 1; j < chars.length; j += 1) {
      const score = similarity(shapes.get(chars[i]), shapes.get(chars[j]));
      if (score < MIN_SIMILARITY) continue;
      neighbours.get(chars[i]).push([chars[j], score]);
      neighbours.get(chars[j]).push([chars[i], score]);
    }
  }
  const similar = {};
  for (const char of chars) {
    const list = neighbours.get(char).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, KEEP);
    if (list.length) similar[char] = list.map(([other, score]) => [other, Math.round(score * 100) / 100]);
  }
  const output = {
    license: {
      source: 'Derived from data/kanji-strokes.json (KanjiVG)',
      url: 'https://kanjivg.tagaini.net',
      copyright: 'Copyright (C) Ulrich Apel',
      licence: 'CC BY-SA 3.0',
      note: `Look-alike kanji: share of strokes two kanji draw in the same place (Dice, ${SAMPLES} points per stroke, mean gap ≤ ${MATCH_DISTANCE} of the box). Built by scripts/build-kanji-similar.mjs.`,
    },
    similar,
  };
  writeFileSync(join(root, 'data/kanji-similar.json'), `${JSON.stringify(output)}\n`);
  const pairs = Object.values(similar).reduce((sum, list) => sum + list.length, 0) / 2;
  console.log(`kanji-similar: ${Object.keys(similar).length} kanji with look-alikes, ~${pairs} pairs`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
