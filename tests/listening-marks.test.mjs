// "Câu này nghe khó" in Sổ lỗi sai (js/mistake-notebook.js): a listening line is an item
// of its own, cleared by dictations of it, synced like any entry, its text local.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const {
  CLEAR_AFTER, NOTEBOOK_STORAGE_KEY, applyListeningResult, buildNotebook, createNotebookStore, emptyNotebook, isListeningMark, listeningMarkEntries,
  listeningMarkKey, markListeningLine, mergeNotebookItems, normalizeNotebook, notebookSyncItems, parseListeningMarkKey, pickDrillRound, restoreItem,
  summarizeNotebook, unmarkListeningLine,
} = await import('../js/mistake-notebook.js');

const KEY = listeningMarkKey({ lessonId: 'l2d2', track: 'cd1/25.mp3', line: '2.1', hash: 'abc123' });
const TEXT = 'お{子様|こさま}は{何|なん}{歳|さい}でいらっしゃいますか。';
const at = (day) => new Date(`2026-12-${String(day).padStart(2, '0')}T00:00:00Z`);

test('keys', () => {
  assert.equal(KEY, 'listen:l2d2|cd1/25.mp3|2.1|abc123');
  assert.ok(isListeningMark(KEY));
  assert.ok(!isListeningMark('l2d2:q1'));
  assert.deepEqual(parseListeningMarkKey(KEY), { lessonId: 'l2d2', track: 'cd1/25.mp3', line: '2.1', hash: 'abc123' });
  for (const bad of ['listen:', 'listen:l2d2|cd1/25.mp3|x|y', 'listen:bad id|t|1.0|h', 'l2d2|t|1.0', null]) assert.equal(parseListeningMarkKey(bad), null, String(bad));
  assert.ok(KEY.length <= 160, 'within the server\'s item key limit');
});

test('marking files the line with its text; it shows as a listening entry being fixed', () => {
  const notebook = markListeningLine(emptyNotebook(), KEY, TEXT, at(1));
  assert.deepEqual(notebook.items[KEY], { s: 0, w: 1, t: at(1).toISOString(), c: null });
  assert.equal(notebook.marks[KEY], TEXT);
  const entries = buildNotebook([], notebook, at(2));
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.equal(entry.categoryId, 'listening');
  assert.equal(entry.lessonId, 'l2d2');
  assert.equal(entry.review.source, 'listening-mark');
  assert.equal(entry.review.prompt, TEXT);
  assert.equal(entry.drill, '', 'practised in its lesson, never in the drill');
  assert.equal(entry.learned, false);
  const summary = summarizeNotebook(entries);
  assert.equal(summary.active, 1);
  assert.equal(summary.byCategory.listening.active, 1);
  assert.equal(summary.drillable, 0);
  assert.deepEqual(pickDrillRound(entries), []);
  assert.equal(markListeningLine(emptyNotebook(), 'not-a-mark', TEXT).items['not-a-mark'], undefined);
});

test('three dictations heard right in a row clear it; a miss starts over', () => {
  let notebook = markListeningLine(emptyNotebook(), KEY, TEXT, at(1));
  ({ notebook } = applyListeningResult(notebook, KEY, true, at(2)));
  ({ notebook } = applyListeningResult(notebook, KEY, false, at(3)));
  assert.deepEqual([notebook.items[KEY].s, notebook.items[KEY].w], [0, 2]);
  let cleared = false;
  for (let index = 0; index < CLEAR_AFTER; index += 1) ({ notebook, cleared } = applyListeningResult(notebook, KEY, true, at(4 + index)));
  assert.equal(cleared, true);
  assert.equal(notebook.items[KEY].c, at(6).toISOString());
  const [entry] = buildNotebook([], notebook, at(7));
  assert.equal(entry.learned, true);
  // Learned lines and lines never marked are left alone.
  assert.deepEqual(applyListeningResult(notebook, KEY, false, at(8)).notebook.items[KEY], notebook.items[KEY]);
  assert.equal(applyListeningResult(emptyNotebook(), KEY, true).notebook.items[KEY], undefined);
  // Put back from "Đã thuộc".
  notebook = restoreItem(notebook, KEY, at(9));
  assert.equal(notebook.items[KEY].c, null);
  assert.equal(notebook.marks[KEY], TEXT);
});

test('unmarking moves it to learned; marking again files it again', () => {
  let notebook = markListeningLine(emptyNotebook(), KEY, TEXT, at(1));
  notebook = unmarkListeningLine(notebook, KEY, at(2));
  assert.equal(notebook.items[KEY].c, at(2).toISOString());
  assert.equal(unmarkListeningLine(notebook, KEY, at(3)).items[KEY].c, at(2).toISOString());
  notebook = markListeningLine(notebook, KEY, '', at(4));
  assert.deepEqual(notebook.items[KEY], { s: 0, w: 2, t: at(4).toISOString(), c: null });
  assert.equal(notebook.marks[KEY], TEXT, 'an empty text keeps the one known');
});

test('sync: the entry follows the account, the text stays on the device', () => {
  const notebook = markListeningLine(emptyNotebook(), KEY, TEXT, at(1));
  const items = notebookSyncItems(notebook);
  assert.deepEqual(items[KEY].v, [0, 1, 0]);
  assert.doesNotMatch(JSON.stringify(items), /子様/);
  const elsewhere = mergeNotebookItems(emptyNotebook(), items).notebook;
  const [entry] = buildNotebook([], elsewhere, at(2));
  assert.equal(entry.review.prompt, '', 'another device knows the line by its key only');
  assert.equal(entry.listening.track, 'cd1/25.mp3');
  // Merging keeps the local text.
  const merged = mergeNotebookItems(notebook, { [KEY]: { t: at(5).getTime(), v: [1, 1, 0] } }).notebook;
  assert.equal(merged.items[KEY].s, 1);
  assert.equal(merged.marks[KEY], TEXT);
});

test('stored texts are kept only for listening entries that exist', () => {
  const normal = normalizeNotebook({ items: { [KEY]: { s: 0, w: 1, t: at(1).toISOString() } }, marks: { [KEY]: TEXT, 'listen:x|y|1.0|h': 'orphan', 'k1d1:q1': 'x', [`${KEY}2`]: 5 } });
  assert.deepEqual(normal.marks, { [KEY]: TEXT });
  assert.equal(normalizeNotebook({ items: {}, marks: 'bad' }).marks, undefined);
  assert.equal(listeningMarkEntries({ items: { 'k1d1:q1': { s: 0, w: 1, t: '' } } }).length, 0);
});

test('the store: mark, answer, unmark, state, events', () => {
  const storage = createFakeStorage();
  const events = [];
  const store = createNotebookStore(storage, { notify: (detail) => events.push(detail) });
  assert.equal(store.listeningState(KEY), '');
  store.markListening(KEY, TEXT, at(1));
  assert.equal(store.listeningState(KEY), 'active');
  assert.equal(JSON.parse(storage.getItem(NOTEBOOK_STORAGE_KEY)).marks[KEY], TEXT);
  assert.equal(store.listeningResult(KEY, true, at(2)), false);
  assert.equal(store.listeningResult(KEY, true, at(3)), false);
  assert.equal(store.listeningResult(KEY, true, at(4)), true);
  assert.equal(store.listeningState(KEY), 'learned');
  assert.equal(store.listeningResult(KEY, true, at(5)), false, 'nothing changes once learned');
  store.restore(KEY, at(6));
  store.unmarkListening(KEY, at(7));
  assert.equal(store.listeningState(KEY), 'learned');
  assert.deepEqual(events.map((event) => event.listening || (event.restored ? 'restored' : '')), ['marked', 'answered', 'answered', 'answered', 'restored', 'cleared']);
});
