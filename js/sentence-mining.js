// js/sentence-mining.js — v74: sentences/words the learner saves from reading and
// listening, with their original context. Deliberately NOT curriculum FSRS: those
// keys belong to printed questions, sync through the server and feed readiness, so
// free-form cards get their own local, account-scoped store and a simple recall
// schedule. Not synced between devices (v75 export/import moves them); identity is
// a deterministic hash, so re-saving or importing never duplicates a card.

import { escapeHtml } from './html.js';
import { renderFurigana } from './furigana.js';
import { addDays, dayKey, isDayKey } from './local-days.js';
import { writeDurably } from './account-storage.js';
import { lessonAudioUrl } from './audio-source.js';

export const MINED_KEY = 'n2_mined_sentences_v1';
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
    if (item && !seen.has(item.id) && items.length < MINED_LIMIT) { seen.add(item.id); items.push(item); }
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
      if (cleanItem && !items.some((entry) => entry.id === cleanItem.id) && items.length < MINED_LIMIT) write([...items, cleanItem]);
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

/** "Lưu câu" beside each long Japanese passage line of a reading lesson. */
export function enhanceMining(root, { lessonId, categoryId = 'reading' } = {}) {
  root?.querySelectorAll('.passage-line [data-action="explain-sentence"]').forEach((button) => {
    const text = clean(button.dataset.jp, 300);
    if (text.length < 10 || !/[぀-ヿ㐀-鿿]/.test(text) || button.parentElement.querySelector('[data-mine-save]')) return;
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'learn-link';
    save.dataset.mineSave = '1';
    save.textContent = '＋ Lưu câu';
    save.setAttribute('aria-label', 'Lưu câu này để ôn lại');
    save.addEventListener('click', () => {
      const { status } = minedStore.add({ kind: 'sentence', text, lessonId, categoryId });
      save.textContent = status === 'added' || status === 'duplicate' ? 'Đã lưu ✓' : minedMessage(status);
    });
    button.parentElement.append(save);
  });
}

const sourceText = (item) => `${item.categoryId === 'listening' ? 'Nghe hiểu' : item.categoryId === 'reading' ? 'Đọc hiểu' : 'Bài học'} · ${item.lessonId}${item.track ? ` · ${item.track}` : ''}`;

/** The "Câu đã lưu" panel in Sổ lỗi sai: list, recall, delete with undo. */
export function mountMinedPanel(host) {
  if (!host) return;
  let queue = null;
  let revealed = false;
  let removed = null;
  let player = null;

  const paint = () => {
    const items = minedStore.list();
    const due = dueMined(items);
    if (queue) {
      const item = queue[0];
      host.innerHTML = `<section class="notebook-clinic" data-mined-panel>
        <h2 class="subheading">Ôn câu đã lưu</h2>
        ${item ? `
          <p class="notebook__hint">Còn ${queue.length} thẻ. Đọc câu, nhớ nghĩa và chỗ khó rồi mới hiện ngữ cảnh.</p>
          ${item.word ? `<p class="recall-prompt" lang="ja">${escapeHtml(item.word)}</p>` : ''}
          <p class="lp-reveal__text" lang="ja" data-mined-text>${renderFurigana(item.text)}</p>
          ${revealed ? `<p class="notebook__hint" data-mined-context>${item.reading ? `<span lang="ja">${escapeHtml(item.reading)}</span> · ` : ''}${item.meaning ? `${escapeHtml(item.meaning)} · ` : ''}${escapeHtml(sourceText(item))}</p>
            <div class="lp-actions"><button type="button" class="study-btn" data-mined-rate="0">Chưa nhớ</button>
            <button type="button" class="study-btn" data-mined-rate="1">Đã nhớ</button></div>`
            : '<div class="lp-actions"><button type="button" class="study-btn" data-mined-reveal>Hiện ngữ cảnh</button></div>'}
          <div class="lp-actions"><button type="button" class="study-btn" data-mined-exit>Để sau</button></div>`
        : `<p class="notebook__hint" data-mined-done>Xong vòng ôn câu đã lưu. Lịch ôn giáo trình không thay đổi.</p>
           <div class="lp-actions"><button type="button" class="study-btn" data-mined-exit>Về danh sách</button></div>`}
      </section>`;
      return;
    }
    host.innerHTML = `<section class="notebook-clinic" data-mined-panel>
      <h2 class="subheading">Câu đã lưu</h2>
      <p class="notebook__hint">${items.length
        ? `${items.length} thẻ · ${due.length} đến hạn ôn.`
        : 'Bấm “Lưu câu” trong bài đọc hoặc lời thoại bài nghe để giữ câu đáng nhớ kèm ngữ cảnh.'}
        Thẻ này chỉ trên máy này, chưa đồng bộ giữa PC và điện thoại, và không đổi lịch ôn giáo trình.</p>
      ${removed ? `<p class="notebook__hint" role="status">Đã xóa một thẻ. <button type="button" class="learn-link" data-mined-undo>Hoàn tác</button></p>` : ''}
      ${due.length ? `<div class="lp-actions"><button type="button" class="complete-modal-btn" data-mined-start>Ôn ${Math.min(due.length, 10)} thẻ đến hạn</button></div>` : ''}
      <ul class="nb-clinic-list">${items.slice(-8).reverse().map((item) => `<li>
        <span lang="ja">${renderFurigana(item.word ? `${item.word} — ${item.text}` : item.text)}</span>
        <small>${escapeHtml(sourceText(item))}${item.dueDay ? ` · ôn ${escapeHtml(item.dueDay)}` : ''}</small>
        ${item.track && lessonAudioUrl(item.track) ? `<button type="button" class="learn-link" data-mined-play="${escapeHtml(item.id)}">Nghe đoạn</button>` : ''}
        <a class="learn-link" href="#/lesson/${encodeURIComponent(item.lessonId)}">Mở bài gốc</a>
        <button type="button" class="learn-link" data-mined-delete="${escapeHtml(item.id)}">Xóa</button></li>`).join('')}</ul>
    </section>`;
  };

  host.addEventListener('click', (event) => {
    const target = event.target;
    if (target.closest('[data-mined-start]')) { queue = dueMined(minedStore.list()).slice(0, 10); revealed = false; paint(); }
    else if (target.closest('[data-mined-reveal]')) { revealed = true; paint(); }
    else if (target.closest('[data-mined-rate]')) {
      minedStore.rate(queue[0].id, target.closest('[data-mined-rate]').dataset.minedRate === '1');
      queue = queue.slice(1); revealed = false; paint();
    } else if (target.closest('[data-mined-exit]')) { queue = null; paint(); }
    else if (target.closest('[data-mined-delete]')) {
      removed = minedStore.remove(target.closest('[data-mined-delete]').dataset.minedDelete); paint();
    } else if (target.closest('[data-mined-undo]')) { minedStore.restore(removed); removed = null; paint(); }
    else if (target.closest('[data-mined-play]')) {
      const item = minedStore.list().find((entry) => entry.id === target.closest('[data-mined-play]').dataset.minedPlay);
      if (!item) return;
      player?.pause();
      const audio = new Audio(lessonAudioUrl(item.track));
      player = audio;
      const [from, to = Infinity] = item.bounds || [0];
      audio.currentTime = from;
      // Stops where the sentence ends, and when the learner leaves the page.
      audio.addEventListener('timeupdate', () => { if (audio.currentTime >= to || !host.isConnected) audio.pause(); });
      void audio.play().catch(() => {});
    }
  });
  paint();
}
