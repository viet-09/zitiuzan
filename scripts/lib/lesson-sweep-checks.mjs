// scripts/lib/lesson-sweep-checks.mjs — what the lesson sweep looks for.
//
// Shared by scripts/lesson-sweep.mjs (every lesson, full report) and
// tests/e2e/lesson-sweep.spec.mjs (a fast sample per run). Two halves:
//
// - inspectLessonPage(): runs inside the page (page.evaluate), so it must be
//   self-contained — no imports, no closures over module scope. It reads the
//   rendered lesson and returns plain issue records.
// - textIssues() / dataIssues(): pure Node helpers over strings and the
//   canonical lesson data, unit-tested in tests/lesson-sweep-checks.test.mjs.
//
// An issue is { type, detail, sample? }. Types are stable names the report
// counts by, so a before/after comparison lines up.

/** Issue types, in report order, with a one-line meaning. */
export const ISSUE_TYPES = Object.freeze({
  'console-error': 'console.error or uncaught page error while the lesson was open',
  'request-failed': 'a same-origin request failed or answered 4xx/5xx',
  'page-overflow': 'the page itself scrolls sideways',
  'element-overflow': 'an element sticks out past the viewport (outside a table scroll region)',
  'clipped-content': 'content cut off by an overflow:hidden box',
  'image-failed': 'an image or figure scan did not load',
  'image-no-alt': 'an image or figure without a text alternative',
  'empty-heading': 'a heading with no text',
  'empty-section': 'a heading or section with nothing under it',
  'few-options': 'a choice question with fewer than 2 options',
  'no-answer-key': 'a question with no usable answer key',
  'rt-empty': 'furigana with an empty reading',
  'rt-same-as-base': 'furigana that only repeats the kana under it',
  'duplicate-paragraph': 'the same paragraph twice in a row',
  'leftover-markup': 'markup or escapes shown as text',
  'unbalanced-brackets': 'an opening 「（ without its closing pair, or the reverse',
  'placeholder-text': 'TODO / undefined / null / NaN / [object Object] shown as text',
  'gloss-language': 'an English gloss that holds Japanese or Chinese text (data)',
  'reading-garbled': 'a reading field holding kanji or a whole sentence (data)',
  'audio-missing': 'a listening block whose track is not in the audio manifest',
  'practice-broken': 'the Luyện tập link or answering a question did not work',
  'viewer-broken': 'the 📖 book viewer did not open its page scans',
  'contrast': 'text below WCAG AA contrast (axe color-contrast)',
});

// Literal markup that should never reach the reader. Each entry: [name, pattern].
const MARKUP_PATTERNS = [
  // The book labels a figure or table "[図] 題" / "[表] 題"; a bare [表] glued to text is an extraction leftover.
  ['[表]', /\[表\](?![ 　])|(?<!^|\n)\[表\]/u],
  // Markdown bold. A run of asterisks on its own (a printed separator line, a ** footnote mark) is the book's.
  ['**', /\*\*[^*\s][^*\n]*?\p{L}[^*\n]*?\*\*/u],
  ['<br>', /<\s*br\s*\/?>/iu],
  ['html tag', /<\/?(?:ruby|rt|rp|span|div|p|b|i|u|s|em|strong|small|sup|sub|table|tr|td|th)\b[^>]*>/iu],
  ['\\n', /\\[nrt]/u],
  ['html entity', /&(?:[a-z]{2,8}|#\d{2,6}|#x[\da-f]{2,6});/iu],
  ['{base|reading}', /\{[^{}|]*\|[^{}]*\}/u],
  ['stray brace', /[{}]/u],
  ['stray |', /\|/u],
];

// Case matters: "nan giải" is Vietnamese and "naN" is the book's na-adjective + N notation.
const PLACEHOLDER = /\b(?:TODO|FIXME|TBD|undefined|null|NaN)\b|\[object Object\]|\bxxx+\b/u;

/** Literal markup and placeholders in one visible text. */
export function textIssues(text) {
  const value = String(text ?? '');
  const issues = [];
  for (const [name, pattern] of MARKUP_PATTERNS) {
    const match = pattern.exec(value);
    if (match) issues.push({ type: 'leftover-markup', detail: name, sample: around(value, match.index) });
  }
  const placeholder = PLACEHOLDER.exec(value);
  if (placeholder) issues.push({ type: 'placeholder-text', detail: placeholder[0], sample: around(value, placeholder.index) });
  return issues;
}

const PAIRS = [['「', '」'], ['（', '）'], ['『', '』'], ['【', '】']];

/**
 * Bracket pairs that do not balance in one block of text. A list marker like
 * "1）" or "a)" opens nothing, so a closing paren right after a lone number or
 * letter at the start of a line is not counted.
 */
export function bracketIssues(text) {
  // A label like 例題） or 1） closes nothing it opened.
  const value = String(text ?? '').replace(/例題?）/gu, '').replace(/(^|\n|\s)\s*(?:[0-9０-９]{1,2}|[a-zA-Zａ-ｚ])）/gu, '$1');
  const issues = [];
  for (const [open, close] of PAIRS) {
    const opens = value.split(open).length - 1;
    const closes = value.split(close).length - 1;
    if (opens !== closes) issues.push({ type: 'unbalanced-brackets', detail: `${open}${opens} ${close}${closes}`, sample: value.slice(0, 120) });
  }
  return issues;
}

function around(text, index, radius = 30) {
  return text.slice(Math.max(0, index - radius), index + radius).replace(/\s+/g, ' ');
}

const KANA_ONLY = /^[\u3040-\u30ff\u30fc・ー]+$/u;

/** {base|reading} pairs in one data string whose reading is empty or only repeats kana. */
export function furiganaDataIssues(text) {
  const issues = [];
  for (const match of String(text ?? '').matchAll(/\{([^{}|]*)\|([^{}]*)\}/gu)) {
    const [, base, reading] = match;
    if (!reading.trim()) issues.push({ type: 'rt-empty', detail: base, sample: match[0] });
    else if (KANA_ONLY.test(base) && base === reading) issues.push({ type: 'rt-same-as-base', detail: base, sample: match[0] });
  }
  return issues;
}

/** Every string in a value with its JSON path. */
export function* walkStrings(value, path = '') {
  if (typeof value === 'string') { yield [path, value]; return; }
  if (Array.isArray(value)) { for (let i = 0; i < value.length; i += 1) yield* walkStrings(value[i], `${path}[${i}]`); return; }
  if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) yield* walkStrings(child, path ? `${path}.${key}` : key);
}

// Fields that hold storage keys, ids or file paths, not text a learner reads.
const NON_TEXT_FIELD = /(?:^|\.)(?:src|audio|file|type|answerSource|id|kind|status)$/u;

/**
 * Issues found in one lesson's canonical data: furigana pairs and literal
 * markup in any text field, and questions that cannot be graded.
 */
export function dataIssues(lesson) {
  const issues = [];
  for (const [path, text] of walkStrings(lesson)) {
    if (NON_TEXT_FIELD.test(path)) continue;
    for (const issue of furiganaDataIssues(text)) issues.push({ ...issue, detail: `${path}: ${issue.detail}` });
    // Furigana braces are the data's own markup; only what is left after them counts.
    // A grammar box's "} ending" line is the book's bracket, drawn as an arrow (js/lesson.js).
    const shown = text.replace(/\{([^{}|]*)\|([^{}]*)\}/gu, '$1').replace(/(^|\n|\s)\}\s/gu, '$1');
    for (const issue of textIssues(shown)) {
      // A printed table's cells are stored as "a | b | c" rows.
      if (issue.detail === 'stray |') continue;
      // 《…》 underline marks and <s> strike marks are rendered, not leftovers.
      if (issue.detail === 'html tag' && !/<(?!\/?[su]>)[^>]+>/u.test(shown)) continue;
      issues.push({ ...issue, detail: `${path}: ${issue.detail}` });
    }
  }
  for (const [path, text] of walkStrings(lesson)) {
    // A word's English gloss: the book prints Chinese and Korean beside it, which the extraction sometimes kept.
    // 〈地名〉, (人名), (＝来たとき) and ☞ cross references are printed in Japanese on purpose.
    const english = text.replace(/[〈(（][^〉)）]*[〉)）]|☞\s*\S+(?:\s*\d+)?/gu, '');
    if (/words\[\d+\]\.en$/u.test(path) && /[\u3040-\u30ff\u3400-\u9fff]/u.test(english)) {
      issues.push({ type: 'gloss-language', detail: path, sample: text.slice(0, 80) });
    }
    // A reading in kana: kanji left in it, or a quotation the headword does not have, is something else.
    if (/words\[\d+\]\.reading$/u.test(path)) {
      const jp = String(path.replace(/\.reading$/u, '.jp').split(/\.|\[|\]/u).filter(Boolean)
        .reduce((node, key) => node?.[key], lesson) ?? '');
      if (/[\u3400-\u9fff々]/u.test(text) || (/[「」]/u.test(text) && !/[「」]/u.test(jp))) {
        issues.push({ type: 'reading-garbled', detail: path, sample: text.slice(0, 80) });
      }
    }
  }
  const questions = [
    ...(Array.isArray(lesson?.practice) ? lesson.practice : []),
    ...(Array.isArray(lesson?.questions) ? lesson.questions : []),
  ];
  questions.forEach((question, index) => {
    const kind = ['multi', 'order', 'written'].includes(question?.type) ? question.type : 'choice';
    const options = Array.isArray(question?.options) ? question.options : [];
    if (kind === 'choice' && options.length < 2) issues.push({ type: 'few-options', detail: `q${index}: ${options.length} option(s)`, sample: String(question?.prompt || '').slice(0, 80) });
    const hasKey = kind === 'multi' ? Array.isArray(question.answerIndices) && question.answerIndices.length > 0
      : kind === 'order' ? Array.isArray(question.answerOrder) && question.answerOrder.length === options.length
        : kind === 'written' ? Boolean(String(question.answerText || '').trim())
          : Number.isInteger(question?.answerIndex) && question.answerIndex >= 0 && question.answerIndex < options.length;
    if (!hasKey) issues.push({ type: 'no-answer-key', detail: `q${index} (${kind})`, sample: String(question?.prompt || '').slice(0, 80) });
  });
  return issues;
}

/**
 * Runs in the page. Reads the rendered lesson and returns
 * { issues, audioKeys, figureHrefs, questionCount }. `options.width` is the
 * viewport width the page was opened at.
 */
export function inspectLessonPage(options) {
  /* eslint-disable no-undef */
  const width = options.width;
  const root = document.querySelector('.lesson-page');
  const content = document.querySelector('#lesson-content');
  const issues = [];
  const add = (type, detail, sample = '') => issues.push({ type, detail, sample: String(sample).slice(0, 160) });
  const describe = (node) => {
    const cls = typeof node.className === 'string' && node.className ? `.${node.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '';
    return `${node.tagName.toLowerCase()}${cls}`;
  };
  const visible = (node) => {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  };
  if (!root || !content) {
    add('empty-section', 'lesson page did not render');
    return { issues, audioKeys: [], figureHrefs: [], questionCount: 0 };
  }

  // Sideways overflow. Table regions and the book viewer scroll on purpose.
  const doc = document.documentElement;
  if (doc.scrollWidth - doc.clientWidth > 1) add('page-overflow', `${doc.scrollWidth}px > ${doc.clientWidth}px`);
  const allowed = '.passage-table-wrap, .book-viewer, [data-allow-overflow], .sr-only, .preview-bar';
  // Anything inside a box that scrolls sideways (the section nav strip, a
  // table region) or inside an SVG viewBox crop is meant to reach past the edge.
  const scrollsSideways = (node) => {
    for (let parent = node.parentElement; parent && parent !== root.parentElement; parent = parent.parentElement) {
      if (parent.tagName.toLowerCase() === 'svg') return true;
      const overflow = getComputedStyle(parent).overflowX;
      if (overflow === 'auto' || overflow === 'scroll') return true;
    }
    return false;
  };
  const offenders = [];
  for (const node of root.querySelectorAll('*')) {
    if (node.closest(allowed) || !visible(node) || scrollsSideways(node)) continue;
    // Skip what an open <details> hides.
    if (node.closest('details:not([open]) > :not(summary)')) continue;
    const rect = node.getBoundingClientRect();
    if (rect.right > width + 1 || rect.left < -1) offenders.push(node);
  }
  // Report the outermost offender of each subtree only.
  for (const node of offenders) {
    if (offenders.some((other) => other !== node && other.contains(node))) continue;
    const rect = node.getBoundingClientRect();
    add('element-overflow', `${describe(node)} ${Math.round(rect.left)}–${Math.round(rect.right)}px`, node.textContent.trim());
  }
  for (const node of content.querySelectorAll('*')) {
    if (node.closest(allowed) || !visible(node)) continue;
    const style = getComputedStyle(node);
    if (!['hidden', 'clip'].includes(style.overflowX)) continue;
    if (node.scrollWidth - node.clientWidth > 2 && node.textContent.trim()) {
      add('clipped-content', `${describe(node)} ${node.scrollWidth}px in ${node.clientWidth}px`, node.textContent.trim());
    }
  }

  // Images: loaded, and described.
  for (const image of root.querySelectorAll('img')) {
    if (!image.hasAttribute('alt')) add('image-no-alt', describe(image), image.getAttribute('src'));
    if (image.complete && image.naturalWidth === 0 && image.loading !== 'lazy') add('image-failed', describe(image), image.getAttribute('src'));
  }
  const figureHrefs = [];
  for (const figure of content.querySelectorAll('.quiz-figure')) {
    if (!String(figure.getAttribute('aria-label') || '').trim()) add('image-no-alt', 'quiz-figure without aria-label');
    for (const image of figure.querySelectorAll('image')) figureHrefs.push(image.getAttribute('href'));
  }

  // Headings and sections with nothing in them.
  const headingSelector = 'h1, h2, h3, h4, h5, h6';
  for (const heading of root.querySelectorAll(headingSelector)) {
    if (!visible(heading) || heading.closest('[hidden]')) continue;
    if (!heading.textContent.trim()) add('empty-heading', describe(heading));
  }
  const levelOf = (node) => Number(node.tagName.slice(1));
  for (const heading of content.querySelectorAll(headingSelector)) {
    if (!visible(heading)) continue;
    // Walk what follows the heading in document order until a heading of the same or a higher level.
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    walker.currentNode = heading;
    let next = walker.nextNode();
    // Skip the heading's own children.
    while (next && heading.contains(next)) next = walker.nextNode();
    let hasContent = false;
    while (next) {
      if (next.nodeType === 1 && /^H[1-6]$/.test(next.tagName) && levelOf(next) <= levelOf(heading)) break;
      if (next.nodeType === 3 && next.textContent.trim() && !next.parentElement.closest(headingSelector)) { hasContent = true; break; }
      if (next.nodeType === 1 && next.matches('img, svg, audio, table, .quiz-question, button')) { hasContent = true; break; }
      next = walker.nextNode();
    }
    // A heading at the very end of its section, or followed straight by its peer.
    if (!hasContent) add('empty-section', `${describe(heading)} with nothing under it`, heading.textContent.trim());
  }
  for (const block of content.querySelectorAll('.passage-block, .passage-body, .quiz-q-text, .example-box, .vocab-item, .kanji-item, .grammar-point, .listening-block, .quiz-section, .content-section')) {
    if (!visible(block)) continue;
    if (!block.textContent.trim() && !block.querySelector('img, svg, audio')) add('empty-section', `${describe(block)} is empty`);
  }

  // Questions: options and answer keys.
  const questions = [...content.querySelectorAll('.quiz-question')];
  questions.forEach((question) => {
    const kind = question.dataset.kind || 'choice';
    const key = question.dataset.reviewKey || '?';
    const count = question.querySelectorAll('.quiz-options .quiz-option').length;
    if (kind === 'choice' && count < 2) add('few-options', `${key}: ${count} option(s)`, question.querySelector('.quiz-q-text')?.textContent?.trim());
    const hasKey = kind === 'multi' ? Boolean(question.dataset.answerSet)
      : kind === 'order' ? Boolean(question.dataset.answerOrder)
        : kind === 'written' ? Boolean(String(question.dataset.answerText || '').trim())
          : Number(question.dataset.correctIdx) >= 0;
    if (!hasKey) add('no-answer-key', `${key} (${kind}, ${question.dataset.answerSource || 'no source'})`, question.querySelector('.quiz-q-text')?.textContent?.trim());
  });

  // Furigana.
  for (const ruby of content.querySelectorAll('ruby')) {
    const rt = ruby.querySelector('rt');
    if (!rt) continue;
    const base = [...ruby.childNodes].filter((node) => !(node.nodeType === 1 && /^R[TP]$/.test(node.tagName))).map((node) => node.textContent).join('').trim();
    const reading = rt.textContent.trim();
    if (!reading) add('rt-empty', base, ruby.parentElement?.textContent?.trim());
    else if (/^[\u3040-\u30ff\u30fc・]+$/u.test(base) && base === reading) add('rt-same-as-base', base, ruby.parentElement?.textContent?.trim());
  }

  // Text: what the learner reads, furigana readings left out.
  const textOf = (node) => {
    const clone = node.cloneNode(true);
    clone.querySelectorAll('rt, rp, .sr-only, script, style').forEach((child) => child.remove());
    return clone.textContent;
  };
  // Leaf text blocks in reading order.
  const blockSelector = 'p, li, .passage-line, .line, .jp-sentence, .transcript-line, .quiz-q-text, .quiz-option, .vocab-meaning, .vocab-meaning-vi, .grammar-meaning, .grammar-meaning-vi, .kanji-vi, td, th, figcaption, summary, .passage-title, .quiz-section-title';
  const blocks = [...content.querySelectorAll(blockSelector)].filter((node) => !node.querySelector(blockSelector));
  let previous = null;
  for (const block of blocks) {
    // Furigana count here: 二十歳 read にじゅっさい and はたち are two entries, not one twice.
    const text = block.textContent.replace(/\s+/g, ' ').trim();
    // A printed separator (＊＊＊, ――) repeats on purpose.
    if (!/[\p{L}\p{N}]/u.test(text)) { previous = null; continue; }
    if (!text) continue;
    if (previous && previous.text === text && text.length > 6 && !block.closest('.quiz-options, .order-tray, .order-chips, table')) {
      add('duplicate-paragraph', describe(block), text);
    }
    previous = { text, block };
  }
  options.textBlocks = blocks.map((block) => textOf(block));
  // Brackets per block that holds one printed unit (a passage, a question, a transcript, a card).
  const units = [...content.querySelectorAll('.passage-body, .quiz-q-text, .quiz-option, .quiz-passage, .transcript-block, .example-box, .vocab-item, .kanji-item, .grammar-title, .passage-title, .passage-lead, .section-intro, .passage-instruction, .listening-task-ja, .quiz-written-parts li, .passage-example')];
  const unitTexts = units.filter((unit) => !units.some((other) => other !== unit && other.contains(unit))).map((unit) => [describe(unit), textOf(unit)]);

  // Audio.
  const audioKeys = [...content.querySelectorAll('audio')].map((audio) => audio.dataset.lessonAudioKey || '');
  for (const note of content.querySelectorAll('.listening-block > .text-muted, .lesson-audio-track ~ .text-muted')) {
    if (/Audio của phần này chưa có/u.test(note.textContent)) add('audio-missing', 'block rendered without a track', note.closest('.listening-block')?.textContent?.trim());
  }

  return {
    issues,
    audioKeys,
    figureHrefs,
    questionCount: questions.length,
    textBlocks: options.textBlocks.map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean),
    unitTexts,
  };
  /* eslint-enable no-undef */
}

/**
 * Turns the page's text into leftover-markup / placeholder / bracket issues
 * (done in Node so the patterns are unit-tested once).
 */
export function pageTextIssues({ textBlocks = [], unitTexts = [] }) {
  const issues = [];
  const seen = new Set();
  for (const text of textBlocks) {
    for (const issue of textIssues(text)) {
      const id = `${issue.type}|${issue.detail}|${issue.sample}`;
      if (seen.has(id)) continue;
      seen.add(id);
      issues.push(issue);
    }
  }
  for (const [where, text] of unitTexts) {
    for (const issue of bracketIssues(text)) issues.push({ ...issue, detail: `${where}: ${issue.detail}` });
  }
  return issues;
}

/** Audio keys rendered on the page that the lesson's audio manifest does not list. */
export function audioIssues(audioKeys, lesson, isValidKey) {
  const manifest = new Set([...(lesson?.audioTracks || []), ...(lesson?.introTracks || [])].map((track) => track?.src));
  const issues = [];
  for (const key of audioKeys) {
    if (!key) issues.push({ type: 'audio-missing', detail: 'audio element without a track key' });
    else if (!manifest.has(key)) issues.push({ type: 'audio-missing', detail: `${key} not in the lesson's audioTracks/introTracks` });
    else if (!isValidKey(key)) issues.push({ type: 'audio-missing', detail: `${key} has no release asset name` });
  }
  return issues;
}
