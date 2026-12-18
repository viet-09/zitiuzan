// The "Ôn lại" block: extra JLPT-N2-style practice for one lesson, written by
// the lesson-review-quiz Edge Function from that lesson's own material.
//
// The questions are a property of the lesson, not of the learner, so the
// function keeps them in a table every account shares. Nothing is generated
// here and nothing is cached per browser beyond this page view — asking the
// function again simply gets the shared row back.

import { getClient } from './supabase.js';

/** Minimum the brief asks for; the function will not store fewer. */
export const MIN_REVIEW_QUESTIONS = 10;

/**
 * Prompts already printed in the lesson, so the generator can be told what not
 * to write again. Compared after furigana markup is stripped, because the same
 * sentence annotated differently is still the same question.
 */
export function existingPrompts(questions) {
  return (questions || [])
    .map((question) => String(question?.prompt || '').trim())
    .filter(Boolean);
}

/** A compact, text-only view of the lesson for the generator to work from. */
export function lessonDigest(lesson, content) {
  const parts = [
    lesson?.title ? `Tiêu đề: ${lesson.title}` : '',
    lesson?.titleEn ? `English: ${lesson.titleEn}` : '',
  ];
  // Sending the raw payload keeps the prompt faithful to the book rather than
  // to a summary this module invented.
  const body = content && typeof content === 'object' ? { ...content } : {};
  delete body.practice;
  parts.push(JSON.stringify(body));
  return parts.filter(Boolean).join('\n');
}

/**
 * When the shared set may be replaced again, if the response says so. The
 * function may give it as an ISO time or as seconds to wait; it is optional.
 * @returns {Date|null}
 */
export function nextRefreshTime(data, now = Date.now()) {
  const at = data?.nextRefreshAt ?? data?.refreshAvailableAt ?? data?.next_refresh_at;
  if (typeof at === 'string' || typeof at === 'number') {
    const time = new Date(at);
    if (Number.isFinite(time.getTime())) return time;
  }
  const seconds = Number(data?.retryAfterSeconds ?? data?.retry_after_seconds ?? data?.retryAfter);
  if (Number.isFinite(seconds) && seconds > 0) return new Date(now + seconds * 1000);
  return null;
}

function formatRefreshTime(time, now) {
  const sameDay = new Date(now).toDateString() === time.toDateString();
  const clock = time.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  return sameDay ? clock : `${clock} ngày ${time.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })}`;
}

/**
 * What to tell the learner about a "Làm mới" request. A refresh inside the
 * shared set's cooldown is answered with the current set (`cached: true,
 * refreshAvailable: false`): those questions are not new, and saying nothing
 * made the old set look like a fresh one.
 */
export function refreshNotice(data, { refresh = false, now = Date.now() } = {}) {
  if (!refresh || data?.refreshAvailable !== false) return '';
  const next = nextRefreshTime(data, now);
  return next && next.getTime() > now
    ? `Bộ câu ôn của bài này vừa được làm mới gần đây nên đây vẫn là bộ hiện tại. Bạn có thể làm mới lại sau ${formatRefreshTime(next, now)}.`
    : 'Bộ câu ôn của bài này vừa được làm mới gần đây nên đây vẫn là bộ hiện tại. Hãy thử làm mới lại sau vài giờ.';
}

/**
 * Fetch (or trigger generation of) the review set for a lesson.
 * @returns {Promise<{questions: Array, error: string, refreshed: boolean, notice: string}>}
 *   `refreshed` is true only when a refresh really produced a new set;
 *   `notice` is a sentence for the learner when it did not.
 */
export async function fetchLessonReview({ lessonId, lesson, content, practice, refresh = false }) {
  const sb = await getClient();
  if (!sb || !lessonId) return { questions: [], error: 'offline', refreshed: false, notice: '' };

  try {
    const { data, error } = await sb.functions.invoke('lesson-review-quiz', {
      body: {
        lesson_id: lessonId,
        content: lessonDigest(lesson, content),
        existing_prompts: existingPrompts(practice),
        // Asks the function to write a different set and replace the shared
        // one, instead of handing back what is already cached.
        refresh: Boolean(refresh),
      },
    });
    if (error) throw error;
    const questions = Array.isArray(data?.questions) ? data.questions : [];
    return {
      questions,
      error: questions.length ? '' : 'empty',
      refreshed: Boolean(refresh) && data?.cached === false,
      notice: refreshNotice(data, { refresh }),
    };
  } catch (err) {
    return { questions: [], error: err?.message || 'failed', refreshed: false, notice: '' };
  }
}
