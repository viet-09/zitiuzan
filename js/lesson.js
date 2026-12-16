// js/lesson.js — book-backed lesson renderer, quizzes, TTS, tutor context,
// and cached Vietnamese explanations for tappable Japanese headwords.
import {
  findLesson,
  getBookContent,
  getKanjiGloss,
  setKanjiGloss,
  setTutorContext,
  clearTutorHistory,
  isDone,
  getStreak,
} from './store.js';
import { navigate, getCurrentRoute, isRouteActive } from './router.js';
import { getLessonReturnRoute } from './dashboard.js';
import { buildFuriganaMarkup, renderFurigana, setFurigana, getFurigana } from './furigana.js';
import { askText } from './gemini.js';
import { renderTutor } from './tutor.js';
import { getQuestionClassification, getLessonImages, getVietnameseExplanation, getKanjiWordVietnamese } from './store.js';
import { questionTypeInfo } from './question-types.js';
import { QUIZ_ACTIONS, handleQuizAction, renderQuizItem } from './quiz-items.js';
import { advanceSessionFromLesson, sessionLessonBar } from './session-page.js';
import { lessonContentForTutor } from './tutor-prompt.js';
import { hydrateLessonAudio } from './lesson-audio.js';
import { startLessonTimer } from './study-time.js';
import { completeLessonOnce, toggleLessonCompletion } from './completion.js';
import { learningState } from './learning-state.js';
import { buildKnowledgeItems, selectKnowledgeQueue } from './knowledge-items.js';
import { buildBookViewerModel, renderBookViewerStrip } from './book-viewer.js';
import { activateModalDialog } from './modal-dialog.js';
import { openKanjiWritingPad } from './kanji-writing.js?v=45';
import { openKanjiSheet } from './kanji-sheet.js?v=45';
import { announceLessonCompleted } from './pet.js?v=45';
import { fetchLessonReview } from './lesson-review.js';
import { formatHanViet, hanVietOf, loadHanViet } from './kanji-hanviet.js';
import { ensureLessonContent } from './book-content.js?v=45';
import { formatKanjiReading, kanjiReadingLabel, splitKanjiReadings } from './kanji-readings.js';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function plainJapanese(value) {
  return String(value ?? '').replace(/\{([^{}|]*)\|([^{}]*)\}/g, '$1').trim();
}

// Grammar `form`/`connection` fields transcribe the book's own conjugation-grouping
// notation, including a literal <s>…</s> strikethrough mark for the part that's dropped
// (e.g. "V<s>ます</s>がち"). renderFurigana HTML-escapes everything, so re-open just that
// one known-safe tag pair afterward — never re-open anything else.
function renderGrammarNotation(value) {
  return renderFurigana(value)
    .replace(/&lt;s&gt;/g, '<s>')
    .replace(/&lt;\/s&gt;/g, '</s>');
}

let voices = [];
function refreshVoices() {
  if (typeof speechSynthesis !== 'undefined') voices = speechSynthesis.getVoices() || [];
}
if (typeof speechSynthesis !== 'undefined') {
  refreshVoices();
  speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
}

function speak(text) {
  if (typeof speechSynthesis === 'undefined') return;
  const clean = plainJapanese(text);
  if (!clean) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(clean);
  utterance.lang = 'ja-JP';
  utterance.voice = voices.find((voice) => /^ja(?:-|$)/i.test(voice.lang || '')) || null;
  speechSynthesis.speak(utterance);
}

function ttsButton(text) {
  if (!String(text || '').trim()) return '';
  return `<button type="button" class="tts-btn" data-action="speak" data-jp="${escapeHtml(text)}" aria-label="Nghe phát âm tiếng Nhật">🔊</button>`;
}

function wordButton(word, reading = '', label = null) {
  // A supplied label is already trusted markup (the kanji headword passes a
  // bare character span); it must never go through renderFurigana, which
  // escapes every tag and would print the span markup as visible text.
  const inner = label ?? renderFurigana(buildFuriganaMarkup(word, reading));
  return `<button type="button" class="explain-word-btn" data-action="explain-word" data-word="${escapeHtml(word)}" data-reading="${escapeHtml(reading)}" lang="ja">${inner}</button>`;
}

function renderJapaneseLine(text, className = 'jp-sentence', { tts = true } = {}) {
  const ttsMarkup = tts ? ttsButton(text) : '';
  return `<div class="${className}" lang="ja"><button type="button" class="jp-text explain-word-btn" data-action="explain-sentence" data-jp="${escapeHtml(text || '')}" aria-label="Dịch câu này sang tiếng Việt">${renderFurigana(text || '')}</button>${ttsMarkup}</div>`;
}

function answerIndex(question) {
  const index = Number(question?.answerIndex);
  return Number.isInteger(index) ? index : -1;
}

// Grammar questions carry no stored label (the model-assigned ones were often wrong);
// the printed form says what kind of exercise an ordering or ○/× item is.
function formClassification(question) {
  if (question?.type === 'order') return { type: 'grammar-tadose' };
  if (question?.options?.join('') === '○✕') return { type: 'grammar-seigo' };
  return null;
}

function renderQuestionHeader(lessonId, questionIndex, question) {
  const info = getQuestionClassification(lessonId, questionIndex) || formClassification(question);
  if (!info) return '';
  const t = questionTypeInfo(info.type);
  const label = escapeHtml(t.label || info.type);
  const tip = t.tip ? ` title="${escapeHtml(t.tip)}" aria-label="${escapeHtml(t.tip)}"` : '';
  return `<header class="quiz-q-header"><span class="quiz-q-type-badge" data-question-type="${escapeHtml(info.type)}"${tip}>${label}</span></header>`;
}

function renderImagesSection(lessonId) {
  // Lesson page no longer inlines images — they're all behind the "📖 Xem sách"
  // button in the toolbar. Kept as a no-op so older callers don't break.
  return '';
}

function renderQuestions(questions, lessonId, title = '練習') {
  if (!Array.isArray(questions) || !questions.length) return '';
  const groups = groupQuestionsBySection(questions);
  if (!title) {
    return groups.map((group) => `
        <div class="quiz-section">
          ${group.label ? `<h4 class="quiz-section-title" lang="ja">${escapeHtml(group.label)}</h4>` : ''}
          ${group.items.map((item) => renderQuestionItem(item, lessonId)).join('')}
        </div>`).join('');
  }
  return `
    <section class="quiz-block" aria-labelledby="quiz-heading">
      <h3 class="subheading" id="quiz-heading" lang="ja">${escapeHtml(title)}</h3>
      ${groups.map((group) => `
        <div class="quiz-section">
          ${group.label ? `<h4 class="quiz-section-title" lang="ja">${escapeHtml(group.label)}</h4>` : ''}
          ${group.items.map((item) => renderQuestionItem(item, lessonId)).join('')}
        </div>`).join('')}
    </section>`;
}

// Grammar book splits practice into 練習I (two choices, or ○/×) and 練習II (put
// the parts in order). A 練習II item is one `order` question graded on the whole
// printed order (js/quiz-items.js); a two-option question opens 練習I.
// A printed question split into one question per blank (splitOf) is shown right
// after the question it came from, though its index sits at the end of the array.
function displayOrder(questions) {
  const order = [];
  questions.forEach((question, index) => {
    if (Number.isInteger(question?.splitOf)) return;
    order.push(index);
    questions.forEach((other, otherIndex) => { if (other?.splitOf === index) order.push(otherIndex); });
  });
  questions.forEach((question, index) => { if (!order.includes(index)) order.push(index); });
  return order;
}

function groupQuestionsBySection(questions) {
  const groups = [];
  let current = { label: '', items: [] };
  const pushCurrent = () => { if (current.items.length) groups.push(current); current = { label: '', items: [] }; };
  for (const i of displayOrder(questions)) {
    const q = questions[i];
    const opts = Array.isArray(q?.options) ? q.options : [];
    if (opts.length === 2 && current.label !== '練習Ⅰ') {
      pushCurrent();
      current.label = '練習Ⅰ';
    } else if (opts.length >= 3 && current.label !== '練習Ⅱ') {
      pushCurrent();
      current.label = '練習Ⅱ';
    }
    current.items.push({ ...q, _originalIndex: i });
  }
  pushCurrent();
  return groups;
}

function renderQuestionItem(question, lessonId, questionIndex) {
  const headerIndex = question?._originalIndex ?? questionIndex;
  return renderQuizItem(question, {
    reviewKey: `${lessonId}:q${headerIndex}`,
    header: renderQuestionHeader(lessonId, headerIndex, question),
    categoryId: findLesson(lessonId)?.category?.id || '',
  });
}

function renderKanji(lessonId, content) {
  // Vietnamese explanations (data/book/kanji.vietnamese.json) are one string
  // per kanji card in kanji[] order. reviewKanji[] is a recall quiz and
  // deliberately gets no gloss: showing the meaning would answer it. Lessons
  // that consist only of reviewKanji (k1d7, k4d7, k5d7) therefore legitimately
  // have no entries in the vietnamese file.
  const kanjiList = Array.isArray(content.kanji) ? content.kanji : [];
  // Flattened sub-word index for kanji-words glosses, in render order.
  let wordIndex = 0;
  // Each on/kun reading is its own chip item: the source strings separate
  // alternatives with 、・commas and spaces, and printing them raw (or worse,
  // stacked as one furigana over the big character) reads as one long word.
  const readingChip = (label, value, className) => {
    const readings = splitKanjiReadings(value);
    if (!readings.length) return '';
    const items = readings
      .map((reading) => `<span class="kanji-reading-value">${escapeHtml(formatKanjiReading(reading))}</span>`)
      .join('<span class="kanji-reading-dot" aria-hidden="true"></span>');
    return `<span class="kanji-reading ${className}"><span class="kanji-reading-label">${label}:</span>${items}</span>`;
  };
  const readingLine = (values) => {
    const readings = values.flatMap((value) => splitKanjiReadings(value));
    if (!readings.length) return '';
    const items = readings
      .map((reading) => `<span>${escapeHtml(formatKanjiReading(reading))}</span>`)
      .join('<span class="kanji-reading-dot" aria-hidden="true"></span>');
    return `<span class="review-kanji-readings" lang="ja">${items}</span>`;
  };
  const cards = kanjiList.map((item, index) => `
    <article class="kanji-item">
      <div class="kanji-char-row">
        ${wordButton(item?.char || '', kanjiReadingLabel(item), `<span class="kanji-char">${escapeHtml(item?.char || '')}</span>`)}
        <button type="button" class="kanji-writing-trigger" data-action="practice-kanji" data-kanji="${escapeHtml(item?.char || '')}" aria-label="Luyện viết chữ ${escapeHtml(item?.char || '')}" title="Luyện viết"><span aria-hidden="true">✎</span></button>
      </div>
      <div class="kanji-readings" lang="ja">
        ${readingChip('音', item?.on, 'kanji-on')}
        ${readingChip('訓', item?.kun, 'kanji-kun')}
        ${Number.isFinite(Number(item?.strokes)) ? `<span>${escapeHtml(item.strokes)} nét</span>` : ''}
      </div>
      <p class="kanji-hanviet" data-hanviet-for="${escapeHtml(item?.char || '')}" hidden></p>
      ${(() => { const vi = getVietnameseExplanation(lessonId, index); return vi ? `<p class="kanji-vi">${escapeHtml(vi)}</p>` : ''; })()}
      <ul class="kanji-word-list">
        ${(Array.isArray(item?.words) ? item.words : []).map((word) => { const wordVi = getKanjiWordVietnamese(lessonId, wordIndex++); return `<li>${wordButton(word?.jp || '', word?.reading || '')}${word?.en ? `<span class="book-meaning" lang="en">${escapeHtml(word.en)}</span>` : ''}${wordVi ? `<span class="book-meaning-vi">${escapeHtml(wordVi)}</span>` : ''}</li>`; }).join('')}
      </ul>
    </article>`).join('');
  const review = Array.isArray(content.reviewKanji) ? content.reviewKanji : [];
  return `
    <section class="content-section kanji-section">
      <h2 class="section-heading">Hán tự</h2>
      ${kanjiList.length ? '<div class="kanji-section-actions"><button type="button" class="study-btn" data-action="practice-sheet">✎ Luyện viết cả bài</button></div>' : ''}
      ${renderImagesSection(lessonId)}
      <div class="kanji-grid">${cards || '<p class="text-muted">Không có mục Hán tự trong bài này.</p>'}</div>
      ${review.length ? `<section class="review-kanji"><h3 class="subheading" lang="ja">よめるかな？</h3><div class="review-kanji-list">${review.map((item) => `<span class="review-kanji-item"><span lang="ja">${escapeHtml(item?.char || '')}</span>${readingLine([item?.on, item?.kun])}</span>`).join('')}</div></section>` : ''}
      ${renderQuestions(content.practice, lessonId, '練習')}
    </section>`;
}

function renderVocabulary(lessonId, content) {
  // Vietnamese explanations (data/book/vocabulary.vietnamese.json) are one
  // string per word, flattened across every section's words[] in order —
  // the exact same flattening scripts/generate-vietnamese-explanations.mjs
  // uses — so the index counter runs across sections, not per-section.
  let wordIndex = 0;
  const sections = (Array.isArray(content.sections) ? content.sections : []).map((section) => `
    <section class="vocab-book-section">
      ${section?.heading ? `<h3 class="subheading" lang="ja">${renderFurigana(section.heading)}</h3>` : ''}
      <div class="vocab-list">
        ${(Array.isArray(section?.words) ? section.words : []).map((word) => {
          const vi = getVietnameseExplanation(lessonId, wordIndex);
          wordIndex += 1;
          return `
          <article class="vocab-item">
            <div class="vocab-word">${wordButton(word?.jp || '', word?.reading || '')}</div>
            ${word?.en ? `<div class="vocab-meaning" lang="en">${escapeHtml(word.en)}</div>` : ''}
            ${vi ? `<div class="vocab-meaning-vi">${escapeHtml(vi)}</div>` : ''}
            ${word?.note ? `<div class="lesson-notes" lang="en">${escapeHtml(word.note)}</div>` : ''}
          </article>`;
        }).join('')}
      </div>
    </section>`).join('');
  return `<section class="content-section vocab-section"><h2 class="section-heading">Từ vựng</h2>${renderImagesSection(lessonId)}${sections}${renderQuestions(content.practice, lessonId, '練習 · Luyện tập')}</section>`;
}

function renderGrammar(lessonId, content) {
  // Vietnamese explanations (data/book/grammar.vietnamese.json) are one
  // string per pattern, in patterns[] order.
  const patterns = (Array.isArray(content.patterns) ? content.patterns : []).map((pattern, index) => `
    <article class="grammar-point">
      <h3 class="grammar-title" lang="ja">${renderGrammarNotation(pattern?.form || '')}</h3>
      ${pattern?.meaningEn ? `<p class="grammar-meaning" lang="en">${escapeHtml(pattern.meaningEn)}</p>` : ''}
      ${(() => { const vi = getVietnameseExplanation(lessonId, index); return vi ? `<p class="grammar-meaning-vi">${escapeHtml(vi)}</p>` : ''; })()}
      ${pattern?.connection ? `<p class="grammar-formation"><strong>Kết nối:</strong> <span lang="ja">${renderGrammarNotation(pattern.connection)}</span></p>` : ''}
      ${(Array.isArray(pattern?.examples) ? pattern.examples : []).map((example) => `
        <div class="example-box">
          ${renderJapaneseLine(example?.jp || '')}
          ${example?.en ? `<div class="vi-sentence example-meaning-en" lang="en">${escapeHtml(example.en)}</div>` : ''}
        </div>`).join('')}
    </article>`).join('');
  return `<section class="content-section grammar-section"><h2 class="section-heading">Ngữ pháp</h2>${patterns}${renderQuestions(content.practice, lessonId, '練習 · Luyện tập')}</section>`;
}

// Detect lines that look like a speaker turn in dialogue:
// "夫：" / "妻：" / "店の人：" / "アナウンス：" / "ナレーター：" / etc.
// Anything before a Japanese colon (：or :) + at least one kanji.
const SPEAKER_LINE = /^[^\s：:]{1,8}[：:]\s*/;

// Detect a passage that is a "document mock" — a printed DM / flyer / form
// with price tags, special headings, dates. Heuristic: more than 2 lines
// contain currency symbols (円/% OFF) or full-width date patterns.
const DOCUMENT_HINT = /(?:円|％|%|OFF|年会費|月会費|有効期限|開催期間|特典|20XX|年.{0,3}月.{0,3}日)/;

function classifyPassage(lines) {
  let dialogueHits = 0;
  let documentHits = 0;
  for (const line of lines) {
    if (SPEAKER_LINE.test(line)) dialogueHits++;
    if (DOCUMENT_HINT.test(line)) documentHits++;
  }
  if (dialogueHits >= 2) return 'dialogue';
  if (documentHits >= 3) return 'document';
  return 'plain';
}

function renderDialoguePassage(lines) {
  return `<div class="script-frame">${lines.map((line, idx) => {
    const m = line.match(SPEAKER_LINE);
    if (m) {
      const speaker = m[0].replace(/[：:]\s*$/, '');
      const rest = line.slice(m[0].length);
      return `<p class="line"><span class="num">${idx + 1}</span><span><span class="speaker">${escapeHtml(speaker)}</span>${renderFurigana(rest)}</span></p>`;
    }
    return `<p class="line"><span class="num">${idx + 1}</span><span>${renderFurigana(line)}</span></p>`;
  }).join('')}</div>`;
}

// A document-mock passage: detect heading-like lines (text matching one
// of a short whitelist of DM-style section headers) and render them as
// black pills; everything else stays as plain text.
const DOC_HEADING_WORDS = /^(開催期間|特典[12]|店名|期間|対象商品|条件|料金|サービス内容|ご注意|有効期限)$/;

function renderDocumentPassage(lines) {
  return `<div class="dm-frame">${lines.map((line) => {
    if (DOC_HEADING_WORDS.test(line.trim())) {
      return `<div class="dm-row heading">${escapeHtml(line.trim())}</div>`;
    }
    return `<div class="dm-row">${renderFurigana(line)}</div>`;
  }).join('')}</div>`;
}

const plainHead = (heading) => String(heading || '').replace(/\{([^|}]+)\|[^}]+\}/g, '$1');
// \b never fires after a kanji, so match the heading word itself.
const PROBLEM_HEADING = /^(問題|実戦問題|問い)/;
const PRACTICE_HEADING = /^練習/;

/**
 * Order a reading lesson the way the book prints it: each block of questions
 * directly under the passage it refers to, instead of every passage first
 * and every question at the end.
 *
 * Most lessons print one Problem passage and then its questions, so the
 * questions anchor to that passage. Day-7 lessons print several numbered
 * blocks (r5d7: 問題1, 問題2, 問題3); a question naming its block anchors to
 * that block's passage. A Practice passage (r3/r4) carries its own questions
 * when the lesson has no Problem block of its own in front of it; otherwise
 * the Practice item belongs to the Problem passage it follows. Anything left
 * over keeps the previous order: passages first, questions last.
 *
 * Pure string work over the stored headings and prompts, so it is unit
 * testable without a DOM.
 */
export function interleaveReading(passages, questions) {
  const list = Array.isArray(passages) ? passages : [];
  const items = Array.isArray(questions) ? questions : [];
  if (!list.length || !items.length) {
    return [
      ...list.map((passage) => ({ type: 'passage', passage })),
      ...(items.length ? [{ type: 'questions', questions: items.map((q, i) => ({ ...q, _originalIndex: i })) }] : []),
    ];
  }
  const headings = list.map((passage) => plainHead(passage?.heading).trim());
  const problemBlocks = new Map();
  headings.forEach((heading, i) => {
    const match = /問題\s*(\d+)/.exec(heading);
    if (match && !problemBlocks.has(Number(match[1]))) problemBlocks.set(Number(match[1]), i);
  });
  const firstProblemIndex = headings.findIndex((h) => PROBLEM_HEADING.test(h));
  const practiceIndex = headings.findIndex((h) => PRACTICE_HEADING.test(h));
  const anchored = list.map(() => []);
  const unplaced = [];
  let mainIndex;
  if (firstProblemIndex >= 0) {
    mainIndex = firstProblemIndex;
  } else if (practiceIndex >= 0) {
    mainIndex = practiceIndex;
  } else {
    mainIndex = list.length - 1;
  }
  // r3/r4 print 練習 then 問題 as the only two passages. The 練習 item belongs
  // under 練習 and the 問 items under 問題, so split by the 練習 marker.
  // The stored 練習 prompt drops the 練習 prefix and starts with the dialogue
  // instruction itself, so match that wording as well.
  const isPracticeItem = (firstLine) => /^練習/.test(firstLine) || /^次の会話文/.test(firstLine);
  if (practiceIndex >= 0 && firstProblemIndex > practiceIndex && problemBlocks.size === 0) {
    items.forEach((question, index) => {
      const firstLine = plainHead(String(question?.prompt || '').split(/\n+/)[0]);
      const target = isPracticeItem(firstLine) || index === 0 ? practiceIndex : firstProblemIndex;
      anchored[target].push({ ...question, _originalIndex: index });
    });
  } else {
    items.forEach((question, index) => {
      const firstLine = plainHead(String(question?.prompt || '').split(/\n+/)[0]);
      const numbered = /問題\s*(\d+)/.exec(firstLine);
      let target = mainIndex;
      if (numbered && problemBlocks.has(Number(numbered[1]))) target = problemBlocks.get(Number(numbered[1]));
      anchored[target].push({ ...question, _originalIndex: index });
    });
  }
  const chunks = [];
  for (let i = 0; i < list.length; i += 1) {
    const passage = list[i];
    chunks.push({ type: 'passage', passage });
    // Unheaded trailing passages are footnotes to the passage above them, so
    // they stay with it instead of dropping below its questions.
    let cursor = i;
    while (cursor + 1 < list.length && !headings[cursor + 1].trim()) {
      cursor += 1;
      chunks.push({ type: 'passage', passage: list[cursor] });
    }
    if (anchored[i].length) chunks.push({ type: 'questions', questions: anchored[i] });
    i = cursor;
  }
  if (unplaced.length) chunks.push({ type: 'questions', questions: unplaced });
  return chunks;
}

function renderReading(lessonId, content) {
  const renderPassage = (passage) => {
    const lines = String(passage?.text || '').split(/\n+/).filter(Boolean);
    const fullText = lines.join('\n');
    const kind = classifyPassage(lines);
    const heading = passage?.heading
      ? `<div class="passage-title-row"><h3 class="passage-title" lang="ja">${renderFurigana(passage.heading)}</h3>${ttsButton(fullText)}</div>`
      : `<div class="passage-title-row">${ttsButton(fullText)}</div>`;
    const body = kind === 'dialogue'
      ? renderDialoguePassage(lines)
      : kind === 'document'
        ? renderDocumentPassage(lines)
        : lines.map((line) => renderJapaneseLine(line, 'passage-line', { tts: false })).join('');
    return `
    <article class="passage-block">
      ${heading}
      ${body}
    </article>`;
  };
  // The book interleaves passage and questions: each block of questions sits
  // directly under the passage it refers to. Interleave them back instead of
  // printing every passage first and every question at the end.
  const ordered = interleaveReading(content.passages, content.questions);
  const body = ordered.map((chunk) => chunk.type === 'passage'
    ? renderPassage(chunk.passage)
    : renderQuestions(chunk.questions, lessonId, '')).join('');
  return `
    <section class="content-section reading-section">
      <h2 class="section-heading">Đọc hiểu</h2>
      ${content.intro ? `<p class="section-intro" lang="ja">${renderFurigana(content.intro)}</p>` : ''}
      ${renderImagesSection(lessonId)}
      ${body}
    </section>`;
}

function renderListening(lessonId, content) {
  const scriptLines = String(content.script || '').split(/\n+/).filter(Boolean);
  const scriptFull = scriptLines.join('\n');
  const scriptKind = classifyPassage(scriptLines);
  const scriptBody = scriptKind === 'dialogue'
    ? renderDialoguePassage(scriptLines)
    : scriptLines.map((line) => renderJapaneseLine(line, 'transcript-line', { tts: false })).join('');
  const script = `${scriptLines.length ? `<div class="script-title-row"><h3 class="subheading" lang="ja">Bản ghi</h3>${ttsButton(scriptFull)}</div>` : ''}${scriptBody}`;
  const audioTracks = Array.isArray(content.audioTracks) ? content.audioTracks : [];
  const introTracks = Array.isArray(content.introTracks) ? content.introTracks : [];
  const coverage = content.audioCoverage && typeof content.audioCoverage === 'object'
    ? content.audioCoverage
    : null;
  const trackMarkup = audioTracks.length
    ? `<div class="lesson-audio-list">${audioTracks.map((track) => `
        <figure class="lesson-audio-track">
          <figcaption>${escapeHtml(track?.label || 'Audio')}</figcaption>
          <audio controls preload="metadata" data-lesson-audio-key="${escapeHtml(track?.src || '')}">Trình duyệt không hỗ trợ phát âm thanh.</audio>
        </figure>`).join('')}</div>`
    : content.audio
      ? `<audio class="lesson-audio" controls preload="metadata" data-lesson-audio-key="${escapeHtml(content.audio)}">Trình duyệt không hỗ trợ phát âm thanh.</audio>`
      : '<p class="text-muted">Bản ghi bài tập của bài này chưa có trong bộ nguồn cục bộ.</p>';
  const coverageMarkup = coverage
    ? `<p class="audio-coverage audio-coverage--${escapeHtml(coverage.status || 'missing')}" role="status">Audio bài tập: ${escapeHtml(coverage.present ?? 0)}/${escapeHtml(coverage.required ?? 0)} track cục bộ${Number(coverage.missing) > 0 ? ` · thiếu ${escapeHtml(coverage.missing)}` : ' · đủ bộ'}.</p>`
    : '';
  const introMarkup = introTracks.length
    ? `<details class="lesson-audio-intros"><summary>Audio giới thiệu chương (${introTracks.length})</summary>${introTracks.map((track) => `
        <figure class="lesson-audio-track">
          <figcaption>${escapeHtml(track?.label || 'Intro')}</figcaption>
          <audio controls preload="metadata" data-lesson-audio-key="${escapeHtml(track?.src || '')}">Trình duyệt không hỗ trợ phát âm thanh.</audio>
        </figure>`).join('')}</details>`
    : '';
  return `
    <section class="content-section listening-section">
      <h2 class="section-heading">Nghe hiểu</h2>
      ${coverageMarkup}${trackMarkup}${introMarkup}
      ${renderImagesSection(lessonId)}
      ${renderQuestions(content.questions, lessonId, 'Câu hỏi nghe hiểu')}
      ${script ? `<details class="transcript-block"><summary>Xem lời thoại sau khi nghe</summary>${script}</details>` : ''}
    </section>`;
}

function renderBookContent(categoryId, content, lessonId = '') {
  if (!content || typeof content !== 'object') return `
    <div class="lesson-empty-state" role="status">
      <div class="spinner" aria-hidden="true"></div>
      <p>Đang tải nội dung bài học…</p>
    </div>`;
  if (categoryId === 'kanji') return renderKanji(lessonId, content);
  if (categoryId === 'vocabulary') return renderVocabulary(lessonId, content);
  if (categoryId === 'grammar') return renderGrammar(lessonId, content);
  if (categoryId === 'reading') return renderReading(lessonId, content);
  if (categoryId === 'listening') return renderListening(lessonId, content);
  return '<p class="text-muted">Không có renderer cho danh mục này.</p>';
}

function renderToolbar(done, bookmarked) {
  return `
    <div class="lesson-toolbar">
      <button type="button" class="back-btn" data-action="back">← Quay lại</button>
      <div class="lesson-toolbar-actions">
        <button type="button" class="furigana-toggle-btn" data-action="toggle-furigana" aria-pressed="${getFurigana()}">${getFurigana() ? 'あ' : 'ア'}<span class="sr-only">Furigana</span></button>
        <button type="button" class="bookmark-btn${bookmarked ? ' is-saved' : ''}" data-action="bookmark" aria-pressed="${bookmarked}" aria-label="${bookmarked ? 'Bỏ lưu bài học' : 'Lưu bài học'}">${bookmarked ? '★' : '☆'}</button>
        <button type="button" class="complete-toggle-btn${done ? ' is-done' : ''}" data-action="toggle-complete" aria-pressed="${done}">${done ? 'Bỏ đánh dấu' : 'Đánh dấu đã học'}</button>
      </div>
    </div>`;
}

function pageHtml(found, lessonId, content) {
  const { lesson, category, week } = found;
  const unit = category?.id === 'listening' ? 'Chương' : 'Tuần';
  const title = content?.title || lesson.title || '';
  const titleEn = content?.titleEn || lesson.titleEn || '';
  return `
    <article class="lesson-page">
      ${renderToolbar(isDone(lesson.id), learningState.isBookmarked(lesson.id))}
      <header class="lesson-header">
        <div class="lesson-header-meta">${escapeHtml(category?.name || '')} • ${unit} ${escapeHtml(week?.week ?? '')} • Ngày ${escapeHtml(lesson.day ?? '')}</div>
        <div class="lesson-header-title-row">
          <h1 class="lesson-header-title" data-route-heading lang="ja">${renderFurigana(title)}</h1>
          <button type="button" class="view-book-btn view-book-btn-header" data-action="view-book" aria-label="Xem trang sách">📖 Xem sách</button>
        </div>
        ${titleEn ? `<p class="lesson-title-en" lang="en">${escapeHtml(titleEn)}</p>` : ''}
      </header>
      ${sessionLessonBar(lessonId)}
      <nav class="lesson-local-nav" aria-label="Mục lục bài học">
        <button type="button" data-action="jump-to" data-target="lesson-content">Nội dung</button>
        <button type="button" data-action="jump-to" data-target="lesson-practice" data-lesson-practice-link>Luyện tập</button>
        <button type="button" data-action="jump-to" data-target="lesson-recall" data-lesson-recall-link hidden>Thẻ nhớ</button>
        <button type="button" data-action="jump-to" data-target="lesson-revision" data-lesson-revision-link>Ôn AI</button>
        <button type="button" data-action="ask-tutor">Gia sư</button>
        <span class="lesson-local-progress"><strong data-lesson-progress-text>0/0 câu</strong><progress max="1" value="0" data-lesson-progress aria-label="Tiến độ câu luyện tập"></progress></span>
      </nav>
      <div class="lesson-body" id="lesson-content">${renderBookContent(category?.id, content, lessonId)}</div>
      <section class="lesson-recall" data-lesson-recall id="lesson-recall" hidden></section>
      <section class="quiz-block lesson-revision" id="lesson-revision" data-lesson-revision aria-labelledby="lesson-revision-heading">
        <header class="lesson-revision-head">
          <h3 class="subheading" id="lesson-revision-heading">Ôn lại</h3>
          <button type="button" class="profile-skip-btn" data-action="refresh-revision">Tạo câu ôn AI</button>
        </header>
        <p class="lesson-revision-status" data-revision-status role="status" aria-live="polite">Luyện thêm với câu hỏi AI theo yêu cầu. Đáp án AI chỉ dùng tham khảo.</p>
      </section>
      ${sessionLessonBar(lessonId)}
      <div class="lesson-footer-actions">
        <button type="button" class="tutor-lesson-btn" data-action="ask-tutor">🎓 Hỏi gia sư AI</button>
        <button type="button" class="back-btn back-btn-bottom" data-action="back">← Quay lại tổng quan</button>
      </div>
    </article>`;
}

/**
 * One AI-written revision question, in the same shape handleQuiz already knows
 * how to grade. The review key is prefixed `:r` so these never collide with
 * the book's `:q` keys in the spaced-repetition log.
 */
function renderRevisionItem(question, lessonId, index) {
  const options = Array.isArray(question?.options) ? question.options : [];
  const correct = Number.isInteger(question?.answerIndex) ? question.answerIndex : -1;
  const note = String(question?.note || '').trim();
  return `
    <div class="quiz-question" data-revision data-kind="choice" data-answer-source="ai-solved" data-review-prompt="${escapeHtml(question?.prompt || '')}" data-review-options="${escapeHtml(JSON.stringify(options))}" data-correct-idx="${correct}" data-review-key="${escapeHtml(`${lessonId}:r${index}`)}"${note ? ` data-revision-note="${escapeHtml(note)}"` : ''}>
      <div class="quiz-q-text" lang="ja">${renderFurigana(question?.prompt || '')}</div>
      <div class="quiz-options">
        ${options.map((option, optionIndex) => `<button type="button" class="quiz-option" data-action="quiz-option" data-idx="${optionIndex}" lang="ja">${renderFurigana(option)}</button>`).join('')}
      </div>
      <div class="quiz-explain" role="status" hidden></div>
    </div>`;
}

function handleQuiz(action, button, lessonId, categoryId) {
  const result = handleQuizAction(action, button);
  if (!result) return;
  const { container } = result;
  const correct = result.kind === 'choice' ? result.correctIndex : -1;
  const selected = result.kind === 'choice' ? result.selected : -1;
  const wasCorrect = result.isCorrect === true;
  const reviewKey = container.dataset.reviewKey || `${lessonId}:quiz`;
  // Ordering and multi-select are assessed only in the original exercise.
  // A negative index keeps them out of single-choice mini-tests.
  const isRecorded = result.isCorrect !== null && container.dataset.answerSource === 'book'
    && container.dataset.revision === undefined;
  if (isRecorded) {
    const originalOptions = JSON.parse(container.dataset.reviewOptions || '[]');
    const ordered = result.kind === 'order';
    const join = indices => indices.map(i => originalOptions[i]).join(ordered ? ' → ' : ' / ');
    const answer = ordered ? container.dataset.answerOrder : container.dataset.answerSet;
    learningState.recordReview({
      key: reviewKey,
      lessonId,
      categoryId,
      prompt: container.dataset.reviewPrompt || 'Câu hỏi ôn tập',
      correctAnswer: correct >= 0 ? originalOptions[correct] : join(answer.split(',')),
      options: originalOptions,
      correctIndex: correct,
      selectedAnswer: selected >= 0 ? originalOptions[selected] : join(result.selected),
      source: 'lesson-book',
      correct: wasCorrect,
      now: new Date(),
    });
  }
  if (result.isCorrect === false && !container.querySelector('.quiz-inline-coach')) {
    container.insertAdjacentHTML('beforeend', `
      <div class="quiz-inline-coach">
        <span>${container.dataset.answerSource !== 'book' ? 'Đáp án tham khảo — hãy kiểm tra cùng gia sư.' : isRecorded ? 'Đã ghi vào sổ lỗi và lên lịch ôn.' : 'Xem đáp án ở trên, rồi hỏi gia sư nếu chưa rõ.'}</span>
        <button type="button" class="study-btn" data-action="ask-tutor">Hỏi gia sư về lỗi này</button>
      </div>`);
  }
  const page = container.closest('.lesson-page');
  updateLessonProgress(page);
  void maybeAutoComplete(page, lessonId, categoryId);
}

/**
 * Finishing every practice question is the learner saying they are done with
 * the lesson, so record it instead of making them hunt for the button.
 *
 * The toolbar is patched in place rather than repainted: `is-answered` lives
 * only in the DOM, so a re-render here would blank the quiz they just
 * finished.
 */
async function maybeAutoComplete(scope, lessonId, categoryId) {
  if (!scope || !lessonId) return;
  // Only the book's practice decides completion. The "Ôn lại" set is extra
  // drilling on top, so requiring it would make finishing a lesson harder the
  // moment the AI wrote more questions.
  const questions = bookQuestions(scope);
  const answered = questions.filter((question) => question.classList.contains('is-answered'));
  if (!questions.length || answered.length < questions.length) return;

  const { changed } = await completeLessonOnce({ lessonId, categoryId });
  if (!changed) return;
  // The companion celebrates a completion from the dashboard too; earning it
  // by finishing the practice deserves the same reaction.
  announceLessonCompleted({ id: lessonId, done: true, streak: Number((getStreak() || {}).streak) || 0 });
  if (!scope.isConnected) return;

  const button = scope.querySelector('[data-action="toggle-complete"]');
  if (button) {
    button.classList.add('is-done');
    button.setAttribute('aria-pressed', 'true');
    button.textContent = 'Bỏ đánh dấu';
  }
  const status = scope.querySelector('[data-lesson-progress-text]');
  if (status) status.textContent = `${questions.length}/${questions.length} câu · đã hoàn thành`;
}

/** The book's own practice questions — never the AI revision set. */
function bookQuestions(scope) {
  return [...(scope?.querySelectorAll('#lesson-content .quiz-question') || [])];
}

function updateLessonProgress(scope) {
  if (!scope) return;
  const questions = bookQuestions(scope);
  const answered = questions.filter((question) => question.classList.contains('is-answered')).length;
  const output = scope.querySelector('[data-lesson-progress-text]');
  const progress = scope.querySelector('[data-lesson-progress]');
  if (output) output.textContent = `${answered}/${questions.length} câu`;
  if (progress) {
    progress.max = Math.max(1, questions.length);
    progress.value = answered;
    progress.setAttribute('aria-label', `Đã làm ${answered} trên ${questions.length} câu luyện tập`);
  }
  const block = scope.querySelector('#lesson-content .quiz-block');
  const link = scope.querySelector('[data-lesson-practice-link]');
  if (block) block.id = 'lesson-practice';
  if (link) {
    link.hidden = !block;
    link.disabled = !block;
  }
}

/**
 * Scroll to a section of the lesson.
 *
 * These used to be `<a href="#lesson-practice">`, which in a hash-routed app
 * is not an in-page anchor at all: it rewrites location.hash, the router fails
 * to parse it as a route and falls back to the dashboard. Clicking "Luyện tập"
 * therefore threw the learner out of the lesson entirely.
 */
function jumpToSection(scope, targetId) {
  const target = scope?.querySelector(`#${CSS.escape(String(targetId || ''))}`);
  if (!target) return;
  // Instant, like the anchors these buttons replaced. A smooth scroll is
  // driven by animation frames, so it silently does nothing whenever the tab
  // is not painting — and a 3000px animated jump is disorienting anyway.
  target.scrollIntoView({ block: 'start' });
  // Move focus too, so the jump works for keyboard and screen-reader users
  // instead of only moving the viewport.
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
}

function lessonContext(found, content) {
  const compact = lessonContentForTutor(content);
  return {
    lessonId: found.lesson.id,
    category: found.category?.name || found.category?.id || '',
    title: plainJapanese(content?.title || found.lesson.title || ''),
    titleEn: content?.titleEn || found.lesson.titleEn || '',
    content: compact,
  };
}

export function renderLesson(root, id) {
  let popup = null;
  let popupTrigger = null;
  let popupDialog = null;
  let tutorModal = null;
  let tutorController = null;
  let tutorTrigger = null;
  let tutorDialog = null;
  let bookViewer = null;
  let bookViewerTrigger = null;
  let bookViewerDialog = null;
  let writingPad = null;
  let recallQueue = [];
  let recallIndex = 0;
  let recallRevealed = false;
  const studyTimer = startLessonTimer(id);

  const closePopup = () => {
    if (!popup) return;
    popupDialog?.release();
    popupDialog = null;
    popup.remove();
    popup = null;
    popupTrigger?.focus?.();
    popupTrigger = null;
  };

  const closeTutorModal = () => {
    if (!tutorModal) return;
    tutorController?.cleanup?.();
    tutorController = null;
    tutorDialog?.release();
    tutorDialog = null;
    tutorModal.remove();
    tutorModal = null;
    tutorTrigger?.focus?.();
    tutorTrigger = null;
  };

  const paint = () => {
    const found = findLesson(id);
    if (!found) {
      root.innerHTML = '<div class="lesson-page lesson-not-found"><p role="alert">Không tìm thấy bài học.</p><button type="button" class="back-btn" data-action="back">← Quay lại</button></div>';
      return;
    }
    const bookContent = getBookContent(id);
    root.innerHTML = pageHtml(found, id, bookContent);
    updateLessonProgress(root.querySelector('.lesson-page'));
    hydrateLessonAudio(root);
    void hydrateHanViet(root);
    if (bookContent) {
      const items = buildKnowledgeItems(id, found.category.id, bookContent, (index) => getVietnameseExplanation(id, index));
      recallQueue = selectKnowledgeQueue(items, learningState.getReviews());
      recallIndex = 0;
      recallRevealed = false;
      const recallLink = root.querySelector("[data-lesson-recall-link]");
      if (recallLink) recallLink.hidden = !items.length;
      paintRecall(items.length);
    }
  };

  function paintRecall(total = recallQueue.length) {
    const section = root.querySelector('[data-lesson-recall]');
    if (!section || !total) return;
    section.hidden = false;
    const item = recallQueue[recallIndex];
    section.innerHTML = `<h2 class="subheading">Thẻ ghi nhớ</h2>
      <p class="readiness-evidence">Nhớ lại kiến thức rồi tự đánh giá. Kết quả lên lịch ôn, không tính vào mức sẵn sàng thi.</p>
      ${item ? `<p class="eyebrow">${recallIndex + 1}/${recallQueue.length} thẻ mới hoặc đến hạn</p>
        <p class="recall-prompt" lang="ja">${escapeHtml(item.prompt)}</p>
        ${recallRevealed ? `<div class="recall-answer">${item.kind === 'grammar' ? renderGrammarNotation(item.correctAnswer) : renderFurigana(item.correctAnswer)}</div>
          <div class="recall-actions"><button type="button" class="study-btn" data-action="recall-wrong">Chưa nhớ</button><button type="button" class="complete-modal-btn" data-action="recall-correct">Đã nhớ</button></div>`
          : '<button type="button" class="complete-modal-btn" data-action="recall-reveal">Xem đáp án</button>'}`
        : '<p role="status">Đã hoàn thành các thẻ đến hạn trong bài.</p>'}`;
  }

  /**
   * Fill in the âm Hán Việt under each kanji. Lazy, and silent for characters
   * the build could not confirm a reading for — see js/kanji-hanviet.js.
   */
  const hydrateHanViet = async (root) => {
    const slots = [...root.querySelectorAll('[data-hanviet-for]')];
    if (!slots.length) return;
    await loadHanViet();
    for (const slot of slots) {
      if (!slot.isConnected) continue;
      const reading = formatHanViet(hanVietOf(slot.dataset.hanvietFor));
      if (!reading) continue;
      slot.textContent = reading;
      slot.hidden = false;
    }
  };

  /**
   * Fill the "Ôn lại" block. The questions come from a table every learner
   * shares, so this is almost always one cheap read; only the first visit to a
   * lesson anywhere pays for generation.
   */
  const hydrateRevision = async (root, found, id, content, { refresh = false } = {}) => {
    const section = root.querySelector('[data-lesson-revision]');
    if (!section) return;
    const refreshBtn = section.querySelector('[data-action="refresh-revision"]');

    // Clear whatever is showing so a refresh cannot leave the old set on
    // screen next to the new one.
    section.querySelector('.lesson-revision-lead')?.remove();
    section.querySelector('.quiz-section')?.remove();
    let status = section.querySelector('[data-revision-status]');
    if (!status) {
      section.insertAdjacentHTML('beforeend', '<p class="lesson-revision-status" data-revision-status role="status" aria-live="polite"></p>');
      status = section.querySelector('[data-revision-status]');
    }
    status.textContent = refresh ? 'Đang soạn bộ câu mới…' : 'Đang soạn câu ôn thêm cho bài này…';
    if (refreshBtn) refreshBtn.disabled = true;

    const { questions, error } = await fetchLessonReview({
      lessonId: id,
      lesson: found?.lesson,
      content,
      practice: content?.practice,
      refresh,
    });
    // paint() replaces the page wholesale, so a detached section is the signal
    // that this result belongs to a render nobody is looking at any more.
    if (!section.isConnected) return;
    if (refreshBtn) refreshBtn.disabled = false;

    if (!questions.length) {
      status.textContent = error === 'offline'
        ? 'Phần ôn lại cần kết nối mạng.'
        : 'Chưa soạn được phần ôn lại cho bài này. Thử lại sau nhé.';
      return;
    }

    status.remove();
    section.insertAdjacentHTML('beforeend', `
      <p class="lesson-revision-lead">${questions.length} câu luyện thêm, soạn riêng từ nội dung bài này — không trùng với phần 練習 ở trên.</p>
      <div class="quiz-section">${questions.map((question, index) => renderRevisionItem(question, id, index)).join('')}</div>`);

    if (refreshBtn) { refreshBtn.dataset.generated = 'true'; refreshBtn.textContent = '↻ Làm mới'; }
    const link = root.querySelector('[data-lesson-revision-link]');
    if (link) link.hidden = false;
  };

  // Shared popup lifecycle for both tap-a-word (definition) and tap-a-sentence
  // (translation) explanations — same backdrop/cache/error handling, different prompt.
  const showExplanationPopup = async ({ trigger, titleHtml, cacheKey, buildPrompt }) => {
    closePopup();
    popupTrigger = trigger;
    const cached = getKanjiGloss(cacheKey);
    const dialog = document.createElement('div');
    dialog.className = 'word-popup-backdrop';
    dialog.innerHTML = `
      <section class="word-popup" role="dialog" aria-modal="true" aria-labelledby="word-popup-title">
        <button type="button" class="word-popup-close" data-popup-close aria-label="Đóng giải thích">×</button>
        <h2 id="word-popup-title" lang="ja">${titleHtml}</h2>
        <div class="word-popup-body" role="status" aria-live="polite">${cached ? renderFurigana(cached) : 'Đang hỏi Gemini…'}</div>
      </section>`;
    document.body.appendChild(dialog);
    popup = dialog;
    dialog.querySelector('[data-popup-close]')?.addEventListener('click', closePopup);
    dialog.addEventListener('click', (event) => { if (event.target === dialog) closePopup(); });
    popupDialog = activateModalDialog(dialog, {
      trigger,
      initialFocus: dialog.querySelector('[data-popup-close]'),
      onEscape: closePopup,
    });
    if (cached) return;

    const epoch = getCurrentRoute().epoch;
    try {
      const result = await askText(buildPrompt());
      if (!isRouteActive('lesson', id, epoch)) return;
      setKanjiGloss(cacheKey, result);
      const body = popup?.querySelector('.word-popup-body');
      if (body) body.innerHTML = renderFurigana(result);
    } catch (error) {
      const body = popup?.querySelector('.word-popup-body');
      if (body) body.textContent = `Không thể tải giải thích: ${error?.message || 'lỗi không xác định'}`;
    }
  };

  const openExplanation = (button) => {
    const word = button.dataset.word || '';
    const reading = button.dataset.reading || '';
    if (!word) return;
    const found = findLesson(id);
    const lessonTitle = plainJapanese(getBookContent(id)?.title || found?.lesson?.title || '');
    const context = button.closest('.kanji-item, .vocab-item, .example-box, .quiz-question, .transcript-line')
      ?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 320) || '';
    return showExplanationPopup({
      trigger: button,
      titleHtml: `${escapeHtml(word)}${reading ? `（${escapeHtml(reading)}）` : ''}`,
      cacheKey: `${id}|word|${word}|${reading}|${context}`,
      buildPrompt: () => ({
        system: 'Bạn là giáo viên tiếng Nhật N2. Trả lời ngắn gọn bằng tiếng Việt, không dùng HTML.',
        user: `Người học vừa bấm vào 「${word}」${reading ? `(${reading})` : ''} trong bài "${lessonTitle}"${context ? `, ngữ cảnh: "${context}"` : ''}. Hãy giải thích ngắn gọn bằng tiếng Việt nghĩa phù hợp ngữ cảnh và cách dùng. Kèm 1 ví dụ ngắn có furigana {漢字|かな}.`,
      }),
    });
  };

  const openSentenceExplanation = (button) => {
    const jp = plainJapanese(button.dataset.jp || '');
    if (!jp) return;
    const found = findLesson(id);
    const lessonTitle = plainJapanese(getBookContent(id)?.title || found?.lesson?.title || '');
    return showExplanationPopup({
      trigger: button,
      titleHtml: 'Dịch sang tiếng Việt',
      cacheKey: `${id}|sentence|${jp}`,
      buildPrompt: () => ({
        system: 'Bạn là giáo viên tiếng Nhật N2. Trả lời ngắn gọn bằng tiếng Việt, không dùng HTML.',
        user: `Người học vừa bấm vào câu tiếng Nhật sau trong bài "${lessonTitle}": "${jp}". Hãy dịch câu này sang tiếng Việt, và nếu có điểm ngữ pháp hoặc từ vựng đáng chú ý thì giải thích thật ngắn gọn.`,
      }),
    });
  };

  const onClick = async (event) => {
    const image = event.target.closest('.lesson-image-figure img');
    if (image) {
      if (document.fullscreenElement === image) document.exitFullscreen?.();
      else image.requestFullscreen?.();
      return;
    }
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'back') navigate(getLessonReturnRoute());
    else if (action === 'jump-to') jumpToSection(button.closest('.lesson-page'), button.dataset.target);
    else if (action === 'session-next') advanceSessionFromLesson(id);
    else if (action === 'practice-sheet') {
      const chars = (getBookContent(id)?.kanji || []).map((item) => item?.char || '');
      openKanjiSheet({ characters: chars, title: findLesson(id)?.lesson?.title || '', lessonId: id, trigger: button });
    }
    else if (action === 'refresh-revision') {
      const content = getBookContent(id);
      if (content) void hydrateRevision(root, findLesson(id), id, content, { refresh: button.dataset.generated === 'true' });
    }
    else if (action === 'recall-reveal') {
      recallRevealed = true;
      paintRecall();
      root.querySelector('[data-action="recall-wrong"]')?.focus();
    }
    else if ((action === 'recall-correct' || action === 'recall-wrong') && recallRevealed && recallQueue[recallIndex]) {
      const item = recallQueue[recallIndex++];
      const correct = action === 'recall-correct';
      learningState.recordReview({ ...item, correct, source: 'flashcard', selectedAnswer: correct ? 'Đã nhớ' : 'Chưa nhớ' });
      recallRevealed = false;
      paintRecall();
      root.querySelector('[data-action="recall-reveal"]')?.focus();
    }
    else if (action === 'toggle-furigana') {
      setFurigana(!getFurigana());
      button.setAttribute('aria-pressed', String(getFurigana()));
      button.innerHTML = `${getFurigana() ? 'あ' : 'ア'}<span class="sr-only">Furigana</span>`;
    }
    else if (action === 'toggle-complete') {
      const found = findLesson(id);
      const result = await toggleLessonCompletion({ lessonId: id, categoryId: found?.category?.id || '' });
      if (result.requiresAuth) return;
      const done = isDone(id);
      button.classList.toggle('is-done', done);
      button.setAttribute('aria-pressed', String(done));
      button.textContent = done ? 'Bỏ đánh dấu' : 'Đánh dấu đã học';
    }
    else if (action === 'bookmark') {
      const saved = learningState.toggleBookmark(id);
      button.classList.toggle('is-saved', saved);
      button.setAttribute('aria-pressed', String(saved));
      button.setAttribute('aria-label', saved ? 'Bỏ lưu bài học' : 'Lưu bài học');
      button.textContent = saved ? '★' : '☆';
    }
    else if (action === 'view-book') openBookViewer(button);
    else if (action === 'speak') speak(button.dataset.jp || '');
    else if (QUIZ_ACTIONS.has(action)) handleQuiz(action, button, id, findLesson(id)?.category?.id || '');
    else if (action === 'explain-word') openExplanation(button);
    else if (action === 'explain-sentence') openSentenceExplanation(button);
    else if (action === 'practice-kanji') {
      writingPad?.close?.();
      writingPad = openKanjiWritingPad({ character: button.dataset.kanji || '', trigger: button });
    }
    else if (action === 'ask-tutor') openTutorModal(button);
  };

  const openTutorModal = (trigger) => {
    const found = findLesson(id);
    if (!found) return;
    closeTutorModal();
    clearTutorHistory();
    const context = lessonContext(found, getBookContent(id));
    const question = trigger.closest('.quiz-question');
    const review = question && learningState.getReviews().find((entry) => entry.key === question.dataset.reviewKey && entry.source === 'lesson-book' && question.dataset.answerSource === 'book');
    if (question) {
      const options = JSON.parse(question.dataset.reviewOptions || '[]');
      const selected = Number(question.dataset.selectedIdx);
      const correct = Number(question.dataset.correctIdx);
      const indexes = (name) => (question.dataset[name] || '').split(',').filter(Boolean).map((i) => options[Number(i)]);
      context.focusedQuestion = {
        prompt: question.dataset.reviewPrompt || review?.prompt || '',
        options,
        selectedAnswer: options[selected] || review?.selectedAnswer || '',
        correctAnswer: options[correct] || review?.correctAnswer
          || indexes('answerOrder').join(' → ') || indexes('answerSet').join(' / ') || question.dataset.answerText || '',
        source: { book: 'book-key', 'ai-solved': 'ai-reference' }[question.dataset.answerSource] || 'unverified',
      };
    }
    setTutorContext(context);
    tutorTrigger = trigger;
    const dialog = document.createElement('div');
    dialog.className = 'modal-overlay active tutor-modal-overlay';
    dialog.innerHTML = `
      <div class="modal-card tutor-modal-card" role="dialog" aria-modal="true" aria-labelledby="tutor-modal-title">
        <div class="modal-header">
          <h3 id="tutor-modal-title">🎓 Hỏi gia sư AI</h3>
          <button type="button" class="modal-close" data-tutor-modal-close aria-label="Đóng gia sư AI">×</button>
        </div>
        <div class="modal-body tutor-modal-body"></div>
      </div>`;
    document.body.appendChild(dialog);
    tutorModal = dialog;
    dialog.querySelector('[data-tutor-modal-close]')?.addEventListener('click', closeTutorModal);
    dialog.addEventListener('click', (event) => { if (event.target === dialog) closeTutorModal(); });
    tutorController = renderTutor(dialog.querySelector('.tutor-modal-body'));
    tutorDialog = activateModalDialog(dialog, {
      trigger,
      initialFocus: dialog.querySelector('[data-tutor-modal-close]'),
      onEscape: closeTutorModal,
    });
  };

  const closeBookViewer = () => {
    if (!bookViewer) return;
    bookViewerDialog?.release();
    bookViewerDialog = null;
    bookViewer.remove();
    bookViewer = null;
    bookViewerTrigger?.focus?.();
    bookViewerTrigger = null;
  };

  const openBookViewer = (trigger) => {
    const pages = buildBookViewerModel(getLessonImages(id));
    if (!pages.length) {
      alert('Bài này chưa có ảnh trang sách.');
      return;
    }

    closeBookViewer();
    bookViewerTrigger = trigger;
    const dialog = document.createElement('div');
    dialog.className = 'modal-overlay active book-viewer-overlay';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Xem trang sách');
    dialog.innerHTML = `
      <div class="modal-card book-viewer-card">
        <div class="modal-header">
          <h3 lang="ja">📖 ${escapeHtml(plainJapanese(getBookContent(id)?.title || ''))}</h3>
          <button type="button" class="modal-close" data-book-viewer-close aria-label="Đóng trình đọc sách">×</button>
        </div>
        <div class="modal-body book-viewer-body">
          ${renderBookViewerStrip(pages)}
        </div>
      </div>`;
    document.body.appendChild(dialog);
    bookViewer = dialog;
    dialog.querySelector('[data-book-viewer-close]')?.addEventListener('click', closeBookViewer);
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeBookViewer();
    });
    bookViewerDialog = activateModalDialog(dialog, {
      trigger,
      initialFocus: dialog.querySelector('[data-book-viewer-close]'),
      onEscape: closeBookViewer,
    });
    dialog.querySelector('.book-viewer-body')?.addEventListener('click', (event) => {
      const image = event.target.closest('.book-viewer-page');
      if (!image) return;
      if (document.fullscreenElement) document.exitFullscreen?.();
      else image.closest('.book-viewer-strip')?.requestFullscreen?.();
    });
  };

  root.addEventListener('click', onClick);

  // The book payload is fetched per category on demand (see js/book-content.js),
  // so the first paint may not have this lesson's body yet. lessons.json carries
  // the title, which is enough to render the frame, and the full body swaps in
  // when the category lands — so the page is interactive immediately instead of
  // waiting on a 2.3 MB download.
  const epoch = getCurrentRoute().epoch;
  paint();
  void ensureLessonContent(id).then((status) => {
    if (!isRouteActive('lesson', id, epoch)) return;
    if (getBookContent(id)) {
      if (!root.querySelector('#lesson-content .content-section')) paint();
      return;
    }
    if (status === 'failed') {
      root.querySelector('.lesson-empty-state')?.replaceChildren(
        Object.assign(document.createElement('p'), { textContent: 'Không tải được nội dung bài học. Kiểm tra kết nối rồi thử lại.' })
      );
    }
  });

  return {
    cleanup() {
      root.removeEventListener('click', onClick);
      closePopup();
      closeTutorModal();
      closeBookViewer();
      writingPad?.close?.();
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
      studyTimer.flush();
    },
  };
}
