// The book data packs several readings for one kanji into one string.
// 、, commas, spaces and line breaks separate one reading from the next —
// "かず、かぞ-える" is かず and かぞえる. The middle dot ・ is different: it
// marks where the part read with the kanji ends inside a single kun reading,
// so "う・ける" stays one reading. Display code splits only on the real
// separators, so every reading renders as its own item.
const SEPARATORS = new Set(['、', ',', '，']);

export function splitKanjiReadings(value) {
  // One stored entry escaped its line break as a literal backslash-n.
  const text = String(value ?? '').replace(/\\n/g, '\n');
  const readings = [];
  let current = '';
  for (const character of text) {
    if (SEPARATORS.has(character) || character === '\n' || /\s/u.test(character)) {
      if (current) readings.push(current);
      current = '';
    } else {
      current += character;
    }
  }
  if (current) readings.push(current);
  return readings;
}

/** Display form of one reading: the ・ boundary becomes a hyphen. */
export function formatKanjiReading(reading) {
  return String(reading ?? '').replaceAll('・', '-');
}

/** Label for a tapped kanji headword, with on and kun kept apart. */
export function kanjiReadingLabel(card) {
  const parts = [];
  const on = splitKanjiReadings(card?.on).map(formatKanjiReading);
  const kun = splitKanjiReadings(card?.kun).map(formatKanjiReading);
  if (on.length) parts.push(`音 ${on.join('、')}`);
  if (kun.length) parts.push(`訓 ${kun.join('、')}`);
  return parts.join(' · ');
}
