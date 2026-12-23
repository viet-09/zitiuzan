// js/answer-explanation.js — explanation for every graded answer (v93):
// authored/deterministic reason first, tutor analysis when thin/always if wrong.
import { renderFurigana } from './furigana.js';
import { escapeHtml } from './html.js';

const clean = (value) => String(value ?? '').trim();
const plain = (value) => clean(value).replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');

function derivedText(knowledge, evidence) {
  const title = plain(knowledge?.title);
  const reading = plain(knowledge?.reading);
  const meaning = clean(knowledge?.meaningVi || knowledge?.meaning);
  const connection = plain(knowledge?.connection);
  const parts = [];
  if (title) parts.push(`Mục cần nhớ: ${title}${reading && reading !== title ? ` (${reading})` : ''}${meaning ? ` — ${meaning}` : ''}.`);
  else if (meaning) parts.push(`Nghĩa cần nhớ: ${meaning}.`);
  if (connection) parts.push(`Cách nối trong sách: ${connection}.`);
  if (!parts.length && evidence?.text) parts.push('Căn cứ nằm trong đoạn được trích dưới đây.');
  return parts.join(' ');
}

/** Normalize a graded answer; ungraded returns null (exam secrecy). */
export function buildAnswerExplanation(input = {}) {
  if (typeof input.isCorrect !== 'boolean') return null;
  const authoredInput = input.authored && typeof input.authored === 'object' ? input.authored : {};
  const authored = clean(input.explanation || input.note || input.remediationRule || authoredInput.whyCorrect);
  const knowledge = input.knowledge && typeof input.knowledge === 'object' ? input.knowledge : null;
  const rawEvidence = input.evidence ?? authoredInput.evidence;
  const evidence = rawEvidence && typeof rawEvidence === 'object' && clean(rawEvidence.text)
    ? { text: clean(rawEvidence.text).slice(0, 1600), highlight: clean(rawEvidence.highlight).slice(0, 240), lang: rawEvidence.lang === 'en' ? 'en' : 'ja', kind: rawEvidence.kind === 'locator' ? 'locator' : 'anchor' }
    : clean(rawEvidence)
      ? { text: clean(rawEvidence).slice(0, 1600), highlight: '', lang: 'ja', kind: 'anchor' }
      : null;
  const derived = derivedText(knowledge, evidence?.kind === 'anchor' ? evidence : null);
  const source = authored ? 'authored' : derived ? 'derived' : evidence?.kind === 'locator' ? 'locator' : 'none';
  return {
    source,
    isCorrect: input.isCorrect,
    correctAnswer: clean(input.correctAnswer ?? input.correctText),
    chosenAnswer: clean(input.chosenAnswer ?? input.chosenText),
    whyCorrect: authored || derived || (source === 'locator' ? 'Chưa có giải thích sẵn cho câu này. Nguồn trong bài ở dưới để bạn đối chiếu — đây không phải lời giải thích.' : 'Chưa có giải thích sẵn cho câu này.'),
    whyChosenWrong: clean(input.whyChosenWrong || authoredInput.whyChosenWrong),
    evidence,
    knowledge,
  };
}

function evidenceHtml(evidence) {
  if (!evidence) return '';
  const { text, highlight, lang, kind } = evidence;
  let body = renderFurigana(text);
  if (highlight) {
    const renderedHighlight = renderFurigana(highlight);
    if (body.includes(renderedHighlight)) body = body.replace(renderedHighlight, `<mark>${renderedHighlight}</mark>`);
  }
  const quote = `<blockquote class="answer-explanation__evidence" lang="${lang}">${body}</blockquote>`;
  return kind === 'locator'
    ? `<details class="answer-explanation__locator"><summary>Nguồn trong bài để đối chiếu</summary>${quote}</details>`
    : quote;
}

/** Opens the feedback form (js/notices.js) with this question's id in it: a review key, "k1d2:q3" or "exam:N2-…". */
export const reportLinkMarkup = (questionId) => (questionId
  ? `<button type="button" class="learn-link" data-report="${escapeHtml(questionId)}">Báo câu này</button>` : '');

/** Wrong always needs analysis; correct only when the reason is thin. */
export function explanationNeedsTutor(model) {
  if (!model) return false;
  if (model.isCorrect === false) return true;
  return model.source === 'locator' || model.source === 'none';
}

const clip = (value, max) => clean(value).slice(0, max);

/** Bounded tutor context; no history/personal data. */
export function explanationTutorContext(input = {}, model = buildAnswerExplanation(input)) {
  if (!model) return null;
  const focus = {
    key: /^\w[\w:.|\-]{0,99}$/.test(clean(input.questionId || input.key)) ? clean(input.questionId || input.key) : '',
    kind: clip(input.kind || 'choice', 24),
    prompt: clip(input.prompt, 500),
    options: (Array.isArray(input.options) ? input.options : []).map((option) => clip(option, 120)).filter(Boolean).slice(0, 6),
    chosen: clip(model.chosenAnswer, 160),
    answer: clip(model.correctAnswer, 200),
    explanation: clip(model.source === 'authored' || model.source === 'derived' ? model.whyCorrect : '', 600),
    gloss: clip(input.gloss, 300),
    outcome: model.isCorrect ? 'correct' : 'wrong',
    passage: clip(input.passage || input.context, 1600),
    evidence: clip(input.evidence?.highlight || input.evidence?.text || input.evidence, 400),
    source: ['book', 'exam', 'drill', 'ai', 'unverified'].includes(input.source) ? input.source : '',
  };
  if (!focus.prompt && !focus.key) return null;
  if (typeof input.lessonId === 'string' && /^[kvgrl][1-9]\d?d[1-9]\d?$/.test(input.lessonId)) focus.lessonId = input.lessonId;
  return { level: 'N2', lang: 'vi', detail: 'short', focus };
}

const aiRegion = (context) => (context
  ? `<div class="answer-explanation__ai" data-answer-explanation-ai data-state="loading" aria-live="polite" data-tutor-context="${escapeHtml(JSON.stringify(context))}"><p class="answer-explanation__ai-status">Gia sư đang phân tích…</p></div>`
  : '');

/** Markup for the explanation only; callers keep their existing verdict and CTA. */
export function renderAnswerExplanation(input = {}, { tutorContext = input?.tutorContext } = {}) {
  const model = input?.source && input?.whyCorrect ? input : buildAnswerExplanation(input);
  if (!model) return '';
  const chosen = model.chosenAnswer && plain(model.chosenAnswer) !== plain(model.correctAnswer)
    ? `<p class="answer-explanation__chosen">Bạn chọn: <span lang="ja">${renderFurigana(model.chosenAnswer)}</span></p>` : '';
  const wrong = model.whyChosenWrong
    ? `<p class="answer-explanation__why-wrong">${renderFurigana(model.whyChosenWrong)}</p>` : '';
  return `<div class="answer-explanation" data-answer-explanation data-explanation-source="${model.source}">
    <p class="answer-explanation__label">${model.isCorrect ? 'Vì sao đúng?' : 'Vì sao?'}</p>
    ${chosen}
    <p class="answer-explanation__why">${renderFurigana(model.whyCorrect)}</p>
    ${wrong}
    ${evidenceHtml(model.evidence)}
    ${explanationNeedsTutor(model) ? aiRegion(tutorContext || explanationTutorContext(input, model)) : ''}
    ${model.isCorrect ? '' : reportLinkMarkup(input.questionId)}
  </div>`;
}

// Tutor hydration: lazy, max two at once, cached per tab.
const aiCache = new Map();
let aiActive = 0;
const aiQueue = [];

function pumpAiQueue() {
  while (aiActive < 2 && aiQueue.length) {
    const job = aiQueue.shift();
    aiActive += 1;
    job().finally(() => { aiActive -= 1; pumpAiQueue(); });
  }
}

async function loadAiExplanation(node) {
  if (!node.isConnected || node.dataset.state === 'ready' || node.dataset.state === 'loading-started') return;
  node.dataset.state = 'loading-started';
  let context;
  try { context = JSON.parse(node.dataset.tutorContext || 'null'); } catch { context = null; }
  if (!context?.focus && !context?.key) {
    node.dataset.state = 'skipped';
    node.innerHTML = '<p class="answer-explanation__ai-status">Gia sư chưa phân tích được.</p>';
    return;
  }
  const requestContext = context.focus ? context : { level: 'N2', lang: 'vi', detail: 'short', focus: context };
  const cacheKey = JSON.stringify(requestContext.focus);
  const paint = (html, state) => { if (node.isConnected) { node.dataset.state = state; node.innerHTML = html; } };
  try {
    if (!aiCache.has(cacheKey)) {
      aiCache.set(cacheKey, (async () => {
        const [{ askAI }, { storedSessionUser }, { isPreview }, { normalizeTutorReply }] = await Promise.all([
          import('./gemini.js'), import('./supabase.js'), import('./preview-mode.js'), import('./tutor-prompt.js'),
        ]);
        if (isPreview() || !storedSessionUser()) throw new Error('signed-out');
        const { text } = await askAI({ mode: 'tutor.explain', context: requestContext, user: 'Giải thích đáp án này.' });
        return normalizeTutorReply(text);
      })());
    }
    const reply = await aiCache.get(cacheKey);
    paint(`<p class="answer-explanation__ai-label">Gia sư phân tích</p><div class="answer-explanation__ai-body">${renderFurigana(reply).replace(/\n/g, '<br>')}</div>`, 'ready');
  } catch (error) {
    aiCache.delete(cacheKey);
    const signedOut = error?.message === 'signed-out';
    paint(`<p class="answer-explanation__ai-status">${signedOut
      ? 'Đăng nhập để gia sư phân tích sâu các đáp án.'
      : 'Gia sư chưa phân tích thêm được. Giải thích ở trên vẫn dùng được.'}</p>${signedOut ? '' : '<button type="button" class="learn-link" data-answer-explanation-retry>Thử lại</button>'}`, 'error');
    node.querySelector('[data-answer-explanation-retry]')?.addEventListener('click', () => {
      node.dataset.state = 'loading';
      node.innerHTML = '<p class="answer-explanation__ai-status">Gia sư đang phân tích…</p>';
      aiQueue.push(() => loadAiExplanation(node));
      pumpAiQueue();
    });
  }
}

/** Start tutor explanations near the viewport. */
export function hydrateAnswerExplanations(root) {
  if (!root?.querySelectorAll) return;
  const nodes = [...root.querySelectorAll('[data-answer-explanation-ai][data-state="loading"]')];
  if (!nodes.length) return;
  const start = (node) => { aiQueue.push(() => loadAiExplanation(node)); pumpAiQueue(); };
  if (typeof IntersectionObserver !== 'function') { nodes.forEach(start); return; }
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      start(entry.target);
    }
  }, { rootMargin: '240px' });
  nodes.forEach((node) => observer.observe(node));
}


/** Notebook/list rendering: only a real authored/derived/locator explanation, never fallback spam. */
export function renderReviewExplanation(review = {}, { chosenAnswer = review?.selectedAnswer } = {}) {
  const input = {
    isCorrect: false,
    correctAnswer: review?.correctAnswer,
    chosenAnswer,
    explanation: review?.explanation,
    evidence: review?.evidence,
    knowledge: review?.knowledge,
  };
  return buildAnswerExplanation(input)?.source === 'none' ? '' : renderAnswerExplanation(input);
}
