// Derive recall cards from the canonical lesson data without inventing answers.
import { dueCutoff } from './learning-engine.js';
import { formatKanjiReading, splitKanjiReadings } from './kanji-readings.js';

function plain(value) {
  return String(value ?? '').replace(/\{([^{}|]+)\|[^{}|]+\}/g, '$1').replace(/<\/?s>/g, '').trim();
}

function identifier(value) {
  const text = plain(value).normalize('NFC');
  let hash = 2166136261;
  for (const ch of text) hash = Math.imul(hash ^ ch.codePointAt(0), 16777619);
  return (hash >>> 0).toString(36);
}

export function buildKnowledgeItems(lessonId, categoryId, content, getVietnamese = () => '') {
  const items = new Map();
  const add = (kind, prompt, answer, identity = prompt) => {
    const front = plain(prompt);
    const back = String(answer ?? '').trim();
    if (!front || !back) return;
    const key = `${lessonId}:f:${kind}:${identifier(identity)}`;
    if (!items.has(key)) items.set(key, { key, lessonId, categoryId, kind, prompt: front, correctAnswer: back });
  };
  if (categoryId === 'kanji') {
    for (const [index, card] of (content?.kanji || []).entries()) {
      const readings = [card.on, card.kun].flatMap((value) => splitKanjiReadings(value).map(formatKanjiReading)).join(' · ');
      add('kanji', card.char, [readings, getVietnamese(index)].filter(Boolean).join(' · '));
      for (const word of card.words || []) {
        // As for vocabulary below: a word corrected after learners had its card keeps the card.
        add('word', word.jp, [word.reading, word.en].filter(Boolean).join(' · '), word.cardIdentity || `${word.jp}|${word.reading || ''}`);
      }
    }
  } else if (categoryId === 'vocabulary') {
    let index = 0;
    for (const section of content?.sections || []) {
      for (const word of section.words || []) {
        const meaning = getVietnamese(index++) || word.en;
        // A word whose spelling or reading was corrected after learners had its card keeps the
        // card's old identity (`cardIdentity`, "jp|reading" as first published): same key, same
        // FSRS history, corrected faces.
        add('word', word.jp, [word.reading, meaning].filter(Boolean).join(' · '), word.cardIdentity || `${word.jp}|${word.reading || ''}`);
      }
    }
  } else if (categoryId === 'grammar') {
    for (const [index, pattern] of (content?.patterns || []).entries()) {
      add('grammar', pattern.form, [getVietnamese(index) || pattern.meaningEn, pattern.connection].filter(Boolean).join('\n'));
    }
  }
  return [...items.values()];
}

export function selectKnowledgeQueue(items, reviews, now = new Date()) {
  const byKey = new Map((reviews || []).map((review) => [review.key, review]));
  const time = dueCutoff(now);
  return items.filter((item) => {
    const review = byKey.get(item.key);
    return !review || Date.parse(review.dueAt) <= time;
  }).sort((a, b) => {
    const priority = (item) => byKey.has(item.key) ? Date.parse(byKey.get(item.key).dueAt) : Infinity;
    return priority(a) - priority(b) || 0;
  });
}
