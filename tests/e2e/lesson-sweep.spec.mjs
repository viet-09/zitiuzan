// A fast slice of scripts/lesson-sweep.mjs: the same checks, on a few lessons
// per run. The full sweep (every one of the 233 lessons, phone and desktop,
// light and dark) is `node scripts/lesson-sweep.mjs`; this keeps the checks
// honest in CI. Each run takes a fixed set that covers every renderer plus a
// rotating handful, so over a few weeks of runs every lesson comes round.
import { test, expect } from './support/test.mjs';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { prepareContext, sweepLesson } from '../../scripts/lib/lesson-sweep-run.mjs';
import { allLessons } from '../../scripts/lesson-sweep.mjs';

test.use({ serviceWorkers: 'block' });

const ROOT = new URL('../../', import.meta.url);
const readJson = (path) => JSON.parse(fs.readFileSync(new URL(path, ROOT), 'utf8'));
const manifest = readJson('data/book/manifest.json');
const data = {};
const scans = {};
for (const [category, entry] of Object.entries(manifest.categories)) {
  Object.assign(data, readJson(`data/book/${entry.file}`));
  for (const [id, list] of Object.entries(readJson(`data/book/${category}.images.json`))) scans[id] = list.filter((item) => ['image', 'page'].includes(item.kind)).length;
}

// One lesson of each renderer and form: kanji cards, a vocabulary list with examples, the
// vocabulary 実戦 with underlined phrases, grammar notation, a reading table and figure, listening.
const FIXED = ['k7d3', 'v4d1', 'v8d7', 'g4d1', 'r1d4', 'r5d5', 'r6d5', 'l2d1'];
const ids = allLessons().map((lesson) => lesson.id);
const day = Math.floor(Date.now() / 86_400_000);
const ROTATING = [0, 1, 2].map((step) => ids[(day * 3 + step * 79) % ids.length]).filter((id) => !FIXED.includes(id));

// What the sweep still reports by design (each one explained in the sweep report).
const ALLOWED = [
  (issue) => issue.type === 'unbalanced-brackets', // a quotation the book carries across two printed rows
];

for (const lessonId of [...FIXED, ...ROTATING]) {
  test(`lesson sweep: ${lessonId} renders cleanly at 360px and 1440px, light and dark`, async ({ page, baseURL }) => {
    test.setTimeout(60_000);
    await prepareContext(page.context(), baseURL);
    const runs = [
      { width: 360, interact: true },
      { width: 1440, viewer: true },
    ];
    const issues = [];
    for (const run of runs) {
      const { issues: found } = await sweepLesson(page, {
        baseURL, lessonId, width: run.width, lessonData: data[lessonId], scanCount: scans[lessonId] || 0,
        interact: run.interact, viewer: run.viewer, repoRoot: fileURLToPath(ROOT),
      });
      issues.push(...found.map((issue) => ({ ...issue, width: run.width })));
    }
    await page.emulateMedia({ colorScheme: 'dark' });
    const { issues: dark } = await sweepLesson(page, {
      baseURL, lessonId, width: 360, lessonData: data[lessonId], scanCount: 0, contrast: true, repoRoot: fileURLToPath(ROOT),
    });
    issues.push(...dark.map((issue) => ({ ...issue, width: '360 dark' })));
    const unexpected = issues.filter((issue) => !ALLOWED.some((allow) => allow(issue)));
    expect(unexpected, unexpected.map((issue) => `${issue.width} ${issue.type}: ${issue.detail} ${issue.sample || ''}`).join('\n')).toEqual([]);
  });
}
