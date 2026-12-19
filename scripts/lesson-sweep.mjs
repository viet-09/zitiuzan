#!/usr/bin/env node
// scripts/lesson-sweep.mjs — opens EVERY lesson in data/lessons.json in
// preview mode and records what is wrong with it, so content problems are
// found systematically instead of by sampling.
//
//   node scripts/lesson-sweep.mjs [--port=4176] [--out=/tmp/content-sweep]
//        [--ids=r1d1,l2d3] [--widths=360,1440] [--dark=all|none|sample]
//        [--workers=4] [--chromium=/tmp/chromium] [--label=before]
//
// Each lesson is opened at every width in light, and at 360px in dark when
// --dark asks for it. At 360px light the sweep also uses the Luyện tập link
// and answers one question; at the widest width it opens the 📖 book viewer
// when the lesson has page scans; in dark it runs axe's color-contrast rule.
// A static dev server is started on --port unless one already answers there.
//
// Writes <out>/<label>.json (every issue) and <out>/<label>.md (counts per
// issue type and per lesson, then the details). Exit code 0 even with issues:
// this is a report, not a gate (the e2e sample in tests/e2e is the gate).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { ISSUE_TYPES, dataIssues } from './lib/lesson-sweep-checks.mjs';
import { prepareContext, sweepLesson } from './lib/lesson-sweep-run.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
  const [key, ...rest] = arg.replace(/^--/, '').split('=');
  return [key, rest.length ? rest.join('=') : 'true'];
}));
const port = Number(args.port || 4176);
const baseURL = `http://127.0.0.1:${port}`;
const outDir = args.out || '/tmp/content-sweep';
const label = args.label || 'report';
const widths = (args.widths || '360,1440').split(',').map(Number).filter(Boolean);
const darkMode = args.dark || 'all';
const workers = Math.max(1, Number(args.workers || 4));
const executablePath = args.chromium || process.env.CHROMIUM_PATH || '/tmp/chromium';

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

/** Every lesson id with its category, in curriculum order. */
export function allLessons() {
  const lessons = readJson('data/lessons.json');
  const list = [];
  for (const category of lessons.categories) {
    for (const unit of category.weeks || category.chapters || []) {
      for (const lesson of unit.lessons || []) list.push({ id: lesson.id, category: category.id });
    }
  }
  return list;
}

function loadBookData() {
  const manifest = readJson('data/book/manifest.json');
  const data = {};
  const scans = {};
  for (const [category, entry] of Object.entries(manifest.categories)) {
    const body = readJson(`data/book/${entry.file}`);
    Object.assign(data, body.lessons || body);
    try {
      const images = readJson(`data/book/${category}.images.json`);
      for (const [id, list] of Object.entries(images)) {
        scans[id] = (Array.isArray(list) ? list : []).filter((item) => item && ['image', 'page'].includes(item.kind)).length;
      }
    } catch { /* no scan list for this category */ }
  }
  return { data, scans };
}

async function serverUp() {
  try { return (await fetch(`${baseURL}/index.html`)).ok; } catch { return false; }
}

async function ensureServer() {
  if (await serverUp()) return null;
  const child = spawn('python3', [path.join(ROOT, 'scripts/dev-server.py'), String(port)], { cwd: ROOT, stdio: 'ignore' });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (await serverUp()) return child;
    await new Promise((resolve) => { setTimeout(resolve, 200); });
  }
  child.kill();
  throw new Error(`dev server did not start on ${port}`);
}

function darkFor(index) {
  if (darkMode === 'none') return false;
  if (darkMode === 'sample') return index % 5 === 0;
  return true;
}

async function main() {
  const lessons = allLessons();
  const only = args.ids ? new Set(args.ids.split(',')) : null;
  const selected = lessons.filter((lesson) => !only || only.has(lesson.id));
  const { data, scans } = loadBookData();
  const server = await ensureServer();
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  const results = new Map(selected.map((lesson) => [lesson.id, { id: lesson.id, category: lesson.category, runs: [], data: dataIssues(data[lesson.id] || {}) }]));
  const jobs = [];
  selected.forEach((lesson, index) => {
    widths.forEach((width, w) => jobs.push({ lesson, width, theme: 'light', interact: w === 0, viewer: w === widths.length - 1 }));
    if (darkFor(index)) jobs.push({ lesson, width: Math.min(...widths), theme: 'dark', contrast: true });
  });
  const started = Date.now();
  let done = 0;
  const runWorker = async () => {
    const contexts = {};
    const contextFor = async (theme) => {
      if (!contexts[theme]) {
        contexts[theme] = await browser.newContext({ colorScheme: theme, serviceWorkers: 'block', baseURL });
        await prepareContext(contexts[theme], baseURL);
      }
      return contexts[theme];
    };
    while (jobs.length) {
      const job = jobs.shift();
      const context = await contextFor(job.theme);
      const page = await context.newPage();
      let outcome;
      try {
        outcome = await sweepLesson(page, {
          baseURL, lessonId: job.lesson.id, width: job.width, lessonData: data[job.lesson.id], scanCount: scans[job.lesson.id] || 0,
          interact: job.interact, viewer: job.viewer, contrast: job.contrast, repoRoot: ROOT,
        });
      } catch (error) {
        outcome = { issues: [{ type: 'console-error', detail: `sweep failed: ${String(error.message).split('\n')[0]}` }], info: {} };
      }
      await page.close();
      results.get(job.lesson.id).runs.push({ width: job.width, theme: job.theme, ...outcome });
      done += 1;
      if (done % 25 === 0) process.stderr.write(`  ${done} runs, ${Math.round((Date.now() - started) / 1000)}s\n`);
    }
    await Promise.all(Object.values(contexts).map((context) => context.close()));
  };
  const total = jobs.length;
  process.stderr.write(`Sweeping ${selected.length} lessons, ${total} runs, ${workers} workers…\n`);
  await Promise.all(Array.from({ length: workers }, runWorker));
  await browser.close();
  server?.kill();
  const report = buildReport([...results.values()], { lessons: selected.length, runs: total, seconds: Math.round((Date.now() - started) / 1000) });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${label}.json`), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(outDir, `${label}.md`), renderMarkdown(report));
  process.stderr.write(`Wrote ${path.join(outDir, `${label}.md`)}\n`);
  for (const [type, count] of Object.entries(report.counts)) if (count) process.stderr.write(`  ${type}: ${count}\n`);
}

/** Folds the same issue seen at several widths into one line with the widths listed. */
export function buildReport(lessons, meta) {
  const counts = Object.fromEntries(Object.keys(ISSUE_TYPES).map((type) => [type, 0]));
  const dataCounts = {};
  const perLesson = lessons.map((lesson) => {
    const merged = new Map();
    for (const run of lesson.runs) {
      for (const issue of run.issues) {
        const key = `${issue.type}|${issue.detail}|${issue.sample || ''}`;
        if (!merged.has(key)) merged.set(key, { ...issue, where: [] });
        merged.get(key).where.push(`${run.width}${run.theme === 'dark' ? 'd' : ''}`);
      }
    }
    const issues = [...merged.values()];
    for (const issue of issues) counts[issue.type] = (counts[issue.type] || 0) + 1;
    for (const issue of lesson.data) dataCounts[issue.type] = (dataCounts[issue.type] || 0) + 1;
    return { id: lesson.id, category: lesson.category, issues, data: lesson.data, info: lesson.runs.map((run) => ({ width: run.width, theme: run.theme, ...run.info })) };
  });
  return { meta: { ...meta, generated: new Date().toISOString() }, counts, dataCounts, lessons: perLesson };
}

export function renderMarkdown(report) {
  const lines = [`# Lesson sweep — ${report.meta.lessons} lessons, ${report.meta.runs} page runs, ${report.meta.seconds}s`, '', '## Rendered page issues (deduplicated across widths)', '', '| type | count | meaning |', '|---|---|---|'];
  for (const [type, count] of Object.entries(report.counts)) lines.push(`| ${type} | ${count} | ${ISSUE_TYPES[type] || ''} |`);
  lines.push('', '## Data issues (data/book/*.json)', '', '| type | count |', '|---|---|');
  for (const [type, count] of Object.entries(report.dataCounts)) lines.push(`| ${type} | ${count} |`);
  lines.push('', '## Per lesson', '');
  for (const lesson of report.lessons) {
    if (!lesson.issues.length && !lesson.data.length) continue;
    lines.push(`### ${lesson.id} (${lesson.issues.length} page, ${lesson.data.length} data)`);
    for (const issue of lesson.issues) lines.push(`- **${issue.type}** [${issue.where.join(',')}] ${issue.detail}${issue.sample ? ` — \`${String(issue.sample).replace(/`/g, "'").slice(0, 120)}\`` : ''}`);
    for (const issue of lesson.data) lines.push(`- data **${issue.type}** ${issue.detail}${issue.sample ? ` — \`${String(issue.sample).replace(/`/g, "'").slice(0, 120)}\`` : ''}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error); process.exit(1); });
}
