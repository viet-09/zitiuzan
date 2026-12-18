// js/book-layout.js — puts a reading or listening lesson back into the book's printed order.
// The book data keeps passages, questions, CD tracks and the transcript in separate lists, and
// some questions only make sense beside a figure or a conversation. No DOM in here, so the
// lesson page, the study session and the tests all share one order.

const plain = (value) => String(value ?? '').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');
const linesOf = (value) => String(value ?? '').split(/\n+/).filter(Boolean);
const listOf = (value) => (Array.isArray(value) ? value : []);
/** "（答えは別冊 p.2）" points at the paper answer key; the app shows the answer itself. */
const withoutAnswerPage = (value) => String(value ?? '').replace(/\s*（(?:\{答\|こた\}|答)えは[^）]*）/g, '');

/* ---------- Printed figures ---------- */

/** A reading page is stored as strips of one page, 1576px wide, starting at these heights. */
const STRIP_TOPS = [0, 388, 776, 1165, 1553, 1941, 2330];

/** Crops are "x y width height" in pixels of the whole page and may run over several strips. */
function readingFigure(page, crops, alt, isChoices = false) {
  const strips = STRIP_TOPS.slice(0, -1)
    .map((y, index) => ({ file: `reading/${page}_${index + 1}.webp`, y, width: 1576, height: STRIP_TOPS[index + 1] - y }));
  return {
    alt,
    isChoices,
    crops: crops.map((crop) => {
      const [, top, width, height] = crop.split(' ').map(Number);
      return { crop, width: Math.round(width * 0.6), images: strips.filter((strip) => strip.y < top + height && strip.y + strip.height > top) };
    }),
  };
}

const listeningFigure = (page, crop, alt, isChoices = false) => ({
  alt,
  isChoices,
  crops: [{ crop, width: Number(crop.split(' ')[2]), images: [{ file: `listening/${page}.webp`, y: 0, width: 1074, height: 1399 }] }],
});

/** Figures a question (q) or passage (p) cannot do without, cropped out of the lesson's page images. */
const FIGURES = {
  'r1d2:q2': readingFigure('r1d2_p15', ['1160 1575 290 440'], 'Thẻ giá: ¥14,000 bị gạch bỏ, 特価 ¥10,000'),
  'r5d4:p0': readingFigure('r5d3_p83', ['165 547 440 368', '649 547 645 180'], 'Biểu đồ cột và biểu đồ dải mẫu, so sánh A, B, C'),
  'r5d4:q1': readingFigure('r5d4_p84', ['90 1145 1365 985'], 'Bốn biểu đồ đánh số 1 đến 4 in trong sách', true),
  'r5d5:p1': readingFigure('r5d5_p86', ['990 222 378 382'], 'Biểu đồ tròn: 発火源がライター 53%, その他 47%'),
  'r6d2:p0': readingFigure('r6d1_p97', ['150 540 435 370'], 'Trang mẫu có từ キーワード được khoanh tròn'),
  'l3d3:q0': listeningFigure('l3d3_p45_1', '161 238 575 280', 'Giấy báo giao hàng vắng nhà (不在連絡票) in trong sách'),
  'l4d2:q0': listeningFigure('l4d2_p55_1', '150 242 591 381', 'Bốn biển báo: 1 大雪のため、欠航となりました。2 この先工事中、迂回願います。3 人身事故の影響でダイヤが乱れています。4 スト決行中のため終日運休します。', true),
  'l4d4:q0': listeningFigure('l4d4_p59_1', '161 266 591 448', 'Giấy báo giao hàng vắng nhà (不在連絡票) in trong sách'),
  'l4d5:q0': listeningFigure('l4d5_p60_1', '226 378 622 531', 'Bảng hướng dẫn các tầng với vị trí 1 đến 4 in trong sách', true),
  'l5d1:q0': listeningFigure('l5d1_p64_1', '274 392 510 308', 'Màn hình máy ATM với các nút 1 đến 4 in trong sách'),
};

const numbered = (lessonId, questions) => listOf(questions).map((question, index) => {
  const figure = FIGURES[`${lessonId}:q${index}`];
  // A figure also stands in for the line that describes it in words ("（値札：…）").
  const shown = figure && { prompt: linesOf(question.prompt).filter((line) => !/^（.*）$/.test(line)).join('\n') };
  return { ...question, _originalIndex: index, figure, shown };
});

/* ---------- Reading ---------- */

/** Day-7 tests hold several problems: [passages, questions] of each one, in printed order. */
const READING_TESTS = {
  r1d7: [[3, 2], [1, 2]],
  r2d7: [[2, 2], [1, 2]],
  r3d7: [[3, 2], [1, 2]],
  r4d7: [[1, 4], [2, 2]],
  r5d7: [[1, 2], [1, 2], [1, 2]],
  r6d7: [[1, 2], [1, 2], [1, 4]],
};

/** On paper these words point across the open page; on screen the target is above or below. */
const PAGE_POINTERS = [
  [/右の?ページ/, '右ページ', 'các bảng ngay bên dưới'],
  [/右の文章/, '右の文章', 'bài đọc ở phần 問題 bên dưới'],
  [/左の文章/, '左の文章', 'bài đọc ngay bên trên'],
  [/左ページの会話に続く/, '左ページの会話', 'hội thoại ở phần 練習 bên trên'],
];

/** { term, place } for text that points to another printed page, else undefined. */
export function pagePointer(text) {
  const found = PAGE_POINTERS.find(([pattern]) => pattern.test(plain(text)));
  return found && { term: found[1], place: found[2] };
}

/** "問題2 次の…選びなさい。（1）" as { label, instruction, title }; a heading without 問題/練習 is all title. */
function headingParts(heading) {
  const [first = '', ...rest] = linesOf(withoutAnswerPage(heading));
  const label = /^(?:\{(?:問題|練習)\|[^{}]+\}|問題|練習)\s*\d?/.exec(first)?.[0] || '';
  const text = first.slice(label.length).trim();
  const end = label ? text.lastIndexOf('。') + 1 : 0;
  return {
    label: plain(label).trim(),
    instruction: text.slice(0, end),
    title: [text.slice(end).trim(), ...rest].filter(Boolean).join('\n'),
  };
}

/** The lesson's lead text. Day-7 tests also keep the 問題 instructions there; those go with their block. */
export function readingIntro(content) {
  return linesOf(withoutAnswerPage(content?.intro)).filter((line) => !headingParts(line).label).join('\n');
}

/** The 練習 question as printed. Weeks 3 and 4 store its conversation as a passage of its own. */
function practiceQuestion(question, storedConversation) {
  const [instruction = '', ...own] = linesOf(withoutAnswerPage(question.prompt));
  const conversation = storedConversation ? linesOf(storedConversation.text).slice(1) : own;
  return { ...question, conversation, shown: { prompt: [instruction.replace(/^\S*練習\S*\s+/, ''), ...conversation].join('\n') } };
}

/**
 * Blocks of { label, instruction, passages, questions }: every question right under the
 * passages it asks about. Other days print the explanation, the 練習 conversation, then the 問題
 * text with its questions. A question about the 左ページ carries that conversation in `leftPage`
 * (empty when the source scan has lost the page).
 */
export function readingBlocks(lessonId, content) {
  const passages = listOf(content?.passages).map((passage, index) => {
    const parts = headingParts(passage?.heading);
    const [first = '', ...rest] = linesOf(passage?.text);
    // Weeks 3 and 4 head the page with a bare 問題 and keep its instruction as the first line.
    const isInstruction = parts.label && !parts.instruction && /なさい。$/.test(plain(withoutAnswerPage(first)));
    return {
      ...parts,
      ...(isInstruction ? { instruction: withoutAnswerPage(first) } : {}),
      text: isInstruction ? rest.join('\n') : String(passage?.text ?? ''),
      figure: FIGURES[`${lessonId}:p${index}`],
    };
  });
  const questions = numbered(lessonId, content?.questions);
  const tasks = Object.fromEntries(linesOf(withoutAnswerPage(content?.intro)).map(headingParts)
    .filter(({ label }) => label).map(({ label, instruction }) => [label, instruction]));
  const toBlock = (blockPassages, blockQuestions, fallbackLabel = '') => {
    const label = blockPassages[0]?.label || fallbackLabel;
    return { label, instruction: blockPassages[0]?.instruction || tasks[label] || '', passages: blockPassages, questions: blockQuestions };
  };

  if (READING_TESTS[lessonId]) {
    return READING_TESTS[lessonId].map(([passageCount, questionCount], index) => toBlock(
      passages.splice(0, passageCount),
      questions.splice(0, questionCount)
        .map((question) => ({ ...question, shown: { prompt: String(question.prompt ?? '').replace(/^\S*問題\S*\s+(?=【)/, '') } })),
      index === 0 ? Object.keys(tasks)[0] : '',
    ));
  }

  const hasPractice = /^(練習|次の会話文)/.test(plain(questions[0]?.prompt));
  const stored = passages[0]?.label === '練習' ? passages.shift() : null;
  const practice = hasPractice ? practiceQuestion(questions.shift(), stored) : null;
  const problem = Math.max(0, passages.findIndex(({ label }) => label === '問題'));
  return [
    toBlock(passages.slice(0, problem), []),
    toBlock([], practice ? [practice] : [], '練習'),
    toBlock(passages.slice(problem), questions.map((question) => (/左ページ/.test(plain(question.prompt))
      ? { ...question, leftPage: practice?.conversation || [] } : question))),
  ].filter((block) => block.passages.length || block.questions.length);
}

/** A passage's lines, with each run of "a | b | c" lines turned into { rows } of a table. */
export function passageParts(text) {
  const lines = linesOf(text);
  const cellsOf = (line = '') => line.split(/\s\|\s|｜/)
    .map((cell) => (plain(cell).trim() === '（空欄）' ? '' : cell.trim().replace(/\s\/\s/g, '\n')));
  const parts = [];
  lines.forEach((line, index) => {
    const cells = cellsOf(line);
    const table = parts.at(-1)?.rows;
    // A ※ remark printed between two rows stays in the table as a full-width row.
    const isRemark = table && /^※/.test(line) && cellsOf(lines[index + 1]).length > 1;
    if (cells.length < 2 && !isRemark) parts.push({ line });
    else if (table) table.push(cells);
    else parts.push({ rows: [cells] });
  });
  for (const part of parts.filter(({ rows }) => rows?.length > 1)) {
    const [head, ...body] = part.rows;
    // The printed header leaves the row-label columns blank; a trailing extra cell is a remark.
    const width = Math.min(...body.map((row) => row.length).filter((length) => length > 1));
    part.rows = [
      [...Array(Math.max(0, width - head.length)).fill(''), ...head],
      ...body.map((row) => (row.length > width ? [...row.slice(0, width - 1), row.slice(width - 1).join('\n')] : row)),
    ];
  }
  return parts;
}

/* ---------- Listening ---------- */

/**
 * How many questions each CD track covers, per printed section; 0 is the worked example.
 * Lessons left out have one question per track after any example tracks.
 */
const LISTENING_SECTIONS = {
  l1d2: { '': [5, 4] },
  l1d3: { '': [5, 5] },
  l1d4: { '': [6, 2, 3] },
  l1d5: { 問題I: [5], 問題II: [5, 5, 5, 5, 5] },
  l2d6: { '': [0, 2] },
  l2d7: { 問題I: [1, 1, 1, 1, 1], 問題II: [1, 1], 問題III: [1, 1], 問題IV: [1, 1], 問題V: [1, 2] },
  l3d5: { 問題I: [1, 1, 1], 問題II: [1, 1, 1], 問題III: [1, 1] },
  l4d5: { 問題I: [1, 1, 1], 問題II: [1, 1, 1], 問題III: [1, 1] },
  l5d1: { 問題I: [1, 1, 1, 1], 問題II: [1, 1, 1, 1, 1], 問題III: [1, 1, 1, 1], 問題IV: [1, 1, 1, 1, 1, 1, 1], 問題V: [1, 1, 2] },
};

/** What to do in each JLPT listening form, from the instructions the book prints above it. */
const LISTENING_FORMS = {
  即時応答: 'Nghe một câu nói rồi chọn câu đáp lại hợp nhất.',
  課題理解: 'Nghe câu hỏi trước, nghe hội thoại, rồi chọn việc cần làm.',
  ポイント理解: 'Nghe câu hỏi, đọc trước các lựa chọn, rồi nghe hội thoại để tìm đúng ý được hỏi.',
  概要理解: 'Nghe hết bài nói trước. Câu hỏi và các lựa chọn chỉ được đọc sau đó.',
  統合理解: 'Nghe một bài dài hơn (nên ghi chú), rồi nghe câu hỏi và chọn đáp án.',
};

/** The form of each printed section, in order. */
const SECTION_FORMS = {
  l2d1: ['即時応答'],
  l2d2: ['課題理解'],
  l2d3: ['ポイント理解'],
  l2d4: ['概要理解'],
  l2d5: ['統合理解'],
  l2d6: ['統合理解'],
  l2d7: ['即時応答', '課題理解', 'ポイント理解', '概要理解', '統合理解'],
  l3d5: ['課題理解', 'ポイント理解', '概要理解'],
  l4d5: ['課題理解', 'ポイント理解', '概要理解'],
  l5d1: ['課題理解', 'ポイント理解', '概要理解', '即時応答', '統合理解'],
};

/** Chapter 1 prints what to do instead of reading it out, one line per CD track. */
const TRACK_TASKS = {
  l1d2: ['Ai là người làm việc này?', 'Chọn câu đúng với nội dung hội thoại.'],
  l1d3: ['Chọn câu đúng với nội dung nghe được.', 'Chọn câu đúng với nội dung hội thoại.'],
  l1d4: ['Câu trả lời của người đàn ông có nghĩa nào?', 'Sau lời người phụ nữ, người đàn ông sẽ nói câu nào?', 'Người đàn ông cảm thấy thế nào?'],
  l1d5: ['Từ nào được phát âm trong audio?', 'Câu nghe được có nghĩa nào?', 'Ai là người làm việc này?', 'Câu nào đúng với nội dung nghe được?', 'Hai người sẽ làm gì?', 'Người đàn ông nghĩ thế nào?'],
};

/** Transcripts the data does not hold, by the page of the answer booklet (別冊) that prints them. */
const BOOKLET_SCRIPT_PAGES = { 'l2d7/問題V/1': 20, 'l2d7/問題V/2': 21, 'l5d1/問題V/3': 54 };

/** The transcript's lines per "section/number"; number 0 holds a section without 番. */
function splitScript(script) {
  const parts = {};
  let section = '';
  let number = 0;
  for (const line of linesOf(script)) {
    const text = plain(line).trim();
    const heading = /^問題\s*([IVX]+)$/.exec(text);
    const item = /^(\d+)番$/.exec(text);
    if (heading) [section, number] = [`問題${heading[1]}`, 0];
    else if (item) number = Number(item[1]);
    else (parts[`${section}/${number}`] ||= []).push(line);
  }
  return parts;
}

/** A listening prompt without the section and number its block already shows. */
const PROMPT_NUMBER = /^(?:(?:\{問題\|[^{}]+\}|問題)[IVX]+\s*)?(?:\d+(?:\{番\|[^{}]+\}|番)|\d+(?=\s|$))\s*/;

/** What to print for a question whose stored prompt or options are bare numbers. */
function shownListening(question, mark) {
  const lines = linesOf(question.prompt);
  let options = listOf(question.options).map((option, index) => (/chỉ có trong audio/.test(option) ? String(index + 1) : String(option)));
  let prompt = String(question.prompt ?? '').replace(PROMPT_NUMBER, '');
  if (lines.length > 1 && lines.length === options.length && lines.every((line, index) => line.startsWith(`${index + 1} `))) {
    // The statements to choose from were stored in the prompt, the options only as their numbers.
    options = lines;
    prompt = '';
  } else if (plain(prompt) === plain(options[0]).replace(/^1\s+/, '') || /^CDを聞いて/.test(plain(prompt))) {
    prompt = '';
  }
  options = numberedChoices(options, question.prompt);
  return { prompt: /^質問/.test(plain(prompt)) ? prompt : [mark, prompt].filter(Boolean).join(' '), options };
}

/**
 * The book numbers its printed choices 1–4 ("1 新館の本の売り場"); most listening options were
 * stored without the number. Choices the book prints as a list inside the sentence to circle
 * ("（男の人 女の人 森さん）が教えます。") have no numbers, and bare-number options are the numbers.
 */
export function numberedChoices(options, prompt = '') {
  const texts = options.map((option) => plain(option).trim());
  if (texts.length < 2 || texts.some((text) => /^(?:\d+(?:[\s.．]|$)|[①-⑳])/.test(text))) return options;
  if (plain(prompt).replace(/\s+/g, ' ').includes(`(${texts.join(' ')})`)) return options;
  return options.map((option, index) => `${index + 1} ${option}`);
}


/** Blocks of one CD track each: { title, label, task, track, questions, transcript, scriptPage }. */
export function listeningBlocks(lessonId, content) {
  const questions = numbered(lessonId, content?.questions);
  const tracks = [...listOf(content?.audioTracks)];
  const trackTasks = [...(TRACK_TASKS[lessonId] || [])];
  const script = splitScript(content?.script);
  const sections = LISTENING_SECTIONS[lessonId]
    || { '': [...Array(Math.max(0, tracks.length - questions.length)).fill(0), ...questions.map(() => 1)] };
  return Object.entries(sections).flatMap(([section, counts], sectionIndex) => {
    const form = SECTION_FORMS[lessonId]?.[sectionIndex] || '';
    const isNumbered = counts.filter(Boolean).length > 1;
    let number = 0;
    return counts.map((count, position) => {
      if (count) number += 1;
      return {
        title: position === 0 ? [section, form].filter(Boolean).join(' · ') : '',
        form: position === 0 ? LISTENING_FORMS[form] || '' : '',
        label: !count ? '例' : isNumbered ? `${number}番` : '',
        task: count ? trackTasks.shift() || '' : '',
        track: tracks.shift() || null,
        questions: questions.splice(0, count)
          .map((question, index) => ({ ...question, shown: shownListening(question, count > 1 ? '①②③④⑤⑥'[index] : '') })),
        transcript: count ? script[`${section}/${number}`] || script[`${section}/0`] || [] : null,
        scriptPage: count ? BOOKLET_SCRIPT_PAGES[`${lessonId}/${section}/${number}`] || null : null,
      };
    });
  });
}

/** One stored question laid out as its lesson shows it, with the CD track it needs (null if unknown). */
export function bookQuestion(lessonId, content, index) {
  if (!/^[rl]/.test(lessonId)) return content?.practice?.[index] ? { question: content.practice[index], track: null } : null;
  const blocks = lessonId.startsWith('r') ? readingBlocks(lessonId, content) : listeningBlocks(lessonId, content);
  for (const { questions, track } of blocks) {
    const question = questions.find((entry) => entry._originalIndex === index);
    if (question) return { question, track: track || null };
  }
  return null;
}
