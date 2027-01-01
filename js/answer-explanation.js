import { renderFurigana } from './furigana.js';
import { escapeHtml } from './html.js';
const clean = (value) => String(value ?? '').trim();
const plain = (value) => clean(value).replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');
const categoryOf = (input = {}, knowledge = null) => ({ k: 'kanji', v: 'vocabulary', g: 'grammar', r: 'reading', l: 'listening' }[
  clean(input.categoryId || input.category || input.lessonId || knowledge?.type)[0]] || clean(knowledge?.type));
function derivedText(knowledge, input = {}) {
  const title = plain(knowledge?.title), reading = plain(knowledge?.reading);
  const meaning = clean(knowledge?.meaningVi || knowledge?.meaning), connection = plain(knowledge?.connection);
  // Book questions keep this derived gloss (v97: no AI wait); drills, whose card
  // already shows the meaning, simply do not pass it as `explanation`.
  return [title ? `Mục cần nhớ: ${title}${reading && reading !== title ? ` (${reading})` : ''}${meaning ? ` — ${meaning}` : ''}.`
    : meaning && `Nghĩa cần nhớ: ${meaning}.`, connection && `Cách nối trong sách: ${connection}.`].filter(Boolean).join(' ');
}
const SIMPLE_TYPES = new Set('kanji-reading orthography word-formation paraphrase listening-quick'.split(' '));
const BLANK = /[（(]\s*[　\s]*[）)]|＿{2,}|_{2,}/;
export function isSimpleRecognitionQuestion(input = {}) {
  if (typeof input.simple === 'boolean') return input.simple;
  const kind = clean(input.kind);
  const type = clean(input.questionType || input.type);
  const cat = { k: 'kanji', v: 'vocabulary', g: 'grammar', r: 'reading', l: 'listening' }[
    clean(input.categoryId || input.category || input.lessonId)[0]]
    || (type.startsWith('listening-') ? 'listening' : type.startsWith('reading-') ? 'reading' : '');
  if (['multi', 'order', 'written', 'vocab-cloze', 'vocab-type'].includes(kind)
    || ['context', 'usage', 'grammar-form', 'grammar-order', 'text-grammar'].includes(type)
    || (type.startsWith('reading-') || (type.startsWith('listening-') && type !== 'listening-quick'))
    || cat === 'grammar' || cat === 'reading') return false;
  const prompt = plain(input.prompt);
  const options = (Array.isArray(input.options) ? input.options : []).map(plain).filter(Boolean);
  const passage = plain(input.passage || input.context);
  const ev = plain(input.evidence?.text || input.evidence);
  if (options.length < 2 || options.length > 6 || prompt.length > 100
    || options.some((option) => option.length > 28) || passage.length > 80 || ev.length > 160) return false;
  if (SIMPLE_TYPES.has(type)) return true;
  if ('kanji vocabulary listening'.split(' ').includes(cat)) return !(cat === 'vocabulary' && BLANK.test(prompt));
  return prompt.length <= 45 && options.every((option) => option.length <= 16)
    && ev.length <= 80 && !BLANK.test(prompt);
}
export function buildAnswerExplanation(input = {}) {
  if (typeof input.isCorrect !== 'boolean') return null;
  const authoredInput = input.authored && typeof input.authored === 'object' ? input.authored : {};
  const authored = clean(input.explanation || input.note || input.remediationRule || authoredInput.whyCorrect);
  const knowledge = input.knowledge && typeof input.knowledge === 'object' ? input.knowledge : null;
  const rawEvidence = input.evidence ?? authoredInput.evidence;
  const evidence = clean(rawEvidence?.text || rawEvidence) ? {
    text: clean(rawEvidence?.text || rawEvidence).slice(0, 1600),
    highlight: clean(rawEvidence?.highlight).slice(0, 240), lang: rawEvidence?.lang === 'en' ? 'en' : 'ja',
    kind: rawEvidence?.kind === 'locator' ? 'locator' : 'anchor' } : null;
  const knowledgeText = derivedText(knowledge, input);
  const source = authored ? 'authored' : knowledgeText || evidence?.kind === 'anchor' ? 'derived'
    : evidence?.kind === 'locator' ? 'locator' : 'none';
  const whyChosenWrong = clean(input.whyChosenWrong || authoredInput.whyChosenWrong);
  return { source, simple: isSimpleRecognitionQuestion(input),
    hasReadyExplanation: Boolean(authored || knowledgeText || whyChosenWrong), isCorrect: input.isCorrect,
    correctAnswer: clean(input.correctAnswer ?? input.correctText), chosenAnswer: clean(input.chosenAnswer ?? input.chosenText),
    whyCorrect: authored || knowledgeText || '', whyChosenWrong, evidence, knowledge };
}
function evidenceHtml(evidence) {
  if (!evidence || evidence.kind === 'locator') return '';
  let body = renderFurigana(evidence.text);
  const mark = evidence.highlight && renderFurigana(evidence.highlight);
  if (mark && body.includes(mark)) body = body.replace(mark, `<mark>${mark}</mark>`);
  return `<blockquote class="answer-explanation__evidence" lang="${evidence.lang}">${body}</blockquote>`;
}
export const reportLinkMarkup = (questionId) => (questionId
  ? `<button type="button" class="learn-link" data-report="${escapeHtml(questionId)}">Báo câu này</button>` : '');
// v96 (feedback #5): simple + correct needs no explanation; simple + wrong with only the printed answer may ask the
// tutor. v108: the tutor runs only when the learner taps to ask (QUANG 2027-01-01), never on its own.
export const explanationNeedsTutor = (model) => Boolean(model && !model.hasReadyExplanation
  && (!model.simple || !model.isCorrect));
export function trimAutoExplanation(text) {
  const value = clean(text), at = value.search(/(^|\n)\s*[13][.．、)]\s*Các đáp án còn lại/);
  const kept = at >= 0 ? value.slice(value[at] === '\n' ? at + 1 : at).trim()
    : value.split('\n').filter((line) => !/^\s*[12][.．、)]\s*(Vì sao đáp án đúng|Lựa chọn của tôi)/.test(line)).join('\n').trim();
  // v96 (feedback #4): two sections, numbered 1 and 2; old 3/4 output renumbered.
  return kept
    .replace(/^(\s*)3([.．、)]\s*Các đáp án còn lại)/m, '$11$2')
    .replace(/^(\s*)4([.．、)]\s*Cách nhận ra lần sau)/m, '$12$2');
}
const clip = (value, max) => clean(value).slice(0, max);
export function explanationTutorContext(input = {}, model = buildAnswerExplanation(input)) {
  if (!model) return null;
  const key = clean(input.questionId || input.key);
  const focus = { key: /^\w[\w:.|\-]{0,99}$/.test(key) ? key : '', kind: clip(input.kind || 'choice', 24),
    prompt: clip(input.prompt, 500), options: (Array.isArray(input.options) ? input.options : [])
      .map((option) => clip(option, 120)).filter(Boolean).slice(0, 6),
    chosen: clip(model.chosenAnswer, 160), answer: clip(model.correctAnswer, 200),
    explainFormat: 'distractors',
    gloss: clip(input.gloss, 300), outcome: model.isCorrect ? 'correct' : 'wrong',
    passage: clip(input.passage || input.context, 1600),
    evidence: clip(input.evidence?.highlight || input.evidence?.text || input.evidence, 400),
    source: ['book', 'exam', 'drill', 'ai', 'unverified'].includes(input.source) ? input.source : '' };
  if (!focus.prompt && !focus.key) return null;
  if (/^[kvgrl][1-9]\d?d[1-9]\d?$/.test(input.lessonId || '')) focus.lessonId = input.lessonId;
  return { level: 'N2', lang: 'vi', detail: 'short', focus };
}
const aiRegion = (context) => (context ? `<div class="answer-explanation__ai" data-answer-explanation-ai data-state="idle" aria-live="polite" data-tutor-context="${escapeHtml(JSON.stringify(context))}"><button type="button" class="study-btn answer-explanation__ask" data-answer-explanation-ask>Hỏi gia sư giải thích</button></div>` : '');
export const guessToggleMarkup = (guessed, attrs = '') => `<button type="button" class="guess-toggle" data-guess-toggle aria-pressed="${Boolean(guessed)}" title="Đúng mà chưa chắc thì vẫn ôn lại sớm hơn" ${attrs}>Tôi chưa chắc</button>`;
export const flipGuess = (btn) => { const v = btn.getAttribute('aria-pressed') !== 'true'; btn.setAttribute('aria-pressed', String(v)); return v; };
export function renderAnswerExplanation(input = {}, { tutorContext = input?.tutorContext } = {}) {
  const model = input?.hasReadyExplanation !== undefined ? input : buildAnswerExplanation(input);
  if (!model) return '';
  const report = model.isCorrect ? '' : reportLinkMarkup(input.questionId);
  if (model.simple && model.isCorrect) return report;
  // v100: near-miss placeholder, filled lazily on hydrate; removed if no pair matches.
  const hint = !model.isCorrect && input.nearMiss !== false && model.correctAnswer && model.chosenAnswer
    ? `<p class="answer-explanation__near-miss" data-near-miss-hint data-correct="${encodeURIComponent(model.correctAnswer)}" data-chosen="${encodeURIComponent(model.chosenAnswer)}"></p>` : '';
  if (!model.hasReadyExplanation) {
    if (input.manualTutor) return hint || report ? `<div class="answer-explanation" data-answer-explanation data-explanation-source="${model.source}">${hint}${report}</div>` : '';
    const context = tutorContext || explanationTutorContext(input, model);
    if (!context) return report;
    // manualAi: ask only on tap, never automatically.
    const ai = input.manualAi
      ? `<button type="button" class="learn-link" data-answer-explanation-ask data-tutor-context="${escapeHtml(JSON.stringify(context))}">Hỏi gia sư về câu này</button>`
      : aiRegion(context);
    return `<div class="answer-explanation" data-answer-explanation data-explanation-source="${model.source}">${ai}${hint}${report}</div>`;
  }
  const wrong = model.whyChosenWrong
    ? `<p class="answer-explanation__why-wrong">${renderFurigana(model.whyChosenWrong)}</p>` : '';
  return `<div class="answer-explanation" data-answer-explanation data-explanation-source="${model.source}">`
    + `<p class="answer-explanation__label">${model.whyChosenWrong ? 'Phân biệt' : ['kanji', 'vocabulary'].includes(categoryOf(input, model.knowledge)) ? 'Ghi nhớ' : model.isCorrect ? 'Vì sao đúng?' : 'Vì sao?'}</p>`
    + (model.whyCorrect ? `<p class="answer-explanation__why">${renderFurigana(model.whyCorrect)}</p>` : '')
    + `${wrong}${evidenceHtml(model.evidence)}${hint}${report}</div>`;
}
const aiCache = new Map();
let aiActive = 0;
const aiQueue = [];
function pumpAiQueue() {
  while (aiActive < 2 && aiQueue.length) {
    aiActive += 1;
    aiQueue.shift()().finally(() => { aiActive -= 1; pumpAiQueue(); });
  }
}
async function loadAiExplanation(node) {
  if (!node.isConnected || ['ready', 'loading-started'].includes(node.dataset.state)) return;
  node.dataset.state = 'loading-started';
  let context;
  try { context = JSON.parse(node.dataset.tutorContext || 'null'); } catch { context = null; }
  const paint = (html, state) => { if (node.isConnected) { node.dataset.state = state; node.innerHTML = html; } };
  if (!context?.focus && !context?.key) return paint('<p class="answer-explanation__ai-status">Gia sư chưa phân tích được.</p>', 'skipped');
  const requestContext = context.focus ? context : { level: 'N2', lang: 'vi', detail: 'short', focus: context };
  const cacheKey = JSON.stringify(requestContext.focus);
  try {
    if (!aiCache.has(cacheKey)) aiCache.set(cacheKey, (async () => {
      const [{ askAI }, { storedSessionUser }, { isPreview }, { normalizeTutorReply }] = await Promise.all([
        import('./gemini.js'), import('./supabase.js'), import('./preview-mode.js'), import('./tutor-prompt.js')]);
      if (isPreview() || !storedSessionUser()) throw new Error('signed-out');
      const { text } = await askAI({ mode: 'tutor.explain', context: requestContext, user: 'Giải thích đáp án này.' });
      return trimAutoExplanation(normalizeTutorReply(text));
    })());
    const reply = await aiCache.get(cacheKey);
    paint(`<p class="answer-explanation__ai-label">Gia sư phân tích</p><div class="answer-explanation__ai-body">${renderFurigana(reply).replace(/\n/g, '<br>')}</div>`, 'ready');
  } catch (error) {
    aiCache.delete(cacheKey);
    const signedOut = error?.message === 'signed-out';
    // v96: refused for the manual-tutor reserve — say so, no retry button.
    const reserved = error?.reason === 'reserve';
    paint(`<p class="answer-explanation__ai-status">${signedOut ? 'Đăng nhập để gia sư phân tích.'
      : reserved ? escapeHtml(error.message) : 'Gia sư chưa phân tích được lúc này.'}</p>`
      + (signedOut || reserved ? '' : '<button type="button" class="learn-link" data-answer-explanation-retry>Thử lại</button>'), 'error');
    node.querySelector('[data-answer-explanation-retry]')?.addEventListener('click', () => {
      node.dataset.state = 'loading';
      node.innerHTML = '<p class="answer-explanation__ai-status">Gia sư đang phân tích…</p>';
      aiQueue.push(() => loadAiExplanation(node)); pumpAiQueue();
    });
  }
}
export function hydrateAnswerExplanations(root) {
  if (!root?.querySelectorAll) return;
  for (const b of root.querySelectorAll('[data-answer-explanation-ask]:not([data-state])')) {
    b.dataset.state = 'bound';
    b.addEventListener('click', () => {
      let context = null;
      try { context = JSON.parse(b.dataset.tutorContext || 'null'); } catch { /* no context */ }
      const host = b.parentElement;
      b.outerHTML = aiRegion(context);
      // The tap itself is the ask: load now, no second tap on the idle region.
      const node = host?.querySelector('[data-answer-explanation-ai][data-state="idle"]');
      if (node) {
        node.dataset.state = 'loading';
        node.innerHTML = '<p class="answer-explanation__ai-status">Gia sư đang phân tích…</p>';
        aiQueue.push(() => loadAiExplanation(node)); pumpAiQueue();
      }
    });
  }
  const hints = [...root.querySelectorAll('[data-near-miss-hint]:not([data-state])')];
  if (hints.length) {
    hints.forEach((node) => { node.dataset.state = 'loading'; });
    import('./confusable-pairs.js').then(async (mod) => {
      const pairs = await mod.loadConfusablePairs();
      let index = null;
      for (const node of hints) {
        if (!node.isConnected) continue;
        const answers = { correctAnswer: decodeURIComponent(node.dataset.correct || ''), selectedAnswer: decodeURIComponent(node.dataset.chosen || '') };
        let html = mod.renderNearMissHint(mod.matchConfusablePair(pairs, answers));
        if (!html) {
          index ??= await mod.loadNearMissIndex();
          html = index ? mod.renderDerivedNearMissHint(mod.matchDerivedNearMiss(index, answers)) : '';
        }
        if (html) { node.innerHTML = html; node.dataset.state = 'ready'; } else node.remove();
      }
    }).catch(() => hints.forEach((node) => node.remove()));
  }
  // v108: AI runs only on the ask tap.
  root.querySelectorAll('[data-answer-explanation-ai][data-state="idle"]:not([data-bound])').forEach((node) => {
    node.dataset.bound = '1';
    node.querySelector('[data-answer-explanation-ask]')?.addEventListener('click', () => {
      node.dataset.state = 'loading';
      node.innerHTML = '<p class="answer-explanation__ai-status">Gia sư đang phân tích…</p>';
      aiQueue.push(() => loadAiExplanation(node)); pumpAiQueue();
    });
  });
}
export function renderReviewExplanation(review = {}, { chosenAnswer = review?.selectedAnswer } = {}) {
  const input = { isCorrect: false, correctAnswer: review?.correctAnswer, chosenAnswer,
    explanation: review?.explanation, evidence: review?.evidence, knowledge: review?.knowledge,
    categoryId: review?.categoryId, lessonId: review?.lessonId, prompt: review?.prompt,
    options: review?.options, passage: review?.passage || review?.context };
  const model = buildAnswerExplanation(input);
  return !model?.hasReadyExplanation || model.simple ? '' : renderAnswerExplanation(input);
}
