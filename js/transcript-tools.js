// js/transcript-tools.js — reading aids for a listening transcript (the "Lời thoại" view of
// js/listening-practice.js):
//   · every word printed with furigana, and every katakana word, is a button: tapping it
//     opens the word popover of js/word-lookup.js;
//   · the furigana follow the app's own toggle (body.furigana-off), like the rest of the page;
//   · "Câu này nghe khó" files a line in Sổ lỗi sai as a listening item (js/mistake-notebook.js).
// Pure string helpers; no state of its own.

import { renderFurigana } from './furigana.js';
import { toHiragana } from './search-index.js';
import { listeningMarkKey } from './mistake-notebook.js';
import { lineHash } from './dictation.js';
import { escapeHtml } from './html.js';

const TOKENS = /\{([^{}|]+)\|([^{}|]+)\}|([\u30A1-\u30FAー・]{2,})|《([^《》]+)》/gu;

/** A line as words and text: [{ type: 'word', surface, reading } | { type: 'text', text }]. */
export function wordRuns(markup) {
  const text = String(markup ?? '');
  const runs = [];
  let last = 0;
  const pushText = (value) => {
    if (!value) return;
    const previous = runs.at(-1);
    if (previous?.type === 'text') previous.text += value;
    else runs.push({ type: 'text', text: value });
  };
  for (const match of text.matchAll(TOKENS)) {
    pushText(text.slice(last, match.index));
    const [, base, reading, katakana, underlined] = match;
    if (base !== undefined) runs.push({ type: 'word', surface: base, reading });
    else if (katakana !== undefined) {
      // A run of ー alone is not a word.
      if (/^[ー・]+$/.test(katakana)) pushText(katakana);
      else runs.push({ type: 'word', surface: katakana, reading: toHiragana(katakana) });
    } else runs.push(...wordRuns(underlined));
    last = match.index + match[0].length;
  }
  pushText(text.slice(last));
  return runs;
}

/** A line as HTML with its words as buttons (`data-lp-word`, `data-lp-reading`). */
export function lineMarkup(markup) {
  return wordRuns(markup).map((run) => {
    if (run.type === 'text') return escapeHtml(run.text);
    const label = run.reading && run.reading !== toHiragana(run.surface) ? renderFurigana(`{${run.surface}|${run.reading}}`) : escapeHtml(run.surface);
    return `<button type="button" class="lp-word" data-lp-word="${escapeHtml(run.surface)}" data-lp-reading="${escapeHtml(run.reading)}" aria-label="${escapeHtml(run.surface)}: xem cách đọc và nghĩa">${label}</button>`;
  }).join('');
}

/** The Sổ lỗi sai key of one dictation line (js/dictation.js) of a track. */
export function markKeyFor(lessonId, track, line) {
  return listeningMarkKey({ lessonId, track, line: line.id, hash: lineHash(line.text) });
}
