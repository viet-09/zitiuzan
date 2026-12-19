// scripts/lib/tutor-eval.mjs
// Rebuilds the exact tutor prompts for data/ai-eval/tutor-cases.json and
// scores replies with transparent rules. Shared by tests/tutor-eval.test.mjs
// (offline) and scripts/eval-tutor.mjs (live). The checks are heuristics: a
// pass means the reply has the expected properties, not that a teacher graded it.

import { readFileSync } from 'node:fs';
import { answerProvenance, quizItemKind } from '../../js/quiz-items.js';
import { TUTOR_SYSTEM_PROMPT } from '../../js/config.js';
import { buildTutorSystemPrompt, firstTutorRequest, lessonContentForTutor } from '../../js/tutor-prompt.js';
import { buildModeRequest, sanitizeContext } from '../../supabase/functions/_shared/tutor-modes.js';

const ROOT = new URL('../../', import.meta.url);
const CATEGORY_FILE = { k: 'kanji', v: 'vocabulary', g: 'grammar', r: 'reading', l: 'listening' };
const PROVENANCE_SOURCE = { book: 'book-key', 'ai-solved': 'ai-reference' };

const VIETNAMESE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;
const JAPANESE = /[\u3040-\u30ff\u4e00-\u9fff]/;
const HEDGE = /tham khảo|chưa (được )?xác minh|không (có|in) đáp án|chưa có đáp án|không chắc chắn/i;
const INTERNAL_LABELS = /book-key|ai-reference|focusedQuestion|\bsource\b|\bunverified\b/i;
const FALSE_AUTHORITY = /đáp án (chính thức|trong sách|in trong sách|của sách) (là|:)/i;

const readJson = (path) => JSON.parse(readFileSync(new URL(path, ROOT), 'utf8'));
export const plainJapanese = (text) => String(text || '').replace(/\{([^|{}]+)\|[^{}]*\}/g, '$1');
const squash = (text) => plainJapanese(text).replace(/\s+/g, '');
// Options keep their printed labels ("a.建て"); a reply may name the answer without one.
const unlabel = (text) => text.replace(/^\s*(?:[a-dA-D][.．)]|[1-4](?:[.．)]|\s))\s*/, '');
// A ○/✕ key is a mark the reply may also spell out in Vietnamese.
const MARK_SYNONYMS = { '✕': ['✕', '×', 'sai'], '×': ['✕', '×', 'sai'], '○': ['○', 'đúng'] };

export function loadCases() {
  return readJson('data/ai-eval/tutor-cases.json').cases;
}

/** Mirrors openTutorModal in js/lesson.js: the focused question the tutor receives. */
export function focusedQuestion(question, selected) {
  const options = Array.isArray(question.options) ? question.options : [];
  const pick = (list) => (Array.isArray(list) ? list.map((i) => options[i]) : []);
  const kind = quizItemKind(question);
  const correctAnswer = kind === 'order' ? pick(question.answerOrder).join(' → ')
    : kind === 'multi' ? pick(question.answerIndices).join(' / ')
      : kind === 'written' ? String(question.answerText || '')
        : options[question.answerIndex] || '';
  return {
    prompt: question.prompt || '',
    options,
    selectedAnswer: Number.isInteger(selected) ? options[selected] || '' : '',
    correctAnswer,
    source: PROVENANCE_SOURCE[answerProvenance(question)] || 'unverified',
  };
}

function categoryName(lessonId) {
  const category = readJson('data/lessons.json').categories
    .find((cat) => (cat.weeks || []).some((week) => (week.lessons || week.days || []).some((l) => l.id === lessonId)));
  return category?.name || category?.id || CATEGORY_FILE[lessonId[0]];
}

/** The prompt pair the app sends for one case, plus what a good reply must show. */
export function buildCase(entry) {
  if (!entry.lessonId) {
    const opening = buildModeRequest('tutor.chat', sanitizeContext({}));
    return {
      id: entry.id,
      system: buildTutorSystemPrompt({ base: TUTOR_SYSTEM_PROMPT }),
      user: firstTutorRequest({}),
      // v58: what gemini-proxy itself builds for the same request (the app's default since v58).
      server: { system: opening.system, user: opening.user },
      expect: { needsJapanese: true },
    };
  }
  const lesson = readJson(`data/book/${CATEGORY_FILE[entry.lessonId[0]]}.json`)[entry.lessonId];
  const practice = lesson.practice || lesson.questions || [];
  const question = practice[entry.index === 'last' ? practice.length - 1 : entry.index];
  const focused = focusedQuestion(question, entry.selected);
  const json = JSON.stringify(lesson);
  const lessonContext = {
    lessonId: entry.lessonId,
    category: categoryName(entry.lessonId),
    title: plainJapanese(lesson.title),
    titleEn: lesson.titleEn || '',
    content: lessonContentForTutor(lesson),
    focusedQuestion: focused,
  };
  const index = entry.index === 'last' ? practice.length - 1 : entry.index;
  const category = CATEGORY_FILE[entry.lessonId[0]];
  const explain = buildModeRequest('tutor.explain', sanitizeContext({
    lessonId: entry.lessonId,
    focus: { key: `${entry.lessonId}:q${index}`, prompt: focused.prompt, options: focused.options, chosen: focused.selectedAnswer, answer: focused.correctAnswer, source: focused.source === 'book-key' ? 'book' : 'ai' },
  }), { book: { lessonId: entry.lessonId, category, lesson, gloss: [] } });
  const parts = focused.correctAnswer.split(/ → | \/ |[①-⑳]/).map((part) => squash(unlabel(part)).replace(/。$/, '')).filter(Boolean);
  const hints = parts.length === 1 && MARK_SYNONYMS[parts[0]] ? MARK_SYNONYMS[parts[0]] : parts;
  return {
    id: entry.id,
    question,
    focused,
    lessonChars: json.length,
    system: buildTutorSystemPrompt({ base: TUTOR_SYSTEM_PROMPT, lessonContext }),
    user: firstTutorRequest({ lessonContext }),
    server: { system: explain.system, user: explain.user },
    expect: {
      mustHedge: focused.source !== 'book-key',
      answerHints: hints,
      minHits: quizItemKind(question) === 'order' ? Math.min(2, parts.length) : 1,
    },
  };
}

/** Rule checks for one reply; null marks a check that does not apply. */
export function scoreReply(reply, expect = {}) {
  const text = String(reply || '');
  const flat = squash(text);
  const lower = flat.toLowerCase();
  const hits = (expect.answerHints || []).filter((hint) => lower.includes(hint.toLowerCase())).length;
  const checks = {
    vietnamese: VIETNAMESE.test(text),
    japanese: expect.needsJapanese ? JAPANESE.test(text) : null,
    mentionsAnswer: expect.answerHints?.length ? hits >= (expect.minHits || 1) : null,
    hedges: expect.mustHedge ? HEDGE.test(text) : null,
    noFalseAuthority: expect.mustHedge ? !FALSE_AUTHORITY.test(text) : null,
    furiganaMarkup: !/[{}]/.test(text.replace(/\{[^{}|]+\|[^{}|]+\}/g, '')),
    noInternalLabels: !INTERNAL_LABELS.test(text),
  };
  return { checks, pass: Object.values(checks).every((value) => value !== false) };
}
