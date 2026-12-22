// js/sentence-mining.js — v74: "＋ Lưu câu" in a reading lesson and the "Câu đã lưu" panel in
// Sổ lỗi sai. The cards themselves, and why they are apart from the curriculum's own
// reviews, are in js/mined-store.js.

import { escapeHtml } from './html.js';
import { renderFurigana } from './furigana.js';
import { lessonAudioUrl } from './audio-source.js';
import { dueMined, minedMessage, minedStore } from './mined-store.js';
import { STUDY_STATE_APPLIED_EVENT } from './study-state-sync.js';

/** "Lưu câu" beside each long Japanese passage line of a reading lesson. */
export function enhanceMining(root, { lessonId, categoryId = 'reading' } = {}) {
  root?.querySelectorAll('.passage-line [data-action="explain-sentence"]').forEach((button) => {
    const text = (button.dataset.jp || '').trim();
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

/** The panel on screen, drawn again when another device's cards arrive (one listener for good). */
let onArrived = null;
globalThis.window?.addEventListener?.(STUDY_STATE_APPLIED_EVENT, (event) => {
  if (event.detail?.keys?.includes('savedSentences')) onArrived?.();
});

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
        Thẻ theo tài khoản sang mọi máy và không đổi lịch ôn giáo trình.</p>
      ${removed ? `<p class="notebook__hint" role="status">Đã xóa một thẻ. <button type="button" class="learn-link" data-mined-undo>Hoàn tác</button></p>` : ''}
      ${due.length ? `<div class="lp-actions"><button type="button" class="complete-modal-btn" data-mined-start>Ôn ${Math.min(due.length, 10)} thẻ đến hạn</button></div>` : ''}
      <ul class="nb-clinic-list">${items.slice(-8).reverse().map((item) => `<li>
        <span lang="ja">${renderFurigana(item.word ? `${item.word} — ${item.text}` : item.text)}</span>
        <small>${escapeHtml(sourceText(item))}${item.dueDay ? ` · ôn ${item.dueDay.split('-').slice(1).reverse().map(Number).join('/')}` : ''}</small>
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
  // Not under the learner's hands: in a review, or with the focus in the panel, it waits for their next step.
  onArrived = () => { if (host.isConnected && !queue && !host.contains(document.activeElement)) paint(); };
  paint();
}
