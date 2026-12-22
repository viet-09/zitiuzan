// js/mined-store.js — the cards behind "Câu đã lưu" (v74; js/sentence-mining.js shows them):
// sentences and words saved from reading and listening, with their original context.
// Deliberately NOT curriculum FSRS: those keys belong to printed questions and feed
// readiness, so free-form cards have their own account-scoped store and a simple recall
// schedule. Since v85 they follow the account (js/study-state-sync.js 'savedSentences').
// Identity is a deterministic hash, so saving, importing or syncing never duplicates a card.

import { addDays, dayKey, isDayKey } from './local-days.js';
import { writeDurably } from './account-storage.js';

export const MINED_KEY = 'n2_mined_sentences_v1';
/** Saving stops here. Devices merged can hold more: a card left out would count as removed everywhere. */
export const MINED_LIMIT = 500;
const clean = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function minedId({ kind = 'sentence', lessonId = '', text = '', word = '' } = {}) {
  const input = `${kind}|${lessonId}|${clean(text, 300)}|${clean(word, 40)}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `mined:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function normalizeItem(value) {
  if (!value || typeof value !== 'object') return null;
  const text = clean(value.text, 300);
  if (!text || !clean(value.lessonId, 40)) return null;
  const item = {
    id: '', kind: value.kind === 'word' ? 'word' : 'sentence', text,
    word: clean(value.word, 40), reading: clean(value.reading, 60), meaning: clean(value.meaning, 200),
    lessonId: clean(value.lessonId, 40), categoryId: clean(value.categoryId, 20),
    track: clean(value.track, 40), lineId: clean(value.lineId, 60),
    bounds: Array.isArray(value.bounds) && value.bounds.length === 2 && value.bounds.every((n) => Number.isFinite(Number(n)))
      ? value.bounds.map((n) => Math.max(0, Number(n))) : null,
    at: Math.max(0, Number(value.at) || 0),
    interval: Math.min(30, Math.max(0, Math.floor(Number(value.interval) || 0))),
    dueDay: isDayKey(value.dueDay) ? value.dueDay : '',
    reviews: Math.max(0, Math.floor(Number(value.reviews) || 0)),
  };
  item.id = minedId(item);
  return item;
}

export function normalizeMined(value) {
  const seen = new Set();
  const items = [];
  for (const raw of Array.isArray(value?.items) ? value.items : []) {
    const item = normalizeItem(raw);
    if (item && !seen.has(item.id)) { seen.add(item.id); items.push(item); }
  }
  return { v: 1, items };
}

export const dueMined = (items = [], today = dayKey()) => items.filter((item) => !item.dueDay || item.dueDay <= today);

export function createMinedStore(storage = globalThis.localStorage) {
  // Read again every time: another tab, an import or a new account may have changed it.
  const read = () => {
    try { return normalizeMined(JSON.parse(storage?.getItem(MINED_KEY) || 'null')).items; } catch { return []; }
  };
  const write = (items) => writeDurably(storage, MINED_KEY, JSON.stringify({ v: 1, items }));
  return {
    list: read,
    add(input, today = dayKey()) {
      const item = normalizeItem({ ...input, at: input?.at || Date.now(), dueDay: today });
      if (!item) return { status: 'invalid', item: null };
      const items = read();
      const existing = items.find((entry) => entry.id === item.id);
      if (existing) return { status: 'duplicate', item: existing };
      if (items.length >= MINED_LIMIT) return { status: 'full', item: null };
      return write([...items, item]) ? { status: 'added', item } : { status: 'failed', item: null };
    },
    rate(id, remembered, today = dayKey()) {
      const items = read();
      const item = items.find((entry) => entry.id === id);
      if (!item) return null;
      item.reviews += 1;
      item.interval = remembered ? Math.min(30, item.interval ? item.interval * 2 : 3) : 0;
      item.dueDay = addDays(today, remembered ? item.interval : 1);
      write(items);
      return item;
    },
    remove(id) {
      const items = read();
      const item = items.find((entry) => entry.id === id);
      if (!item) return null;
      write(items.filter((entry) => entry !== item));
      return item;
    },
    restore(item) {
      const cleanItem = normalizeItem(item);
      const items = read();
      if (cleanItem && !items.some((entry) => entry.id === cleanItem.id)) write([...items, cleanItem]);
    },
  };
}

export const minedStore = createMinedStore();
export const minedMessage = (status) => ({
  added: 'Đã lưu vào “Câu đã lưu” trong Sổ lỗi sai.',
  duplicate: 'Câu này đã có trong “Câu đã lưu”.',
  full: `Đã đủ ${MINED_LIMIT} thẻ đã lưu. Xóa bớt trong Sổ lỗi sai rồi lưu tiếp.`,
  invalid: 'Không lưu được câu này.',
}[status] || 'Không lưu được câu này.');

// --- across devices (js/study-state-adapters.js) ---

/** Each card as the account keeps it; `sig` is what a change is noticed by. */
export const minedSyncItems = (value) => Object.fromEntries(normalizeMined(value).items.map(({ id, ...card }) => (
  [id, { v: card, sig: [card.at, card.interval, card.dueDay, card.reviews].join('|') }])));

/** What the other devices saved, reviewed (`v`) or removed (null) laid over these cards; null when nothing changes. */
export function mergeMinedItems(value, items) {
  const cards = new Map(normalizeMined(value).items.map((item) => [item.id, item]));
  let changed = false;
  for (const [id, { v }] of Object.entries(items)) {
    const card = v === null ? null : normalizeItem(v);
    if (v === null) changed = cards.delete(id) || changed;
    else if (card?.id === id && JSON.stringify(card) !== JSON.stringify(cards.get(id))) {
      cards.set(id, card);
      changed = true;
    }
  }
  return changed ? { v: 1, items: [...cards.values()].sort((a, b) => a.at - b.at) } : null;
}
