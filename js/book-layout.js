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
function readingFigure(page, crops, alt, isChoices = false, hides = []) {
  const strips = STRIP_TOPS.slice(0, -1)
    .map((y, index) => ({ file: `reading/${page}_${index + 1}.webp`, y, width: 1576, height: STRIP_TOPS[index + 1] - y }));
  return {
    alt,
    isChoices,
    // Lines that only spell out what the cropped picture already prints (chart captions).
    hides,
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
  'r5d4:p0': readingFigure('r5d3_p83', ['165 547 440 368', '649 547 645 180'],
    'Hai biểu đồ cột A, B, C (trái: Bが最も高い, Aが最も低い; phải: Aが最も高い, Bが最も低い) và hai biểu đồ dải (A 70% B 20%: Aが7割、Bが2割; A 20% B 70%: Aが2割、Bが7割)',
    false, ['Bが最も高い', 'Aが最も低い', 'Aが最も高い', 'Bが最も低い', 'A 70% B 20%', 'A 20% B 70%']),
  'r5d4:q1': readingFigure('r5d4_p84', ['90 1145 1365 985'], 'Bốn biểu đồ đánh số 1 đến 4 in trong sách', true),
  'r5d5:p1': readingFigure('r5d5_p86', ['990 222 378 382'], 'Biểu đồ tròn: 発火源がライター 17,160件 (53%), その他 14,948件 (47%)',
    false, ['円グラフ：', 'その他 14,948件']),
  'r6d2:p0': readingFigure('r6d1_p97', ['150 540 435 370'], 'Trang mẫu có từ キーワード được khoanh tròn'),
  'l3d3:q0': listeningFigure('l3d3_p45_1', '161 238 575 280', 'Giấy báo vắng nhà (不在連絡票): お届け日時 10月2日 19:05, 伝票番号 1212-3344-5656; tổng đài nhận giao lại tự động 24 giờ 0120-12-34XX; nhập ngày bằng 4 chữ số (ví dụ 4月1日→0401); chọn khung giờ bằng 1 chữ số: 希望なし→0, 午前中→1, 12～15時→2, 15～18時→3, 18～21時→4'),
  'l4d2:q0': listeningFigure('l4d2_p55_1', '150 242 591 381', 'Bốn biển báo đánh số: 1 大雪のため、欠航となりました; 2 この先工事中、迂回願います; 3 人身事故の影響でダイヤが乱れています; 4 スト決行中のため終日運休します', true),
  'l4d4:q0': listeningFigure('l4d4_p59_1', '161 266 591 448', 'Giấy báo vắng nhà (不在連絡票) gửi イー・ヒョンドン様: đã đánh dấu お届けに参りましたがご不在でした; お届け日 8月20日 20:01; 伝票番号 5768-4231; hàng của (株)丸山食品; 種別 đánh dấu 代金引換; 品名 đánh dấu 食品; 配達担当者 ヨシダ'),
  'l4d5:q0': listeningFigure('l4d5_p60_1', '226 378 622 531', 'Bảng hướng dẫn các tầng (ご案内): 10階 レストラン街, 9階 書籍／文具, 8階 スポーツ／アウトドア, 7階 家具／台所用品, 6階 紳士服, 5階 子供服／おもちゃ, 4階 婦人服, 3階 鞄／靴, 2階 化粧品, 1階 アクセサリー／ギフトコーナー. Nhãn 1 nối 7階 và 5階; nhãn 2 chỉ 5階; nhãn 3 nối 家具／台所用品 (7階) và アクセサリー／ギフトコーナー (1階); nhãn 4 nối 家具／台所用品, 子供服／おもちゃ và アクセサリー／ギフトコーナー', true),
  'l5d1:q0': listeningFigure('l5d1_p64_1', '274 392 510 308', 'Màn hình máy ATM: いらっしゃいませ, ご希望のボタンを押してください。 Sáu nút: お預け入れ (nhãn 1), お引き出し (nhãn 2), お振り替え (nhãn 3), お振り込み, 通帳記入, 残高照会 (nhãn 4)'),
};

const isHidden = (figure, line) => listOf(figure?.hides).some((start) => plain(line).trim().startsWith(start));

/** The passage without the lines its figure already shows (the stored text keeps them). */
export function withoutFigureLines(text, figure) {
  if (!listOf(figure?.hides).length) return text;
  return linesOf(text).filter((line) => !isHidden(figure, line)).join('\n');
}

/**
 * The passage split where its figure stands: a figure that replaces caption lines goes where
 * those lines were printed ({ before, after }); any other figure goes above the text.
 */
export function aroundFigure(text, figure) {
  const lines = linesOf(text);
  const at = listOf(figure?.hides).length ? lines.findIndex((line) => isHidden(figure, line)) : -1;
  if (at < 0) return { before: '', after: withoutFigureLines(text, figure) };
  return {
    before: lines.slice(0, at).join('\n'),
    after: lines.slice(at).filter((line) => !isHidden(figure, line)).join('\n'),
  };
}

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
  [/左のように/, '左のように', 'sơ đồ bố cục ngay bên trên'],
  [/左ページの会話に続く/, '左ページの会話', 'hội thoại ở phần 練習 bên trên'],
  [/右の値札/, '右の値札', 'hình thẻ giá ngay bên dưới câu hỏi', 'in ở bên phải câu hỏi'],
];

/**
 * Printed pages the source scans lost, by lesson: the page that held the 練習 conversation its
 * 問題 questions refer to as 左ページ. r1d3: the PDF jumps from printed p.15 to p.17.
 */
const MISSING_PRACTICE_PAGES = { r1d3: 16 };

/** The printed page number of a lesson's lost 練習 page, else null. */
export function missingPracticePage(lessonId) {
  return MISSING_PRACTICE_PAGES[lessonId] || null;
}

/** { term, place, paper } for text that points elsewhere on the printed spread, else undefined. */
export function pagePointer(text) {
  const found = PAGE_POINTERS.find(([pattern]) => pattern.test(plain(text)));
  return found && { term: found[1], place: found[2], paper: found[3] || 'nằm ở trang kế bên' };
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

/**
 * The reading unit's motto is the book's Japanese line followed by its English
 * one ("家賃は…考えよう You should include…"). Marked up as one lang="ja"
 * paragraph, the English was set in the Japanese face; split it into its own
 * "EN ·" line like every other English gloss (COPY_GLOSSARY).
 */
export function splitBilingualIntro(text) {
  const [first = '', ...rest] = String(text || '').split('\n');
  const match = first.match(/^(.*?[^\x00-\x7F].*?)\s+((?:Let's|[A-Z][a-z]+)\s.*)$/);
  return match
    ? { ja: match[1].trim(), en: match[2].trim(), rest: rest.join('\n') }
    : { ja: first, en: '', rest: rest.join('\n') };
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
      layout: passageLayout(lessonId, index),
      storedIndex: index,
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
  // A passage of nothing but an asterisk note whose mark is in the 練習 conversation (r1d6) is that
  // conversation's footnote: it goes under the conversation instead of after the 問題 texts.
  if (practice) {
    for (let index = passages.length - 1; index >= 0; index -= 1) {
      const { title, label, text } = passages[index];
      const lines = linesOf(text);
      if (title || label || !lines.length || !lines.every((line) => STAR_NOTE.test(plain(line).trim()))) continue;
      const placed = withNotesByMarks([...practice.conversation, ...lines]);
      if (placed.at(-1) === lines.at(-1) && !practice.conversation.some((line) => /[*＊]/.test(plain(line)))) continue;
      practice.conversation = placed;
      practice.shown = { prompt: [linesOf(practice.shown.prompt)[0], ...placed].join('\n') };
      practice.notesFrom = [...listOf(practice.notesFrom), passages[index].storedIndex];
      passages.splice(index, 1);
    }
  }
  // Footnotes stored as a passage of their own (r2d1) belong to the passage above them, where
  // passageSegments sets each asterisk note under the line that carries its mark.
  for (let index = passages.length - 1; index > 0; index -= 1) {
    const { title, label, text } = passages[index];
    const lines = linesOf(text);
    const isNote = (line) => STAR_NOTE.test(plain(line).trim()) || /^[（(]注\d*[）)]/.test(plain(line).trim());
    if (title || label || !lines.length || !lines.every(isNote) || passages[index - 1].figure) continue;
    passages[index - 1] = {
      ...passages[index - 1],
      text: `${passages[index - 1].text}\n${text}`,
      notesFrom: [...listOf(passages[index - 1].notesFrom), passages[index].storedIndex, ...listOf(passages[index].notesFrom)],
    };
    passages.splice(index, 1);
  }
  const problem = Math.max(0, passages.findIndex(({ label }) => label === '問題'));
  return [
    toBlock(passages.slice(0, problem), []),
    toBlock([], practice ? [practice] : [], '練習'),
    toBlock(passages.slice(problem), questions.map((question) => (/左ページ/.test(plain(question.prompt))
      ? { ...question, leftPage: practice?.conversation || [] } : question))),
  ].filter((block) => block.passages.length || block.questions.length);
}

/* ---------- Intro boxes: diagrams, cartoon speech, the text inside a sample picture ---------- */

/**
 * What the week-5/6 intro boxes print beside their text, by passage ("lesson:pN"):
 * - characters: lines spoken by the book's cartoon characters in speech bubbles;
 * - structure: the box is a diagram of the article's parts ("第1段落：…", "結論①：…"), with
 *   `group` for a bracket the book draws over several rows;
 * - pictureText: how many first lines only spell out the text printed inside the sample picture.
 */
const PASSAGE_LAYOUTS = {
  'r5d6:p0': { characters: ['ボクは『総まとめ』で勉強してるよ。', 'このページは「書評」っていうタイトルだよ！'] },
  // The page that prints this box is not among the source scans; the line sits where the other
  // intro pages print their character's speech bubble, so it is shown as one.
  'r6d1:p0': { characters: ['切らないと食べにくい。'] },
  'r6d2:p0': { pictureText: 6 },
  'r6d3:p0': { structure: true, characters: ['ボクが言いたいことは…', 'あなたのことなんか聞いてない！'] },
  'r6d4:p0': { structure: true, characters: ['結論の部分と説明の部分を区別して読めば難しくありません。', 'その区別ができないボクはどうするの？'] },
  'r6d5:p0': { structure: true, characters: ['これ何？'] },
  'r6d6:p0': {
    structure: true,
    group: { first: '第2段落', last: '第5段落', label: '（第2～第5段落 ＝ 話）', name: '話' },
    characters: ['全体の構成がわかったら、問いを先に読むと効果的です。'],
  },
};

/** The layout notes of one passage, or undefined. */
export function passageLayout(lessonId, passageIndex) {
  return PASSAGE_LAYOUTS[`${lessonId}:p${passageIndex}`];
}

const CIRCLED = /^[①-⑳]/;
// "第1段落：…" — a label of a few characters, then the full-width colon.
const STRUCTURE_ROW = /^([^：:]{1,12})：\s*(.*)$/;

/** Where the visible character at `count` starts in a line with {base|reading} markup; -1 past the end. */
function markupIndex(line, count) {
  let visible = 0;
  for (const token of String(line).matchAll(/\{([^{}|]+)\|[^{}]+\}|[\s\S]/g)) {
    if (visible === count) return token.index;
    visible += token[1] ? token[1].length : 1;
  }
  return visible === count ? String(line).length : -1;
}

/** The label and text of a "label：text" line, furigana kept on both sides. */
function splitStructureRow(line) {
  const match = STRUCTURE_ROW.exec(plain(line));
  const cut = match ? markupIndex(line, match[1].length) : -1;
  if (cut < 0) return null;
  return { label: line.slice(0, cut).trim(), text: line.slice(cut).replace(/^[：:]\s*/, '').trim() };
}

/**
 * A passage as the segments it is printed in: { type: 'text', text } for ordinary lines (tables
 * included), 'tip' for a ★ remark with its English, 'choices' for a run of short ①②③ items,
 * 'structure' ({ rows, flow, group }) for a diagram, 'characters' for cartoon speech and
 * 'picture' for the lines that only transcribe a sample picture.
 */
// A footnote keyed by asterisks: "* …", "＊＊ …".
const STAR_NOTE = /^([*＊]{1,3})\s*(?=\S)/;
const starsOf = (value) => value.replace(/＊/g, '*');

/**
 * Lines with each asterisk footnote moved up to just after the line that carries its mark
 * (the book prints them under the whole page, which on a phone is screens away).
 */
export function withNotesByMarks(lines) {
  const body = [...lines];
  const notes = body.filter((line) => STAR_NOTE.test(plain(line).trim()));
  for (const note of notes) {
    const mark = starsOf(STAR_NOTE.exec(plain(note).trim())[1]);
    const without = body.filter((line) => line !== note);
    const marked = (line) => {
      const shown = starsOf(plain(line));
      if (STAR_NOTE.test(plain(line).trim())) return false;
      // The exact mark, not part of a longer run of asterisks.
      return new RegExp(`(^|[^*])${mark.replace(/\*/g, '\\*')}(?!\\*)`).test(shown);
    };
    const at = without.findIndex(marked);
    if (at < 0) continue;
    without.splice(at + 1, 0, note);
    body.splice(0, body.length, ...without);
  }
  return body;
}

export function passageSegments(text, layout = {}) {
  const lines = withNotesByMarks(linesOf(text));
  const characters = new Set(listOf(layout?.characters));
  const segments = [];
  const push = (type, line) => {
    const last = segments.at(-1);
    if (last?.type === type && type !== 'structure') last.lines.push(line);
    else segments.push({ type, lines: [line] });
  };
  const pictureCount = Number(layout?.pictureText) || 0;
  lines.forEach((line, index) => {
    const shown = plain(line).trim();
    if (index < pictureCount) return push('picture', line);
    if (characters.has(shown)) return push('characters', line);
    if (layout?.structure && (shown === '↓' || STRUCTURE_ROW.test(shown)) && !/^[（(]注/.test(shown)) {
      let last = segments.at(-1);
      if (last?.type !== 'structure') {
        last = { type: 'structure', rows: [], flow: false, group: null };
        segments.push(last);
      }
      if (shown === '↓') { last.flow = true; return undefined; }
      const row = splitStructureRow(line);
      const group = layout.group;
      const at = group ? plain(row.text).indexOf(group.label) : -1;
      if (at >= 0) {
        // The bracket's label was read into the row beside it; it belongs to the bracket.
        row.text = row.text.slice(0, markupIndex(row.text, at)).trim();
        last.group = group;
      }
      last.rows.push(row);
      return undefined;
    }
    if (STAR_NOTE.test(shown)) return push('note', line);
    // A ★ remark, any Japanese line that goes with it, and the English that translates them.
    const previous = segments.at(-1);
    const english = (value) => /[A-Za-z]/.test(value) && !/[\u3040-\u30ff\u3400-\u9fff]/.test(value);
    const tipOpen = previous?.type === 'tip' && (english(shown) || !previous.lines.some((entry) => english(plain(entry))));
    const englishAhead = lines.slice(index + 1).find((next) => !CIRCLED.test(plain(next)));
    if (/^★/.test(shown) || (tipOpen && (english(shown) || english(plain(englishAhead || ''))))) return push('tip', line);
    if (CIRCLED.test(shown) && shown.length <= 20 && !/。/.test(shown)) return push('choices', line);
    return push('text', line);
  });
  // A lone ①… line is ordinary text; only a run of three or more reads as a list of choices.
  for (const segment of segments) {
    if (segment.type === 'choices' && segment.lines.length < 3) segment.type = 'text';
    if (segment.type === 'structure' && segment.group) {
      const names = segment.rows.map((row) => plain(row.label).trim());
      const from = names.indexOf(segment.group.first);
      const to = names.indexOf(segment.group.last);
      segment.rows.forEach((row, index) => { row.grouped = from >= 0 && index >= from && index <= to; });
    }
  }
  // Merge text that a demoted list split in two.
  return segments.reduce((merged, segment) => {
    const last = merged.at(-1);
    if (segment.type === 'text' && last?.type === 'text') last.lines.push(...segment.lines);
    else merged.push(segment);
    return merged;
  }, []).map((segment) => (segment.type === 'structure' ? segment : { type: segment.type, text: segment.lines.join('\n'), lines: segment.lines }));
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

/** A passage title that is a whole sentence ("例えばこんなふうに…。") leads into the examples; it is not a heading. */
export function isLeadSentence(title) {
  const text = plain(title).trim();
  return !/[\n]/.test(text) && /。$/.test(text) && !/^(?:問題|練習)/.test(text);
}

// An English gloss line: Latin letters and punctuation only, no kana or kanji.
const isEnglishLine = (line) => /[A-Za-z]/.test(line) && !/[\u3040-\u30ff\u3400-\u9fff]/.test(plain(line));

/**
 * Worked examples printed one after another, each a Japanese headline, its rewording and
 * an English gloss: [{ headline: string[], lines: string[], english: string }], or null
 * when the passage is not a run of such examples (every group must end in English).
 */
export function exampleGroups(text) {
  const groups = [];
  let current = [];
  for (const line of linesOf(text)) {
    current.push(line);
    if (isEnglishLine(line)) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length || groups.length < 2 || groups.some((group) => group.length < 3)) return null;
  if (groups.some((group) => group.slice(0, -1).some(isEnglishLine))) return null;
  // Tables, bullet lists (◆…) and notes keep their own layout.
  if (groups.some((group) => group.some((line) => /\s\|\s|｜|^[◆◇★■□●※＊*]/.test(plain(line))))) return null;
  return groups.map((group) => ({
    headline: group.slice(0, -2),
    lines: [group.at(-2)],
    english: group.at(-1),
  }));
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

/**
 * Chapter 1 prints what to do instead of reading it out, one line per CD track:
 * { ja, vi } with the book's own Japanese (as printed, with its furigana) and a Vietnamese gloss.
 * l1d5 4番 and 5番 sit on a page the source scans do not hold, so only the gloss is known.
 * l1d1's stored prompts already carry their printed instructions.
 */
const TRACK_TASKS = {
  l1d2: [
    { ja: 'だれがしますか。{正|ただ}しいものを{選|えら}んでください。', vi: 'Ai là người làm việc này?' },
    { ja: '{会話|かいわ}の{内容|ないよう}と{合|あ}うものを{選|えら}んでください。', vi: 'Chọn câu đúng với nội dung hội thoại.' },
  ],
  l1d3: [
    { ja: '{内容|ないよう}の{正|ただ}しいほうを{選|えら}んでください。', vi: 'Chọn câu đúng với nội dung nghe được.' },
    { ja: '{会話|かいわ}の{内容|ないよう}と{合|あ}うものを{選|えら}んでください。', vi: 'Chọn câu đúng với nội dung hội thoại.' },
  ],
  l1d4: [
    { ja: '{男|おとこ}の{人|ひと}の{答|こた}えはどちらの{意味|いみ}ですか。{正|ただ}しいほうを{選|えら}んでください。', vi: 'Câu trả lời của người đàn ông có nghĩa nào?' },
    { ja: '{男|おとこ}の{人|ひと}と{女|おんな}の{人|ひと}が{話|はな}しています。{女|おんな}の{人|ひと}のあとに{男|おとこ}の{人|ひと}が{言|い}うのはどちらですか。{正|ただ}しいほうを{選|えら}んでください。', vi: 'Sau lời người phụ nữ, người đàn ông sẽ nói câu nào?' },
    { ja: '{男|おとこ}の{人|ひと}の{気持|きも}ちはどちらですか。{正|ただ}しいほうを{選|えら}んでください。', vi: 'Người đàn ông cảm thấy thế nào?' },
  ],
  l1d5: [
    { ja: '', vi: 'Từ nào được phát âm trong audio?' },
    { ja: 'どちらの{意味|いみ}ですか。', vi: 'Câu nghe được có nghĩa nào?' },
    { ja: 'だれがしますか。', vi: 'Ai là người làm việc này?' },
    { ja: '{内容|ないよう}と{合|あ}っているのはどちらですか。', vi: 'Câu nào đúng với nội dung nghe được?' },
    { ja: '', vi: 'Hai người sẽ làm gì?' },
    { ja: '', vi: 'Người đàn ông nghĩ thế nào?' },
  ],
};

const CH1_PRACTICE = 'CDを{聞|き}いてください。';
const CH34_PRACTICE = 'CDを{聞|き}いて、{質問|しつもん}の{答|こた}えとして{最|もっと}もよいものを{一|ひと}つ{選|えら}んでください。';
/**
 * The instruction printed under a section's heading, per section (in LISTENING_SECTIONS order).
 * Day pages of chapters 1, 3 and 4 head their exercises with a れんしゅう box instead of 問題.
 */
const SECTION_INSTRUCTIONS = {
  l1d1: CH1_PRACTICE,
  l1d2: CH1_PRACTICE,
  l1d3: CH1_PRACTICE,
  l1d4: CH1_PRACTICE,
  l1d5: [
    'CDを{聞|き}いてください。{発音|はつおん}したのはどれですか、1～4の{中|なか}から{正|ただ}しいものを{一|ひと}つ{選|えら}んでください。',
    'CDを{聞|き}いて、{正|ただ}しいほうを{選|えら}んでください。',
  ],
  l3d1: CH34_PRACTICE,
  l3d2: CH34_PRACTICE,
  l3d3: CH34_PRACTICE,
  l3d4: CH34_PRACTICE,
  l4d1: CH34_PRACTICE,
  l4d2: CH34_PRACTICE,
  l4d3: CH34_PRACTICE,
  l4d4: CH34_PRACTICE,
};
const PRACTICE_TITLE = 'れんしゅう';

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


/**
 * The worked example (例をやってみよう) printed on chapter 2's day pages, one entry per example CD
 * track: the step it goes with, the choices printed for it, and the script and answer the page
 * prints under "スクリプトを読みながら確認しましょう" (none of which the stored script holds).
 */
const WORKED_EXAMPLES = {
  l2d1: [{
    label: '例',
    step: '{最初|さいしょ}の{文|ぶん}を{注意|ちゅうい}して{聞|き}いて、そのあと、それに{対|たい}する3つの{返事|へんじ}の{中|なか}から、{最|もっと}もよいものを{一|ひと}つ{選|えら}んでください。',
    script: [
      'その{仕事|しごと}、{引|ひ}き{受|う}けないほうがいいんじゃないの？',
      '1　そうだよね、やっぱり{引|ひ}き{受|う}けたほうがいいよね。',
      '2　うん、でも、もう{引|ひ}き{受|う}けちゃったんだよ。',
      '3　いや、どうしても{引|ひ}き{受|う}けることはできないよ。',
    ],
    answer: '{答|こた}えは2{番|ばん}です。',
    notes: ['{引|ひ}き{受|う}ける：to take (a job)'],
  }],
  l2d3: [{
    label: '例 ①',
    step: '{最初|さいしょ}の{説明|せつめい}と{質問|しつもん}を{聞|き}いたあと、{選択肢|せんたくし}をじっくり{読|よ}みましょう。',
    choices: ['1　{味|あじ}が{気|き}に{入|い}っているから', '2　{店員|てんいん}がかわいいから', '3　{栄養|えいよう}のある{野菜|やさい}を{使|つか}っているから', '4　{量|りょう}が{多|おお}いから'],
  }, {
    label: '例 ②',
    step: '{話|はなし}を{聞|き}いて、{選択肢|せんたくし}の{中|なか}から{質問|しつもん}の{答|こた}えとして{最|もっと}もよいものを{一|ひと}つ{選|えら}んでください。',
    script: [
      '{昼休|ひるやす}みのあと、{男|おとこ}の{人|ひと}と{女|おんな}の{人|ひと}が{話|はな}しています。{男|おとこ}の{人|ひと}は、どうしてまた{同|おな}じラーメン{屋|や}に{行|い}きましたか。',
      '{男|おとこ}：{今日|きょう}、またいつものラーメン{屋|や}へ{行|い}ったんだ。',
      '{女|おんな}：えっ？　{昨日|きのう}{行|い}って、もう{二度|にど}と{行|い}かないって{怒|おこ}ってたじゃない。',
      '{男|おとこ}：そう、あそこの{店員|てんいん}の{女|おんな}の{子|こ}、かわいいんだけど、{態度|たいど}がなってなくてね…。',
      '{女|おんな}：{私|わたし}も{行|い}ったことあるけど、{味|あじ}だって、{値段|ねだん}だって{普通|ふつう}じゃない？',
      '{男|おとこ}：うーん、おれにとっては、{味|あじ}より{何|なに}より、あの{量|りょう}が{魅力|みりょく}なんだよね。{大食|おおぐ}いだから…。',
      '{女|おんな}：まあ、{野菜|やさい}が{多|おお}いところは{体|からだ}にはいいかも。',
      '{男|おとこ}の{人|ひと}はどうしてまた{同|おな}じラーメン{屋|や}に{行|い}きましたか。',
    ],
    answer: '{答|こた}えは4{番|ばん}です。',
    notes: ['{態度|たいど}がなってない＝{態度|たいど}が{悪|わる}い', '{量|りょう}が{魅力|みりょく}＝{量|りょう}が{多|おお}いのが{気|き}に{入|い}っている'],
  }],
};

/** Blocks of one CD track each: { title, label, task, track, questions, transcript, scriptPage, example }. */
export function listeningBlocks(lessonId, content) {
  const questions = numbered(lessonId, content?.questions);
  const tracks = [...listOf(content?.audioTracks)];
  const trackTasks = [...(TRACK_TASKS[lessonId] || [])];
  const instructions = SECTION_INSTRUCTIONS[lessonId];
  const script = splitScript(content?.script);
  const sections = LISTENING_SECTIONS[lessonId]
    || { '': [...Array(Math.max(0, tracks.length - questions.length)).fill(0), ...questions.map(() => 1)] };
  const examples = [...(WORKED_EXAMPLES[lessonId] || [])];
  return Object.entries(sections).flatMap(([section, counts], sectionIndex) => {
    const form = SECTION_FORMS[lessonId]?.[sectionIndex] || '';
    const isNumbered = counts.filter(Boolean).length > 1;
    let number = 0;
    const instruction = Array.isArray(instructions) ? instructions[sectionIndex] || '' : instructions || '';
    // A day page with no 問題 sections prints its exercises under れんしゅう.
    const heading = section || form || !instructions ? [section, form].filter(Boolean).join(' · ') : PRACTICE_TITLE;
    return counts.map((count, position) => {
      if (count) number += 1;
      const task = count ? trackTasks.shift() || null : null;
      const example = count ? null : examples.shift() || null;
      return {
        example,
        title: position === 0 ? heading : '',
        instruction: position === 0 ? instruction : '',
        form: position === 0 ? LISTENING_FORMS[form] || '' : '',
        label: !count ? example?.label || '例' : isNumbered ? `${number}番` : '',
        task: task?.vi || '',
        taskJa: task?.ja || '',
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
