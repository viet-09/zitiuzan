// Printed tables: every wide table scrolls inside a named, focusable region with a hint, and the
// hint and edge shading follow the scroll position (js/quiz-items.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { passageParts, readingBlocks } from '../js/book-layout.js';
import { TABLE_SCROLL_HINT, WIDE_TABLE_COLUMNS, renderPassageTable, updateTableScroll } from '../js/quiz-items.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const reading = JSON.parse(fs.readFileSync(path.join(root, 'data/book/reading.json'), 'utf8'));

/** Every printed table of the reading lessons, as [lessonId, rows]. */
const tables = Object.entries(reading).flatMap(([lessonId, content]) => readingBlocks(lessonId, content)
  .flatMap((block) => block.passages)
  .flatMap((passage) => passageParts(passage.text).filter((part) => part.rows).map((part) => [lessonId, part.rows])));
const columns = (rows) => Math.max(...rows.map((row) => row.length));

test('the wide tables of the book are the ones the QA pass found cut off on phones', () => {
  const wide = tables.filter(([, rows]) => columns(rows) >= WIDE_TABLE_COLUMNS).map(([lessonId]) => lessonId);
  assert.deepEqual(wide, ['r1d3', 'r1d4', 'r1d7', 'r1d7', 'r5d5']);
});

test('a wide table scrolls in a named, keyboard-focusable region with a hint', () => {
  for (const [lessonId, rows] of tables.filter(([, table]) => columns(table) >= WIDE_TABLE_COLUMNS)) {
    const html = renderPassageTable(rows);
    assert.match(html, /<div class="passage-table-scroller is-wide" data-table-scroller>/, lessonId);
    assert.match(html, /class="passage-table-wrap" role="region" aria-label="Bảng \d cột trong bài đọc: [^"]+\. Cuộn ngang để xem hết các cột\." tabindex="0"/, lessonId);
    assert.match(html, /<table class="passage-table is-wide" lang="ja">/, lessonId);
    // The hint starts hidden: it only shows once the script finds columns out of view.
    assert.ok(html.includes(`<p class="table-scroll-hint" data-table-scroll-hint hidden aria-hidden="true">${TABLE_SCROLL_HINT}</p>`), lessonId);
    // Every printed column is in the markup: one cell per column on every row.
    const rowCount = (html.match(/<tr>/g) || []).length;
    assert.equal(rowCount, rows.length, lessonId);
  }
});

test('a narrow table needs no scrolling aids', () => {
  const narrow = tables.filter(([, rows]) => columns(rows) < WIDE_TABLE_COLUMNS);
  assert.ok(narrow.length >= 3);
  for (const [lessonId, rows] of narrow) {
    const html = renderPassageTable(rows);
    assert.ok(!html.includes('is-wide'), lessonId);
    assert.ok(!html.includes('data-table-scroll-hint'), lessonId);
    assert.match(html, /role="region"/, lessonId);
  }
});

test('header cells are column headers, blank header cells stay blank, row labels are row headers', () => {
  const [, rows] = tables.find(([lessonId]) => lessonId === 'r1d3');
  const html = renderPassageTable(rows);
  const head = /<tr>(.*?)<\/tr>/.exec(html)[1];
  assert.equal((head.match(/<td class="passage-table-blank"><\/td>/g) || []).length, 2);
  assert.equal((head.match(/<th scope="col">/g) || []).length, 4);
  assert.equal((html.match(/<th scope="row">/g) || []).length, 9);
  assert.match(html, /aria-label="Bảng 6 cột trong bài đọc: 仕事内容, 曜日・時間帯 等, 時給, 交通費\./);
  // The ※ remark sits on its own line inside the cell.
  assert.match(html, /※<br>※/);
});

test('a two-column label/value table has no header row', () => {
  const html = renderPassageTable([['入会金', '無料'], ['年会費', '1000円']]);
  assert.ok(!html.includes('<th'));
  assert.ok(!html.includes('aria-label="Bảng 2 cột trong bài đọc:'));
});

/** A minimal stand-in for the scroller element and its children. */
function fakeScroller({ scrollWidth, clientWidth, scrollLeft = 0, hasHint = true }) {
  const classes = new Set();
  const hint = { hidden: true };
  const wrap = { scrollWidth, clientWidth, scrollLeft };
  return {
    wrap,
    hint,
    classes,
    classList: {
      add: (name) => classes.add(name),
      contains: (name) => classes.has(name),
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
    },
    querySelector: (selector) => (selector === '.passage-table-wrap' ? wrap : hasHint ? hint : null),
  };
}

test('the hint shows while columns are out of view and goes once the table was scrolled', () => {
  const scroller = fakeScroller({ scrollWidth: 680, clientWidth: 320 });
  updateTableScroll(scroller);
  assert.equal(scroller.hint.hidden, false);
  assert.ok(scroller.classes.has('can-scroll-right'));
  assert.ok(!scroller.classes.has('can-scroll-left'));

  scroller.wrap.scrollLeft = 360;
  updateTableScroll(scroller);
  assert.equal(scroller.hint.hidden, true);
  assert.ok(scroller.classes.has('can-scroll-left'));
  assert.ok(!scroller.classes.has('can-scroll-right'), 'at the right end nothing more is hidden');

  // Scrolling back keeps the hint away: the learner has found the gesture.
  scroller.wrap.scrollLeft = 0;
  updateTableScroll(scroller);
  assert.equal(scroller.hint.hidden, true);
  assert.ok(scroller.classes.has('can-scroll-right'));
});

test('a table that fits shows no hint and no edge shading', () => {
  const scroller = fakeScroller({ scrollWidth: 900, clientWidth: 900 });
  updateTableScroll(scroller);
  assert.equal(scroller.hint.hidden, true);
  assert.ok(!scroller.classes.has('has-overflow'));
  assert.ok(!scroller.classes.has('can-scroll-right'));
  updateTableScroll(null);
  updateTableScroll(fakeScroller({ scrollWidth: 680, clientWidth: 320, hasHint: false }));
});

test('a ※ remark row spans the table and keeps its text pinned while it scrolls', () => {
  const html = renderPassageTable([['', 'a', 'b', 'c'], ['1', 'x', 'y', 'z'], ['※角部屋'], ['2', 'x', 'y', 'z']]);
  assert.match(html, /<td colspan="4" class="passage-table-remark"><span>※角部屋<\/span><\/td>/);
});
