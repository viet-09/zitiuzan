// js/lesson.js — book-backed lesson renderer, quizzes, TTS, tutor context,
// and cached Vietnamese explanations for tappable Japanese headwords.
import { findLesson, getBookContent, getKanjiGloss, setKanjiGloss, setTutorContext, clearTutorHistory, isDone, getLessons, PROGRESS_PULLED_EVENT, } from './store.js';
import { ifStillHere, navigate, getCurrentRoute, isRouteActive } from './router.js';
import { getLessonReturnRoute } from './dashboard.js';
import { buildFuriganaMarkup, renderFurigana, setFurigana, getFurigana } from './furigana.js';
import { askText } from './gemini.js';
import { renderTutor } from './tutor.js';
import { getQuestionClassification, getLessonImages, getVietnameseExplanation, getKanjiWordVietnamese } from './store.js';
import { questionTypeInfo } from './question-types.js';
import {
  QUIZ_ACTIONS, bindTableScroll, handleQuizAction, handleQuizKeydown, isDialogue, renderAudioTrack, renderDialogue, renderFigure, renderPagePointer,
  renderPassageTable, renderQuizItem, reviewEntry, singleChoiceOptions,
} from './quiz-items.js';
import {
  aroundFigure, exampleGroups, isLeadSentence, isTimedReadingPassage, timedReadingSpeed, listeningBlocks, missingPracticePage, passageParts, passageSegments, readingBlocks, readingIntro, splitBilingualIntro, timedReadingChars,
} from './book-layout.js';
import { advanceSessionFromLesson, sessionLessonBar } from './session-page.js';
import { STUDY_STATE_APPLIED_EVENT } from './study-state-sync.js';
import { LEGACY_EXPLAIN_SYSTEM, lessonContentForTutor } from './tutor-prompt.js';
import { hydrateLessonAudio } from './lesson-audio.js';
import { startLessonTimer } from './study-time.js';
import { completeLessonOnce, toggleLessonCompletion } from './completion.js';
import { learningState } from './learning-state.js';
import { buildKnowledgeItems, selectKnowledgeQueue } from './knowledge-items.js';
import { buildBookViewerModel, renderBookViewerStrip } from './book-viewer.js';
import { activateModalDialog } from './modal-dialog.js';
import { openKanjiWritingPad } from './kanji-writing.js?v=113';
import { openKanjiSheet } from './kanji-sheet.js?v=113';
import { announceLessonCompleted } from './pet.js?v=113';
import { currentStreakView } from './streak-view.js';
import { fetchLessonReview } from './lesson-review.js';
import { formatHanViet, hanVietOf, loadHanViet } from './kanji-hanviet.js';
import { ensureLessonContent, ensureLessonImages } from './book-content.js?v=113';
import { formatKanjiReading, kanjiReadingLabel, splitKanjiReadings } from './kanji-readings.js';
import { speakButton, spokenWord, stopSpeech } from './speech.js';
import { escapeHtml, flashAttrs, flashHint, flipKey, gradeBtns, innerCtl } from './html.js';
function plainJapanese(value) {
  return String(value ?? '').replace(/\{([^{}|]*)\|([^{}]*)\}/g, '$1').trim();
}
// Grammar `form`/`connection` fields transcribe the book's own conjugation-grouping notation, including a literal
// <s>…</s> strikethrough mark for the part that's dropped (e.g. "V<s>ます</s>がち"). renderFurigana HTML-escapes
// everything, so re-open just that one known-safe tag pair afterward — never re-open anything else.
function renderGrammarNotation(value) {
  return renderFurigana(value)
    .replace(/&lt;s&gt;/g, '<s>')
    .replace(/&lt;\/s&gt;/g, '</s>')
    .replace(/(^|<br>|\s)\}\s*/g, '$1<span class="grammar-join" aria-hidden="true">→</span> ');
}
// v56: pronunciation goes through js/speech.js (the device's ja-JP voice, at the listening
// speed; the buttons hide while the device has no Japanese voice, and say it is synthetic).
function ttsButton(text) {
  if (!String(text || '').trim()) return '';
  return speakButton(text, { className: 'tts-btn' });
}
function wordButton(word, reading = '', label = null) {
  // A supplied label is already trusted markup (the kanji headword passes a bare character span); it must never go
  // through renderFurigana, which escapes every tag and would print the span markup as visible text.
  const inner = label ?? renderFurigana(buildFuriganaMarkup(word, reading));
  return `<button type="button" class="explain-word-btn" data-action="explain-word" data-word="${escapeHtml(word)}" data-reading="${escapeHtml(reading)}" lang="ja">${inner}</button>`;
}
// `mark` may decorate the rendered text (never the attributes around it).
function renderJapaneseLine(text, className = 'jp-sentence', { tts = true, mark = (html) => html } = {}) {
  const ttsMarkup = tts ? ttsButton(text) : '';
  return `<div class="${className}" lang="ja"><button type="button" class="jp-text explain-word-btn" data-action="explain-sentence" data-jp="${escapeHtml(text || '')}" aria-describedby="jp-line-help">${mark(renderFurigana(text || ''))}</button>${ttsMarkup}</div>`;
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
  // A listening item's form is printed once, above its section (js/book-layout.js).
  if (findLesson(lessonId)?.category?.id === 'listening') return '';
  const info = getQuestionClassification(lessonId, questionIndex) || formClassification(question);
  if (!info) return '';
  const t = questionTypeInfo(info.type);
  const label = escapeHtml(t.label || info.type);
  const tip = t.tip ? ` title="${escapeHtml(t.tip)}" aria-label="${escapeHtml(t.tip)}"` : '';
  return `<header class="quiz-q-header"><span class="quiz-q-type-badge" data-question-type="${escapeHtml(info.type)}"${tip}>${label}</span></header>`;
}
function renderQuestions(questions, lessonId, title = '練習') {
  if (!Array.isArray(questions) || !questions.length) return '';
  const groups = groupQuestionsBySection(questions);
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
// Grammar book splits practice into 練習I (two choices, or ○/×) and 練習II (put the parts in order). A 練習II item is one
// `order` question graded on the whole printed order (js/quiz-items.js); a two-option question opens 練習I.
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
  // Vietnamese explanations (data/book/kanji.vietnamese.json) are one string per kanji card in kanji[] order.
  // reviewKanji[] is a recall quiz and deliberately gets no gloss: showing the meaning would answer it. Lessons that
  // consist only of reviewKanji (k1d7, k4d7, k5d7) therefore legitimately have no entries in the vietnamese file.
  const kanjiList = Array.isArray(content.kanji) ? content.kanji : [];
  // Flattened sub-word index for kanji-words glosses, in render order.
  let wordIndex = 0;
  // Each on/kun reading is its own chip item: the source strings separate alternatives with 、・commas and spaces, and
  // printing them raw (or worse, stacked as one furigana over the big character) reads as one long word.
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
        ${wordButton(item?.char || '', kanjiReadingLabel(item), `<span class="kanji-char">${escapeHtml(item?.char || '')}</span>`).replace('data-action="explain-word"', `data-action="kanji-detail" aria-label="Chi tiết chữ ${escapeHtml(item?.char || '')}"`)}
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
      <div class="kanji-grid">${cards || '<p class="text-muted">Không có mục Hán tự trong bài này.</p>'}</div>
      ${review.length ? `<section class="review-kanji"><h3 class="subheading" lang="ja">よめるかな？</h3><div class="review-kanji-list">${review.map((item) => `<span class="review-kanji-item"><span lang="ja">${escapeHtml(item?.char || '')}</span>${readingLine([item?.on, item?.kun])}</span>`).join('')}</div></section>` : ''}
      ${renderQuestions(content.practice, lessonId, '練習')}
    </section>`;
}
function renderVocabulary(lessonId, content) {
  // Vietnamese explanations (data/book/vocabulary.vietnamese.json) are one string per word, flattened across every
  // section's words[] in order — the exact same flattening scripts/generate-vietnamese-explanations.mjs uses — so the
  // index counter runs across sections, not per-section.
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
            <div class="vocab-word">${wordButton(word?.jp || '', word?.reading || '')}${speakButton(String(word?.jp || '').split('\n')[0], { say: spokenWord(word?.jp, word?.reading), className: 'vocab-word__speak' })}</div>
            ${word?.example ? `<div class="vocab-examples">${String(word.example).split('\n').filter(Boolean).map((line) => renderJapaneseLine(line, 'jp-sentence vocab-example')).join('')}</div>` : ''}
            ${word?.en ? `<div class="vocab-meaning" lang="en">${escapeHtml(word.en).replace(/\n/g, '<br>')}</div>` : ''}
            ${vi ? `<div class="vocab-meaning-vi">${escapeHtml(vi)}</div>` : ''}
            ${word?.note ? `<div class="lesson-notes" lang="en">${escapeHtml(word.note)}</div>` : ''}
          </article>`;
        }).join('')}
      </div>
    </section>`).join('');
  return `<section class="content-section vocab-section"><h2 class="section-heading">Từ vựng</h2>${sections}${renderQuestions(content.practice, lessonId, '練習 · Luyện tập')}</section>`;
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
// A printed DM, flyer or form: three or more lines with a price, a discount or a date.
const DOCUMENT_HINT = /(?:円|％|%|OFF|年会費|月会費|有効期限|開催期間|特典|20XX|年.{0,3}月.{0,3}日)/;
const LETTER_HINT = /^(?:拝啓|敬具|前略|草々|記|.{1,20}御中)$/;
// Headings inside such a document become black pills.
const DOC_HEADING_WORDS = /^(開催期間|特典[12]|店名|期間|対象商品|条件|料金|サービス内容|ご注意|有効期限)$/;
// An English line inside a printed box: plain text, not a Japanese sentence to explain.
const isEnglishText = (line) => /[A-Za-z]/.test(line) && !/[\u3040-\u30ff\u3400-\u9fff]/.test(plainJapanese(line));
function renderTextLines(text, isDocument) {
  return passageParts(text).map(({ line, rows }) => {
    if (rows) return renderPassageTable(rows);
    const isPill = isDocument && DOC_HEADING_WORDS.test(plainJapanese(line));
    return renderJapaneseLine(line, isPill ? 'passage-line is-pill' : 'passage-line', { tts: false, mark: markBlanks });
  }).join('');
}
// A gap the questions ask about — （　）, （ ② ） — reads as a box to fill, not as stray brackets.
const markBlanks = (html) => html.replace(/（[\s\u3000]*([①-⑳]?)[\s\u3000]*）/g, (_, mark) => `<span class="passage-blank">（${mark ? ` ${mark} ` : '\u3000\u3000'}）</span>`);
const renderBoxLine = (line) => (isEnglishText(line)
  ? `<p class="passage-en" lang="en">${escapeHtml(plainJapanese(line))}</p>`
  : renderJapaneseLine(line, 'passage-line', { tts: false }));
/** One printed segment of a passage (js/book-layout.js passageSegments). */
function renderPassageSegment(segment, isDocument) {
  // An asterisk footnote, set right under the line that carries its mark.
  if (segment.type === 'note') return `<div class="passage-note">${segment.lines.map(renderBoxLine).join('')}</div>`;
  if (segment.type === 'tip') return `<div class="passage-tip">${segment.lines.map(renderBoxLine).join('')}</div>`;
  if (segment.type === 'choices') {
    return `<ul class="passage-choices" lang="ja">${segment.lines.map((line) => `<li>${renderJapaneseLine(line, 'passage-line', { tts: false })}</li>`).join('')}</ul>`;
  }
  if (segment.type === 'characters') {
    return `<div class="passage-characters">${segment.lines.map((line) => `
      <figure class="passage-speech"><figcaption>Nhân vật trong tranh nói</figcaption>${renderJapaneseLine(line, 'passage-line passage-speech-text', { tts: false })}</figure>`).join('')}</div>`;
  }
  if (segment.type === 'picture') {
    return `<details class="passage-picture-text"><summary>Chữ in trong hình mẫu ở trên (${segment.lines.length} dòng) — mở để đọc hoặc tra từ</summary>${segment.lines.map((line) => renderJapaneseLine(line, 'passage-line', { tts: false })).join('')}</details>`;
  }
  if (segment.type === 'structure') {
    const group = segment.group ? `<p class="passage-structure-group" lang="ja"><span aria-hidden="true">┃</span> ${renderFurigana(segment.group.label.replace(/^（|）$/g, ''))}</p>` : '';
    const rows = segment.rows.map((row) => `
      <li class="passage-structure-row${row.grouped ? ' is-grouped' : ''}"><span class="passage-structure-label" lang="ja">${renderFurigana(row.label)}</span>${renderJapaneseLine(row.text, 'passage-line passage-structure-text', { tts: false })}</li>`).join('');
    return `<ol class="passage-structure${segment.flow ? ' is-flow' : ''}" aria-label="Sơ đồ bố cục bài đọc">${rows}</ol>${group}`;
  }
  return renderTextLines(segment.text, isDocument);
}
function renderPassageBody(text, layout) {
  const parts = passageParts(text);
  // A business letter (拝啓 … 敬具, 記, 御中) is one printed document too, not a stack of lines.
  const isLetter = parts.some(({ line }) => line && LETTER_HINT.test(plainJapanese(line).trim()));
  const isDocument = isLetter || parts.filter(({ line }) => line && DOCUMENT_HINT.test(plainJapanese(line))).length >= 3;
  const body = passageSegments(text, layout).map((segment) => renderPassageSegment(segment, isDocument)).join('');
  return `<div class="passage-body${isDocument ? ' is-document' : ''}">${body}</div>`;
}
// Worked examples (headline → sentence → English), one numbered card each.
function renderPassageExamples(examples) {
  return `<ol class="passage-examples">${examples.map(({ headline, lines, english }, index) => `
    <li class="passage-example">
      <p class="passage-example-label">Ví dụ ${index + 1}</p>
      ${headline.map((line) => renderJapaneseLine(line, 'passage-line passage-example-headline', { tts: false })).join('')}
      ${lines.map((line) => renderJapaneseLine(line, 'passage-line passage-example-sentence', { tts: false })).join('')}
      <p class="passage-example-en" lang="en">${escapeHtml(plainJapanese(english))}</p>
    </li>`).join('')}</ol>`;
}
function renderReading(lessonId, content) {
  // A passage of nothing but footnotes is not worth reading aloud.
  const isNotes = (text) => /^(?:（注|[＊*])/.test(plainJapanese(text));
  // A title that is a whole sentence introduces the examples: a paragraph, not a heading.
  const renderPassage = (passage) => { const { title, text, figure, layout } = passage;
    const lead = title && isLeadSentence(title);
    const { before, after } = aroundFigure(text, figure);
    const examples = before ? null : exampleGroups(after);
    return `
    <article class="passage-block${lead ? ' has-lead' : ''}">
      <div class="passage-title-row">${title && !lead ? `<h4 class="passage-title" lang="ja">${renderFurigana(title)}</h4>` : ''}${lead ? `<p class="passage-lead" lang="ja">${renderFurigana(title)}</p>` : ''}${isNotes(text) ? '' : ttsButton(text)}</div>
      ${renderPagePointer(`${title}\n${text}`)}
      ${before ? renderPassageBody(before, layout) : ''}
      ${renderFigure(figure)}
      ${examples ? renderPassageExamples(examples) : renderPassageBody(after, layout)}
      ${isTimedReadingPassage(passage) ? `<p class="lp-audio-cache"><button type="button" class="study-btn" data-action="timed-reading" data-chars="${timedReadingChars(text)}" aria-pressed="false">Đọc tính giờ (${timedReadingChars(text)} ký tự)</button><span role="status" data-timed-reading-status>Chỉ tính tại chỗ, không ghi lịch ôn.</span></p>` : ''}
    </article>`;
  };
  // A 練習 page the source scans lost still has its place in the lesson, said once.
  const lostPage = missingPracticePage(lessonId);
  const lostPractice = lostPage ? `
    <h3 class="quiz-section-title" lang="ja">練習</h3>
    <p class="readiness-evidence missing-page-note" data-missing-page="${lostPage}">Trang ${lostPage} của sách (phần giới thiệu, từ vựng và hội thoại <span lang="ja">練習</span> giữa A và B) bị thiếu trong file scan nguồn, nên web không có hội thoại này. <span lang="ja">問1</span> và <span lang="ja">問2</span> bên dưới hỏi về hội thoại đó (<span lang="ja">左ページの会話</span>): hãy đọc trang ${lostPage} trong sách giấy rồi chọn đáp án ở đây. Bảng việc làm của phần <span lang="ja">問題</span> thì đầy đủ.</p>` : '';
  const body = readingBlocks(lessonId, content).map(({ label, instruction, passages, questions }, index) => [
    index === 0 ? lostPractice : '',
    label ? `<h3 class="quiz-section-title" lang="ja">${renderFurigana(label)}</h3>` : '',
    instruction ? `<p class="passage-instruction" lang="ja">${renderFurigana(instruction)}</p>${renderPagePointer(instruction)}` : '',
    ...passages.map(renderPassage),
    ...questions.map((question) => renderQuestionItem(question, lessonId)),
  ].join('')).join('');
  const intro = readingIntro(content);
  return `
    <section class="content-section reading-section">
      <h2 class="section-heading">Đọc hiểu</h2>
      ${intro ? renderReadingIntro(intro) : ''}
      ${body}
    </section>`;
}
function renderTranscript(lines, scriptPage) {
  if (!lines.length) {
    return `<p class="text-muted">${scriptPage ? `Lời thoại phần này in ở <span lang="ja">別冊</span> trang ${scriptPage} của sách, web chưa có bản chép.` : 'Lời thoại của phần này chưa có trong dữ liệu.'}</p>`;
  }
  const body = isDialogue(lines)
    ? renderDialogue(lines)
    : lines.map((line) => renderJapaneseLine(line, 'transcript-line', { tts: false })).join('');
  return `<details class="transcript-block"><summary>Xem lời thoại sau khi nghe</summary><div class="script-title-row"><h4 class="subheading">Bản ghi</h4>${ttsButton(lines.join('\n'))}</div>${body}</details>`;
}
/** A chapter-2 worked example (例をやってみよう): its step, printed choices, then script and answer to check. */
function renderWorkedExample(example) {
  if (!example) return '<p class="quiz-instruction">Ví dụ mẫu của sách, không có câu hỏi.</p>';
  const choices = example.choices?.length
    ? `<ul class="listening-example-choices" lang="ja">${example.choices.map((choice) => `<li>${renderFurigana(choice)}</li>`).join('')}</ul>` : '';
  const check = example.script?.length ? `
    <details class="transcript-block listening-example-check"><summary>Xem lời thoại và đáp án của ví dụ</summary>
      ${isDialogue(example.script) ? renderDialogue(example.script) : example.script.map((line) => renderJapaneseLine(line, 'transcript-line', { tts: false })).join('')}
      ${example.answer ? `<p class="listening-example-answer" lang="ja">${renderFurigana(example.answer)}</p>` : ''}
      ${(example.notes || []).map((note) => `<p class="listening-example-note" lang="ja">${renderFurigana(note)}</p>`).join('')}
    </details>` : '';
  return `<p class="quiz-instruction">Ví dụ mẫu của sách (không tính điểm).</p>
    ${example.step ? `<p class="listening-task-ja" lang="ja">${renderFurigana(example.step)}</p>` : ''}${choices}${check}`;
}
function renderListening(lessonId, content) {
  const introTracks = Array.isArray(content.introTracks) ? content.introTracks : [];
  const coverage = content.audioCoverage && typeof content.audioCoverage === 'object'
    ? content.audioCoverage
    : null;
  const coverageMarkup = coverage
    ? `<p class="audio-coverage audio-coverage--${escapeHtml(coverage.status || 'missing')}" role="status">Audio bài tập: ${escapeHtml(coverage.present ?? 0)}/${escapeHtml(coverage.required ?? 0)} track cục bộ${Number(coverage.missing) > 0 ? ` · thiếu ${escapeHtml(coverage.missing)}` : ' · đủ bộ'}.</p>`
    : '';
  const introMarkup = introTracks.length
    ? `<details class="lesson-audio-intros"><summary>Audio giới thiệu chương (${introTracks.length})</summary>${introTracks.map((track) => renderAudioTrack(track)).join('')}</details>`
    : '';
  const blocks = listeningBlocks(lessonId, content);
  const trackKeys = [...new Set([...introTracks, ...blocks.map((block) => block.track)].map((track) => track?.src).filter(Boolean))];
  const allMarkup = trackKeys.length > 1 ? `<div class="lp-audio-cache" data-lesson-audio-all data-tracks="${escapeHtml(JSON.stringify(trackKeys))}">
      <button type="button" class="study-btn" data-lesson-audio-all-btn disabled>Tải cả bài nghe để nghe ngoại tuyến (${trackKeys.length} track)</button>
      <span role="status" data-lesson-audio-all-status>Chỉ tải khi bạn bấm; nên dùng Wi-Fi.</span>
      <details class="lesson-audio-intros" data-lesson-audio-each><summary>Tải hoặc xóa từng track</summary>${trackKeys.map((key) => `<div data-lesson-audio-slot="${escapeHtml(key)}"></div>`).join('')}</details>
    </div>` : '';
  const body = blocks.map((block) => `
    ${block.title ? `<h3 class="quiz-section-title" lang="ja">${escapeHtml(block.title)}</h3>` : ''}
    ${block.instruction ? `<p class="passage-instruction listening-instruction" lang="ja">${renderFurigana(block.instruction)}</p>` : ''}
    ${block.form ? `<p class="listening-task">${escapeHtml(block.form)}</p>` : ''}
    <section class="listening-block">
      ${renderAudioTrack(block.track, block.label)}
      ${block.questions.length ? '' : renderWorkedExample(block.example)}
      ${block.taskJa ? `<p class="listening-task-ja" lang="ja">${renderFurigana(block.taskJa)}</p>` : ''}
      ${block.task ? `<p class="listening-task">${escapeHtml(block.task)}</p>` : ''}
      ${block.questions.map((question) => renderQuestionItem(question, lessonId)).join('')}
      ${block.transcript ? renderTranscript(block.transcript, block.scriptPage) : ''}
    </section>`).join('');
  return `
    <section class="content-section listening-section">
      <h2 class="section-heading">Nghe hiểu</h2>
      ${coverageMarkup}${allMarkup}${introMarkup}
      ${body}
    </section>`;
}
function renderReadingIntro(intro) {
  const { ja, en, rest } = splitBilingualIntro(intro);
  if (!en) return `<p class="section-intro" lang="ja">${renderFurigana(intro)}</p>`;
  return `<p class="section-intro section-intro--bilingual"><span class="section-intro__ja" lang="ja">${renderFurigana(ja)}</span><span class="section-intro__en lesson-title-en" lang="en">${escapeHtml(en)}</span></p>${rest.trim() ? `<p class="section-intro" lang="ja">${renderFurigana(rest)}</p>` : ''}`;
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
/** COPY_GLOSSARY: "Đánh dấu đã học" / "Đã học". aria-pressed carries the state, so the label names it. */
function completionLabel(done) {
  return done ? '<span aria-hidden="true">✓ </span>Đã học' : 'Đánh dấu đã học';
}
/** The lesson after this one in the same skill's book order, or null at the end of the book. */
function nextLessonAfter(lessonId, lessons = getLessons()) {
  for (const category of lessons?.categories || []) {
    const ordered = (category.weeks || []).flatMap((week) => week.lessons || []);
    const index = ordered.findIndex((lesson) => lesson.id === lessonId);
    if (index >= 0) return ordered[index + 1] || null;
  }
  return null;
}
/**
 * "Kết thúc bài": the closing beat of a lesson read outside a study session.
 * Marks it learned (or says it is), then offers the next lesson of the book.
 * In a session the session bar already owns "what next", so this stays out.
 */
function renderLessonFinish(lessonId, done) {
  if (sessionLessonBar(lessonId)) return '';
  const next = nextLessonAfter(lessonId);
  const nextTitle = String(next?.title || '');
  // v54: a kanji lesson ends with its words in the kanji drills (js/kanji-drills.js).
  const drills = findLesson(lessonId)?.category?.id === 'kanji' && getBookContent(lessonId)?.kanji?.length
    ? `<p class="lesson-finish__drills"><span>Luyện chữ của bài:</span>
        <a class="learn-link" href="#/kanji/reading/${encodeURIComponent(lessonId)}">Đọc từ</a>
        <a class="learn-link" href="#/kanji/confusable/${encodeURIComponent(lessonId)}">Chữ dễ nhầm</a>
        <a class="learn-link" href="#/kanji/meaning/${encodeURIComponent(lessonId)}">Nghĩa → từ</a></p>`
    // v55: a grammar lesson ends with its patterns in the grammar drills (js/grammar-drills.js).
    : findLesson(lessonId)?.category?.id === 'grammar' && getBookContent(lessonId)?.patterns?.length
      ? `<p class="lesson-finish__drills"><span>Luyện mẫu của bài:</span>
        <a class="learn-link" href="#/grammar/cloze/${encodeURIComponent(lessonId)}">Chọn mẫu đúng</a>
        <a class="learn-link" href="#/grammar/order/${encodeURIComponent(lessonId)}">Sắp xếp câu ★</a>
        <a class="learn-link" href="#/grammar/connect/${encodeURIComponent(lessonId)}">Cách nối</a></p>`
      // v56: a vocabulary lesson ends with its words in the vocabulary drills (js/vocab-drills.js).
      : findLesson(lessonId)?.category?.id === 'vocabulary' && getBookContent(lessonId)?.sections?.length
        ? `<p class="lesson-finish__drills"><span>Luyện từ của bài:</span>
        <a class="learn-link speak-only" href="#/vocab/listen/${encodeURIComponent(lessonId)}">Nghe → chọn nghĩa</a>
        <a class="learn-link" href="#/vocab/type/${encodeURIComponent(lessonId)}">Nghĩa → gõ từ</a>
        <a class="learn-link" href="#/vocab/cloze/${encodeURIComponent(lessonId)}">Điền từ vào câu</a>
        <a class="learn-link" href="#/vocab/reading/${encodeURIComponent(lessonId)}">Chọn cách đọc</a></p>`
        : '';
  return `
      <section class="lesson-finish${done ? ' is-done' : ''}" data-lesson-finish aria-labelledby="lesson-finish-title">
        <div class="lesson-finish__text">
          <p class="eyebrow"><span lang="ja">おわり</span> · Kết thúc bài</p>
          <h2 class="lesson-finish__title" id="lesson-finish-title" data-finish-title>${done ? 'Đã học bài này' : 'Xong bài này?'}</h2>
          <p class="lesson-finish__note" data-finish-note>${finishNote(done)}</p>
          ${drills}
        </div>
        <div class="lesson-finish__actions">
          <button type="button" class="complete-toggle-btn lesson-finish__complete${done ? ' is-done' : ''}" data-action="finish-complete" aria-pressed="${done}"${done ? ' title="Bấm để bỏ đánh dấu"' : ''}>${completionLabel(done)}</button>
          ${next ? `<button type="button" class="lesson-finish__next" data-action="open-lesson" data-lesson-id="${escapeHtml(next.id)}"><span class="lesson-finish__next-label">Bài tiếp theo <span aria-hidden="true">→</span></span><span class="lesson-finish__next-title" lang="ja">${renderFurigana(nextTitle)}</span></button>`
    : '<button type="button" class="lesson-finish__next" data-action="back"><span class="lesson-finish__next-label">Hết kỹ năng này · về giáo trình</span></button>'}
        </div>
      </section>`;
}
function finishNote(done) {
  return done
    ? 'Bài đã tính vào tiến độ; các câu bạn trả lời được lên lịch ôn.'
    : 'Làm hết phần luyện tập thì bài tự được đánh dấu. Đã nắm rồi thì đánh dấu ngay.';
}
/** Every completion control on the page shows the same state. */
function paintCompletion(scope, done) {
  scope?.querySelectorAll('[data-action="toggle-complete"], [data-action="finish-complete"]').forEach((control) => {
    control.classList.toggle('is-done', done);
    control.setAttribute('aria-pressed', String(done));
    if (done) control.title = 'Bấm để bỏ đánh dấu';
    else control.removeAttribute('title');
    control.innerHTML = completionLabel(done);
  });
  const finish = scope?.querySelector('[data-lesson-finish]');
  if (finish) {
    finish.classList.toggle('is-done', done);
    const title = finish.querySelector('[data-finish-title]');
    const note = finish.querySelector('[data-finish-note]');
    if (title) title.textContent = done ? 'Đã học bài này' : 'Xong bài này?';
    if (note) note.textContent = finishNote(done);
  }
}
function renderToolbar(done, bookmarked) {
  return `
    <div class="lesson-toolbar">
      <button type="button" class="back-btn lesson-back-btn" data-action="back"><span aria-hidden="true">←</span> <span class="lesson-back-btn__label">Quay lại</span></button>
      <div class="lesson-toolbar-actions">
        <button type="button" class="furigana-toggle-btn" data-action="toggle-furigana" aria-pressed="${getFurigana()}">${getFurigana() ? 'あ' : 'ア'}<span class="sr-only">Furigana</span></button>
        <button type="button" class="bookmark-btn${bookmarked ? ' is-saved' : ''}" data-action="bookmark" aria-pressed="${bookmarked}" aria-label="${bookmarked ? 'Bỏ lưu bài học' : 'Lưu bài học'}">${bookmarked ? '★' : '☆'}</button>
        <button type="button" class="complete-toggle-btn${done ? ' is-done' : ''}" data-action="toggle-complete" aria-pressed="${done}"${done ? ' title="Bấm để bỏ đánh dấu"' : ''}>${completionLabel(done)}</button>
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
      ${sessionLessonBar(lessonId, { done: isDone(lesson.id) })}
      <nav class="lesson-local-nav" aria-label="Mục lục bài học">
        <button type="button" data-action="jump-to" data-target="lesson-content">Nội dung</button>
        <button type="button" data-action="jump-to" data-target="lesson-practice" data-lesson-practice-link>Luyện tập</button>
        <button type="button" data-action="jump-to" data-target="lesson-recall" data-lesson-recall-link hidden>Thẻ nhớ</button>
        <button type="button" data-action="jump-to" data-target="lesson-revision" data-lesson-revision-link>Ôn AI</button>
        <button type="button" data-action="ask-tutor">Gia sư</button>
        <span class="lesson-local-progress"><strong data-lesson-progress-text>0/0 câu</strong><progress max="1" value="0" data-lesson-progress aria-label="Tiến độ câu luyện tập"></progress></span>
      </nav>
      <p class="${category?.id === 'reading' ? 'readiness-evidence' : 'sr-only'}" id="jp-line-help">Chạm một từ có Hán tự để xem cách đọc và nghĩa. Chạm chỗ khác trong câu để dịch cả câu.</p>
      <div class="lesson-body" id="lesson-content">${renderBookContent(category?.id, content, lessonId)}</div>
      <section class="lesson-recall" data-lesson-recall id="lesson-recall" hidden></section>
      <section class="quiz-block lesson-revision" id="lesson-revision" data-lesson-revision aria-labelledby="lesson-revision-heading">
        <header class="lesson-revision-head">
          <h3 class="subheading" id="lesson-revision-heading">Ôn lại</h3>
          <button type="button" class="profile-skip-btn" data-action="refresh-revision">Tạo câu ôn AI</button>
        </header>
        <p class="lesson-revision-status" data-revision-status role="status" aria-live="polite">Luyện thêm với câu hỏi AI theo yêu cầu. Đáp án AI chỉ dùng tham khảo.</p>
      </section>
      ${sessionLessonBar(lessonId, { done: isDone(lesson.id) })}
      ${renderLessonFinish(lessonId, isDone(lesson.id))}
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
      ${singleChoiceOptions(options)}
      <div class="quiz-explain" role="status" hidden></div>
    </div>`;
}
function handleQuiz(action, button, lessonId, categoryId) {
  const result = handleQuizAction(action, button);
  if (!result) return;
  const { container } = result;
  // Only an answer graded against the printed key is recorded. Ordering, choose-all and written
  // items keep correctIndex -1: the study session asks them again, single-choice tests skip them.
  const isRecorded = result.isCorrect !== null && container.dataset.answerSource === 'book'
    && container.dataset.revision === undefined;
  if (isRecorded) {
    learningState.recordReview({
      ...reviewEntry(result),
      key: container.dataset.reviewKey || `${lessonId}:quiz`,
      lessonId,
      categoryId,
      source: 'lesson-book',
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
  // Only the book's practice decides completion. The "Ôn lại" set is extra drilling on top, so requiring it would
  // make finishing a lesson harder the moment the AI wrote more questions.
  const questions = bookQuestions(scope);
  const answered = questions.filter((question) => question.classList.contains('is-answered'));
  if (!questions.length || answered.length < questions.length) return;
  const { changed } = await completeLessonOnce({ lessonId, categoryId });
  if (!changed) return;
  // The companion celebrates a completion from the dashboard too; earning it
  // by finishing the practice deserves the same reaction.
  announceLessonCompleted({ id: lessonId, done: true, streak: currentStreakView().value });
  if (!scope.isConnected) return;
  paintCompletion(scope, true);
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
  const remaining = Math.max(0, questions.length - answered);
  if (output) output.textContent = questions.length ? `${answered}/${questions.length} câu · còn ${remaining} câu` : '0/0 câu';
  if (progress) {
    progress.max = Math.max(1, questions.length);
    progress.value = answered;
    progress.setAttribute('aria-label', `Đã làm ${answered} trên ${questions.length} câu luyện tập`);
  }
  // Reading and listening questions sit among the passages, so the first one stands for the practice.
  const block = scope.querySelector('#lesson-content .quiz-block, #lesson-content .quiz-question');
  const link = scope.querySelector('[data-lesson-practice-link]');
  if (block) block.id = 'lesson-practice';
  if (link) {
    link.hidden = !block;
    link.disabled = !block;
  }
  updateLessonNavCurrent(scope);
}
/**
 * Scroll to a section of the lesson.
 *
 * These used to be `<a href="#lesson-practice">`, which in a hash-routed app
 * is not an in-page anchor at all: it rewrites location.hash, the router fails
 * to parse it as a route and falls back to the dashboard. Clicking "Luyện tập"
 * therefore threw the learner out of the lesson entirely.
 */
function updateLessonNavCurrent(scope) {
  const buttons = [...(scope?.querySelectorAll('.lesson-local-nav [data-target]') || [])];
  if (!buttons.length || typeof window === 'undefined') return;
  let current = buttons[0];
  for (const button of buttons) {
    const target = scope.querySelector(`#${CSS.escape(button.dataset.target || '')}`);
    if (target && !target.hidden && target.getBoundingClientRect().top <= 120) current = button;
  }
  for (const button of buttons) {
    if (button === current) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
}
function jumpToSection(scope, targetId) {
  const target = scope?.querySelector(`#${CSS.escape(String(targetId || ''))}`);
  if (!target) return;
  // Instant, like the anchors these buttons replaced. A smooth scroll is driven by animation frames, so it silently
  // does nothing whenever the tab is not painting — and a 3000px animated jump is disorienting anyway.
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
  let kanjiSheet = null;
  let wordPanel = null; // js/word-lookup.js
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
    bindTableScroll(root);
    hydrateLessonAudio(root);
    if (found.category.id === 'reading') void import('./sentence-mining.js').then((m) => m.enhanceMining(root, { lessonId: id })).catch(() => {});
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
        <article class="session-card flashcard"${flashAttrs(recallRevealed, 'data-action="recall-flip"')}>
          <p class="recall-prompt" lang="ja">${escapeHtml(item.prompt)}</p>
          ${recallRevealed ? `<div class="recall-answer">${item.kind === 'grammar' ? renderGrammarNotation(item.correctAnswer) : renderFurigana(item.correctAnswer)}</div>` : ''}
          ${flashHint(recallRevealed)}
        </article>
        ${recallRevealed ? gradeBtns('data-action="recall-wrong"', 'data-action="recall-correct"', 'data-action="recall-easy"') : ''}`
        : '<p role="status">Đã hoàn thành các thẻ đến hạn trong bài.</p>'}`;
  }
  function flipRecall() {
    if (!recallQueue[recallIndex]) return;
    recallRevealed = !recallRevealed; paintRecall();
    root.querySelector(recallRevealed ? '[data-action="recall-wrong"]' : '[data-action="recall-flip"]')?.focus();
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
    const { questions, error, notice } = await fetchLessonReview({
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
    // A refresh inside the shared set's cooldown returns the same set: say so.
    if (notice) status.textContent = notice;
    else status.remove();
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
        <div class="word-popup-body" role="status" aria-live="polite">${cached ? renderFurigana(cached) : 'Đang hỏi gia sư AI…'}</div>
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
      // Into its own popup: by now the learner may be on another word.
      dialog.querySelector('.word-popup-body').innerHTML = renderFurigana(result);
    } catch (error) {
      dialog.querySelector('.word-popup-body').textContent = `Không thể tải giải thích: ${error?.message || 'lỗi không xác định'}`;
    }
  };
  const openExplanation = (button) => {
    const word = button.dataset.word || '';
    const reading = button.dataset.reading || '';
    if (!word) return;
    const found = findLesson(id);
    const lessonTitle = plainJapanese(getBookContent(id)?.title || found?.lesson?.title || '');
    const context = (plainJapanese(button.dataset.context) || button.closest('.kanji-item, .vocab-item, .example-box, .quiz-question, .transcript-line')
      ?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 320);
    return showExplanationPopup({
      trigger: button,
      titleHtml: `${escapeHtml(word)}${reading ? `（${escapeHtml(reading)}）` : ''}`,
      cacheKey: `${id}|word|${word}|${reading}|${context}`,
      // v58: the server writes the prompt (mode explain.word) and shares the answer for a
      // day with anyone who taps the same word; `system`/`user` only reach an older server.
      buildPrompt: () => ({
        mode: 'explain.word',
        context: { lessonId: id, lessonTitle, word, reading, snippet: context },
        system: LEGACY_EXPLAIN_SYSTEM,
        user: `Người học vừa bấm vào 「${word}」${reading ? `(${reading})` : ''} trong bài "${lessonTitle}"${context ? `, ngữ cảnh: "${context}"` : ''}. Hãy giải thích ngắn gọn bằng tiếng Việt nghĩa phù hợp ngữ cảnh và cách dùng. Kèm 1 ví dụ ngắn có furigana {漢字|かな}.`,
      }),
    });
  };
  const openSentenceExplanation = (button) => {
    const jp = plainJapanese(button.dataset.jp || '');
    if (!jp) return;
    const found = findLesson(id);
    const lessonTitle = plainJapanese(getBookContent(id)?.title || found?.lesson?.title || '');
    void showExplanationPopup({
      trigger: button,
      titleHtml: 'Dịch sang tiếng Việt',
      cacheKey: `${id}|sentence|${jp}`,
      buildPrompt: () => ({
        mode: 'explain.sentence',
        context: { lessonId: id, lessonTitle, sentence: jp.slice(0, 300) },
        system: LEGACY_EXPLAIN_SYSTEM,
        user: `Người học vừa bấm vào câu tiếng Nhật sau trong bài "${lessonTitle}": "${jp}". Hãy dịch câu này sang tiếng Việt, và nếu có điểm ngữ pháp hoặc từ vựng đáng chú ý thì giải thích thật ngắn gọn.`,
      }),
    });
    void addWordsTo(popup, button.dataset.jp);
  };
  // What the book says about the words of the sentence: at once, offline too, and by keyboard,
  // which cannot reach a single word of a line.
  const addWordsTo = async (dialog, markup) => {
    try {
      const { entriesIn, entryMeaning } = await import('./word-lookup.js');
      const entries = await entriesIn(markup);
      if (!entries.length) return;
      dialog.querySelector('.word-popup').insertAdjacentHTML('beforeend', `
        <h3 class="word-popup-words">Từ trong câu có trong sách</h3>
        <ul class="nb-clinic-list">${entries.map((entry) => `<li><span lang="ja">${escapeHtml(entry.jp)}（${escapeHtml(entry.reading)}）</span> ${escapeHtml(entryMeaning(entry))}</li>`).join('')}</ul>`);
    } catch { /* the book's data did not load: the translation stands by itself */ }
  };
  const onClick = async (event) => {
    const image = event.target.closest('.lesson-image-figure img');
    if (image) {
      if (document.fullscreenElement === image) document.exitFullscreen?.();
      else image.requestFullscreen?.();
      return;
    }
    // The tap that leaves an open word panel only closes it: it asks for no translation.
    const left = !event.target.closest('[data-lp-pop]') && wordPanel?.close();
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'back') navigate(getLessonReturnRoute());
    else if (action === 'jump-to') jumpToSection(button.closest('.lesson-page'), button.dataset.target);
    else if (action === 'timed-reading') {
      const status = button.parentElement?.querySelector('[data-timed-reading-status]');
      const started = Number(button.dataset.startedAt) || 0;
      if (!started) {
        button.dataset.startedAt = String(Date.now());
        button.setAttribute('aria-pressed', 'true');
        button.textContent = 'Đang đọc… bấm khi đọc xong';
        if (status) status.textContent = 'Đang tính giờ tại chỗ.';
      } else {
        const seconds = Math.max(1, Math.round((Date.now() - started) / 1000));
        const chars = Number(button.dataset.chars) || 0;
        delete button.dataset.startedAt;
        button.setAttribute('aria-pressed', 'false');
        button.textContent = `Đọc tính giờ (${chars} ký tự)`;
        const speed = timedReadingSpeed(chars, seconds);
        if (status) status.textContent = speed === null
          ? `Mới ${seconds} giây, có vẻ bấm nhầm nên chưa tính tốc độ. Bấm nút để đọc lại.`
          : `Đọc xong trong ${seconds} giây · khoảng ${speed} ký tự/phút. Không ghi lịch ôn.`;
      }
    }
    else if (action === 'session-next') advanceSessionFromLesson(id);
    else if (action === 'session-later') advanceSessionFromLesson(id, { learned: false });
    else if (action === 'session-finish') {
      // Mark the new lesson learned (never un-mark it), then go on with the session.
      if (!isDone(id)) {
        const found = findLesson(id);
        const result = await toggleLessonCompletion({ lessonId: id, categoryId: found?.category?.id || '' });
        if (result.requiresAuth) return;
        if (isDone(id)) announceLessonCompleted({ id, done: true, streak: currentStreakView().value });
      }
      advanceSessionFromLesson(id, { learned: isDone(id) });
    }
    else if (action === 'practice-sheet') {
      const chars = (getBookContent(id)?.kanji || []).map((item) => item?.char || '');
      kanjiSheet = openKanjiSheet({ characters: chars, title: findLesson(id)?.lesson?.title || '', lessonId: id, trigger: button });
    }
    else if (action === 'refresh-revision') {
      const content = getBookContent(id);
      if (content) void hydrateRevision(root, findLesson(id), id, content, { refresh: button.dataset.generated === 'true' });
    }
    else if (action === 'recall-flip') {
      if (!innerCtl(event.target)) flipRecall();
    }
    else if ((action === 'recall-correct' || action === 'recall-wrong' || action === 'recall-easy') && recallRevealed && recallQueue[recallIndex]) {
      const item = recallQueue[recallIndex++];
      const easy = action === 'recall-easy';
      const correct = easy || action === 'recall-correct';
      learningState.recordReview({ ...item, correct, grade: easy ? 'easy' : undefined, source: 'flashcard', selectedAnswer: easy ? 'Dễ' : correct ? 'Đã nhớ' : 'Chưa nhớ' });
      recallRevealed = false;
      paintRecall();
      root.querySelector('[data-action="recall-flip"]')?.focus();
    }
    else if (action === 'toggle-furigana') {
      setFurigana(!getFurigana());
      bindTableScroll(root);
      button.setAttribute('aria-pressed', String(getFurigana()));
      button.innerHTML = `${getFurigana() ? 'あ' : 'ア'}<span class="sr-only">Furigana</span>`;
    }
    else if (action === 'toggle-complete' || action === 'finish-complete') {
      const found = findLesson(id);
      const result = await toggleLessonCompletion({ lessonId: id, categoryId: found?.category?.id || '', done: button.getAttribute('aria-pressed') !== 'true' });
      if (result.requiresAuth) return;
      const done = isDone(id);
      paintMarks();
      if (done) announceLessonCompleted({ id, done, streak: currentStreakView().value });
      // From the closing card, the next lesson is the natural next stop.
      if (done && action === 'finish-complete') button.closest('[data-lesson-finish]')?.querySelector('.lesson-finish__next')?.focus({ preventScroll: true });
    }
    else if (action === 'open-lesson' && button.dataset.lessonId) navigate(`#/lesson/${encodeURIComponent(button.dataset.lessonId)}`);
    else if (action === 'bookmark') {
      learningState.toggleBookmark(id);
      paintMarks();
    }
    else if (action === 'view-book') void openBookViewer(button);
    else if (QUIZ_ACTIONS.has(action)) handleQuiz(action, button, id, findLesson(id)?.category?.id || '');
    else if (action === 'explain-word') openExplanation(button);
    else if (action === 'kanji-detail') {
      void import('./kanji-detail.js').then(ifStillHere((module) => module.openKanjiDetail({
        char: button.dataset.word || '', trigger: button, onExplain: () => openExplanation(button),
      })));
    }
    else if (action === 'explain-sentence') {
      const word = event.target.closest('ruby');
      if (!word && !left) openSentenceExplanation(button);
      else if (word && !(left && wordPanel.ruby === word)) {
        void import('./word-lookup.js').then(ifStillHere(({ openWordPanel }) => {
          if (word.isConnected) wordPanel = openWordPanel(word, { lessonId: id, categoryId: findLesson(id)?.category?.id });
        }));
      }
    }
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
        // v58: the server resolves `<lessonId>:q<n>` against its own copy of the book.
        key: question.dataset.reviewKey || '',
        explanation: question.dataset.explanation || '',
        prompt: question.dataset.reviewPrompt || review?.prompt || '',
        options,
        selectedAnswer: options[selected] || review?.selectedAnswer || '',
        correctAnswer: options[correct] || review?.correctAnswer
          || indexes('answerOrder').join(' → ') || indexes('answerSet').join(' / ') || question.dataset.answerText || '',
        source: { book: 'book-key', 'ai-solved': 'ai-reference' }[question.dataset.answerSource] || 'unverified',
      };
    }
    setTutorContext({ ...context, askFirst: true });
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
    // The lesson may have repainted while the viewer was open (its body arrived late).
    const returnTo = bookViewerTrigger?.isConnected ? bookViewerTrigger : root.querySelector('[data-action="view-book"]');
    returnTo?.focus?.();
    bookViewerTrigger = null;
  };
  // An in-page status line rather than a blocking dialog: it does not block the page, a
  // screen reader announces it, and it sits right under the button that was pressed.
  const showBookViewerNotice = (trigger, text) => {
    const anchor = trigger?.closest?.('.lesson-header-title-row') || trigger;
    if (!anchor?.parentNode) return;
    let notice = root.querySelector('[data-book-viewer-notice]');
    if (!notice) {
      notice = document.createElement('p');
      notice.className = 'book-viewer-notice';
      notice.setAttribute('role', 'status');
      notice.dataset.bookViewerNotice = '';
      anchor.insertAdjacentElement('afterend', notice);
    }
    notice.textContent = text;
  };
  const clearBookViewerNotice = () => root.querySelector('[data-book-viewer-notice]')?.remove();
  let bookViewerLoading = false;
  const openBookViewer = async (trigger) => {
    let pages = buildBookViewerModel(getLessonImages(id));
    if (!pages.length) {
      // The 📖 button is live before this lesson's category (and its
      // images.json) has arrived; wait for it instead of reporting no scans.
      if (bookViewerLoading) return;
      bookViewerLoading = true;
      const routeEpoch = getCurrentRoute().epoch;
      trigger?.setAttribute('aria-busy', 'true');
      showBookViewerNotice(trigger, 'Đang tải ảnh trang sách…');
      let result;
      try {
        result = await ensureLessonImages(id);
      } finally {
        bookViewerLoading = false;
        trigger?.removeAttribute('aria-busy');
      }
      if (!isRouteActive('lesson', id, routeEpoch)) return;
      // The lesson body may have been repainted meanwhile; focus returns to the live button.
      if (!trigger?.isConnected) trigger = root.querySelector('[data-action="view-book"]') || trigger;
      pages = buildBookViewerModel(result.images);
      if (!pages.length) {
        showBookViewerNotice(trigger, result.status === 'failed'
          ? 'Không tải được ảnh trang sách. Kiểm tra kết nối rồi bấm lại.'
          : 'Bài này chưa có ảnh trang sách.');
        return;
      }
    }
    clearBookViewerNotice();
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
  /** The learned mark and the bookmark as the record has them now, wherever the change came from. */
  function paintMarks() {
    const page = root.querySelector('.lesson-page');
    const done = isDone(id);
    if (page?.querySelector('[data-action="toggle-complete"]')?.getAttribute('aria-pressed') !== String(done)) {
      paintCompletion(page, done);
      // The session bar's way out follows the mark ("Đã học xong" only while it is unmarked).
      page?.querySelectorAll('[data-session-bar]').forEach((bar) => { bar.outerHTML = sessionLessonBar(id, { done }); });
    }
    const saved = learningState.isBookmarked(id);
    const star = page?.querySelector('[data-action="bookmark"]');
    if (!star) return;
    star.classList.toggle('is-saved', saved);
    star.setAttribute('aria-pressed', String(saved));
    star.setAttribute('aria-label', saved ? 'Bỏ lưu bài học' : 'Lưu bài học');
    star.textContent = saved ? '★' : '☆';
  }
  const onScroll = () => updateLessonNavCurrent(root.querySelector('.lesson-page'));
  const onKeyDown = (event) => {
    if (!flipKey(event, '[data-action="recall-flip"]')) return handleQuizKeydown(event);
    event.preventDefault(); flipRecall();
  };
  root.addEventListener('click', onClick);
  root.addEventListener('keydown', onKeyDown);
  window.addEventListener('scroll', onScroll, { passive: true });
  for (const type of [PROGRESS_PULLED_EVENT, STUDY_STATE_APPLIED_EVENT]) window.addEventListener(type, paintMarks);
  // The book payload is fetched per category on demand (see js/book-content.js), so the first paint may not have this
  // lesson's body yet. lessons.json carries the title, which is enough to render the frame, and the full body swaps
  // in when the category lands — so the page is interactive immediately instead of waiting on a 2.3 MB download.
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
      window.removeEventListener('scroll', onScroll);
      for (const type of [PROGRESS_PULLED_EVENT, STUDY_STATE_APPLIED_EVENT]) window.removeEventListener(type, paintMarks);
      root.removeEventListener('click', onClick);
      root.removeEventListener('keydown', onKeyDown);
      closePopup();
      closeTutorModal();
      closeBookViewer();
      writingPad?.close?.();
      kanjiSheet?.close();
      stopSpeech();
      studyTimer.flush();
    },
  };
}
