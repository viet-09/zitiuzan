// Producer for v61 answer explanations: deterministic, honest matching of a book
// question to knowledge already in the book (or a clearly-labelled locator).
// Spec: docs/V61_SPEC.md §4.3/§5 — authored first, then derived, then an honest
// fallback (null here; the caller renders "Chưa có giải thích sẵn"). No AI, no fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { explainBookQuestion } from '../js/answer-explanation-producer.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const load = (name) => JSON.parse(fs.readFileSync(path.join(root, 'data/book', `${name}.json`), 'utf8'));

const vocab = (words, vietnamese) => ({
  sections: [{ heading: '', words }],
  ...(vietnamese ? { vietnamese } : {}),
});
const q = (prompt, options, answerIndex, extra = {}) => ({
  prompt,
  options,
  answerIndex,
  answerSource: 'book-key',
  ...extra,
});

/* ---------- authored / unverified / honest null ---------- */

test('producer: authored explanation wins, including ○/× corrections', () => {
  const content = { patterns: [{ form: '検査したところ', connection: 'Vた ところ', examples: [] }] };
  const out = explainBookQuestion({
    categoryId: 'grammar',
    lessonId: 'g3d4',
    questionIndex: 0,
    content,
    question: q('これから電車に乗ったところです。()', ['○', '×'], 1, { explanation: '乗った→乗る' }),
  });
  assert.deepEqual(
    { source: out.source, tier: out.tier, explanation: out.explanation },
    { source: 'authored', tier: 'authored', explanation: '乗った→乗る' },
  );
});

test('producer: unverified answers and unanswerable questions are never explained', () => {
  const content = vocab([{ jp: '家賃', reading: 'やちん' }], ['tiền thuê nhà']);
  const base = { categoryId: 'vocabulary', lessonId: 'v1d7', questionIndex: 0, content };
  assert.equal(
    explainBookQuestion({
      ...base,
      question: { ...q('（　）を払う。', ['家賃', '礼金'], 0), answerSource: 'unverified' },
    }),
    null,
  );
  assert.equal(explainBookQuestion({ ...base, question: q('（　）を払う。', ['家賃', '礼金'], -1) }), null);
  assert.equal(explainBookQuestion({}), null);
  assert.equal(explainBookQuestion({ ...base, question: null }), null);
  // A ○/× with no authored note must not pretend the printed (wrong) sentence is the rule.
  assert.equal(
    explainBookQuestion({
      categoryId: 'grammar',
      lessonId: 'g3d4',
      content: { patterns: [{ form: '仕事どころではない', connection: 'Nどころではない' }] },
      question: q('花見のどころではなかった。()', ['○', '×'], 1),
    }),
    null,
  );
});

/* ---------- knowledge matching: exact, stem, guards ---------- */

test('producer: exact vocab match carries reading, Vietnamese gloss and the FSRS item id', () => {
  const content = vocab(
    [
      { jp: '礼金', reading: 'れいきん' },
      { jp: '家賃', reading: 'やちん' },
    ],
    ['tiền lễ\n★ không hoàn lại', 'tiền thuê nhà\n★ trả hằng tháng'],
  );
  const out = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v1d1',
    questionIndex: 0,
    content,
    question: q('① 毎月（　）を払います。', ['a. 礼金', 'b. {家賃|やちん}'], 1),
  });
  assert.equal(out.source, 'derived');
  assert.equal(out.tier, 'exact');
  assert.equal(out.knowledge.type, 'vocabulary');
  assert.equal(out.knowledge.title, '家賃');
  assert.equal(out.knowledge.reading, 'やちん');
  assert.match(out.knowledge.meaningVi, /^tiền thuê nhà/);
  assert.match(out.knowledge.id, /^v1d1:f:word:[0-9a-z]+$/);
});

test('producer: getVietnamese(index, lessonId) and embedded arrays both work', () => {
  const content = vocab([{ jp: '家賃', reading: 'やちん' }]);
  const seen = [];
  const out = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v1d1',
    content,
    getVietnamese: (index, lessonId) => {
      seen.push([index, lessonId]);
      return index === 0 ? 'tiền thuê nhà' : '';
    },
    question: q('（　）を払う。', ['家賃', '礼金'], 0),
  });
  assert.equal(out.knowledge.meaningVi, 'tiền thuê nhà');
  assert.deepEqual(seen[0], [0, 'v1d1']);
});

test('producer: kanji word gloss is the flattened kanji-words gloss, not the card gloss', () => {
  const content = {
    kanji: [
      {
        char: '禁',
        on: 'キン',
        kun: '',
        words: [
          { jp: '禁止', reading: 'きんし' },
          { jp: '禁煙', reading: 'きんえん' },
        ],
      },
      { char: '静', on: 'セイ', kun: 'しず・か', words: [{ jp: '静か(な)', reading: 'しずか' }] },
    ],
    vietnamese: ['cấm (thẻ)', 'yên tĩnh (thẻ)'],
    kanjiWordVietnamese: ['cấm đoán', 'cấm hút thuốc', 'yên tĩnh'],
  };
  const out = explainBookQuestion({
    categoryId: 'kanji',
    lessonId: 'k1d1',
    content,
    question: q('ここはです。', ['きんねん', 'きんえん'], 1),
  });
  assert.equal(out.tier, 'exact');
  assert.equal(out.knowledge.title, '禁煙');
  assert.equal(out.knowledge.meaningVi, 'cấm hút thuốc');
  // A bare single-kanji answer falls back to the card itself, with the card gloss.
  const card = explainBookQuestion({
    categoryId: 'kanji',
    lessonId: 'k1d1',
    content,
    question: q('図書館では（　）かにしてください。', ['静', '清'], 0),
  });
  assert.ok(['静', '静か(な)'].includes(card.knowledge.title));
  assert.match(card.knowledge.meaningVi, /yên tĩnh/);
});

test('producer: normalization folds furigana, katakana, labels, NFKC and punctuation', () => {
  const content = vocab(
    [
      { jp: 'チラシ／びら', reading: 'チラシ／びら' },
      { jp: '築10年', reading: 'ちくじゅうねん' },
    ],
    ['tờ rơi', 'xây được 10 năm'],
  );
  const kana = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v1d1',
    content,
    question: q('（　）が入っていた。', ['１．ちらし', '2. びん'], 0),
  });
  assert.equal(kana.knowledge.title, 'チラシ／びら');
  // Digit runs are slots: 築20年 in the question is the book's 築10年 item.
  const digits = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v1d1',
    content,
    question: q('私は（ ）20年の一軒家に住んでいる。', ['経', '築'], 1),
  });
  assert.equal(digits.knowledge.title, '築10年');
});

test('producer: conjugated correct answer matches its dictionary form as stem, uniquely', () => {
  const content = vocab(
    [
      { jp: '汗をかく', reading: 'あせをかく' },
      { jp: '汗', reading: 'あせ' },
      { jp: '捕まる', reading: 'つかまる' },
    ],
    ['đổ mồ hôi', 'mồ hôi', 'bị bắt'],
  );
  const out = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v1d2',
    content,
    question: q('熱が出て汗を（ ）ので、着替えた。', ['こいだ', 'かいた'], 1),
  });
  assert.equal(out.tier, 'stem');
  assert.equal(out.knowledge.title, '汗をかく');
});

test('producer: short kana never matches inside a longer reading (けん ≠ たんけん)', () => {
  const content = vocab([{ jp: '探検', reading: 'たんけん' }], ['thám hiểm']);
  const out = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v1d1',
    content,
    question: q('家や店は「〜（　）」と数える。', ['けん', 'ひき'], 0),
  });
  assert.equal(out, null);
});

test('producer: ambiguity is not a strong explanation; same title, different gloss drops the gloss', () => {
  const ambiguous = vocab(
    [
      { jp: '橋', reading: 'はし' },
      { jp: '箸', reading: 'はし' },
    ],
    ['cây cầu', 'đôi đũa'],
  );
  const out = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v1d1',
    content: ambiguous,
    question: q('（　）をください。', ['はし', 'さら'], 0),
  });
  assert.ok(out === null || out.tier === 'locator', 'ambiguous reading must not claim one gloss');
  assert.equal(out?.knowledge?.meaningVi || '', '');

  const duplicated = {
    sections: [{ words: [{ jp: '相当', reading: 'そうとう' }] }, { words: [{ jp: '相当', reading: 'そうとう' }] }],
    vietnamese: ['khá, tương đối', 'tương xứng với'],
  };
  const same = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v4d4',
    content: duplicated,
    question: q('（　）な金額だ。', ['相当', '多少'], 0),
  });
  assert.equal(same.knowledge.title, '相当');
  assert.equal(same.knowledge.meaningVi, '', 'conflicting glosses: show the item, not a guessed sense');
});

test('producer: a phrase item needs context overlap, not just its head word', () => {
  const content = vocab(
    [
      { jp: '彼と付き合う', reading: 'かれとつきあう' },
      { jp: '友達に付き合う', reading: 'ともだちにつきあう' },
    ],
    ['hẹn hò với anh ấy', 'đi cùng bạn'],
  );
  const withContext = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v1d1',
    content,
    question: q('友達に付き（　）買い物に行った。', ['a. 合って', 'b. 回って'], 0),
  });
  assert.equal(withContext.knowledge.title, '友達に付き合う');
  const bare = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v1d1',
    content,
    question: q('（　）のは楽しい。', ['付き合う', '回る'], 0),
  });
  assert.ok(bare === null || bare.tier === 'locator');
  assert.equal(bare?.knowledge?.meaningVi || '', '');
});

test('producer: bare a/b options are read from the prompt, <u> and usage prompts are targets', () => {
  const content = vocab(
    [
      { jp: 'たっぷり', reading: 'たっぷり' },
      { jp: 'めっきり', reading: 'めっきり' },
      { jp: '払い戻す', reading: 'はらいもどす' },
      { jp: '甘える', reading: 'あまえる' },
    ],
    ['nhiều', 'rõ rệt giảm', 'hoàn tiền', 'làm nũng'],
  );
  const bare = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v4d4',
    content,
    question: q('彼女からのメールが (a. たっぷり b. めっきり) 減ってしまった。', ['a', 'b'], 1),
  });
  assert.equal(bare.knowledge.title, 'めっきり');
  const usage = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v1d7',
    content: { sections: [] },
    weekContents: [{ lessonId: 'v1d1', content }],
    question: q('甘える', ['1 子猫が<u>甘えた</u>声で鳴いていた。', '2 このケーキはとても<u>甘える</u>。'], 0),
  });
  assert.equal(usage.knowledge.title, '甘える');
});

test('producer: day 7 may use the week pool, a normal lesson may not', () => {
  const week = [{ lessonId: 'v1d1', content: vocab([{ jp: '家賃', reading: 'やちん' }], ['tiền thuê nhà']) }];
  const question = q('（　）を払う。', ['家賃', '礼金'], 0);
  const d7 = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v1d7',
    content: { sections: [] },
    weekContents: week,
    question,
  });
  assert.equal(d7.knowledge.title, '家賃');
  assert.match(d7.knowledge.id, /^v1d1:/, 'id keeps the lesson the item was taught in');
  const normal = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v1d3',
    content: { sections: [] },
    weekContents: week,
    question,
  });
  assert.equal(normal, null);
});

test('producer: splitOf blanks use the marked blank, not the other blanks in the passage', () => {
  const content = { kanji: [], reviewKanji: [] };
  const week = [
    {
      lessonId: 'k2d1',
      content: {
        kanji: [
          {
            char: '販',
            on: 'ハン',
            words: [
              { jp: '販売', reading: 'はんばい' },
              { jp: '自動販売機', reading: 'じどうはんばいき' },
            ],
          },
          { char: '未', on: 'ミ', words: [{ jp: '未満', reading: 'みまん' }] },
        ],
        vietnamese: ['bán', 'chưa'],
        kanjiWordVietnamese: ['bán hàng', 'máy bán tự động', 'dưới, chưa đủ'],
      },
    },
  ];
  const out = explainBookQuestion({
    categoryId: 'kanji',
    lessonId: 'k2d7',
    content,
    weekContents: week,
    question: q(
      '日本ではどこにでも自動22（ ）機がある。20歳の人に禁止されている。',
      ['とうろく', 'みまん', 'はんばい'],
      1,
      { splitOf: 21 },
    ),
  });
  assert.equal(out.knowledge.title, '未満');
});

/* ---------- grammar ---------- */

const grammarContent = {
  patterns: [
    { form: 'さびしげ', connection: 'A<s>い</s>げ\nna<s>な</s>げ', examples: [] },
    { form: '{病気|びょうき}がち', connection: 'Nがち\nV<s>ます</s>がち', examples: [] },
    { form: '{忘|わす}れっぽい', connection: 'Nっぽい\nV<s>ます</s>っぽい／A<s>い</s>っぽい', examples: [] },
    { form: '{疲|つか}れ{気味|ぎみ}', connection: 'V<s>ます</s>{気味|ぎみ}\nN{気味|ぎみ}', examples: [] },
  ],
  vietnamese: ['có vẻ', 'có xu hướng', 'dễ, giống như', 'hơi có chút'],
};

test('producer: grammar suffix must overlap the correct answer; inflected suffixes still match', () => {
  const out = explainBookQuestion({
    categoryId: 'grammar',
    lessonId: 'g1d1',
    content: grammarContent,
    question: q('① この牛乳は水 (a. っぽくて b. 気味で)、おいしくない。', ['a. っぽくて', 'b. {気味|ぎみ}で'], 0),
  });
  assert.equal(out.knowledge.type, 'grammar');
  assert.match(out.knowledge.title, /っぽい/);
  assert.equal(out.knowledge.meaningVi, 'dễ, giống như');
  assert.match(out.knowledge.connection, /っぽい/);
  // The losing option's pattern is in the prompt too; it must not be picked.
  const other = explainBookQuestion({
    categoryId: 'grammar',
    lessonId: 'g1d1',
    content: grammarContent,
    question: q('④ 風邪（a. 気味で b. がちで）、熱っぽい。', ['a. {気味|ぎみ}で', 'b. がちで'], 0),
  });
  assert.match(other.knowledge.title, /気味/);
});

test('producer: generic grammar fragments and tied suffixes are not strong matches', () => {
  const content = {
    patterns: [
      { form: 'お忙しいところ', connection: 'Aい\nNの\nところ\nところに' },
      { form: '検査したところ', connection: 'Vた ところ' },
      { form: '行くものだ', connection: 'Vるものだ\nNのもの' },
    ],
    vietnamese: ['đang lúc', 'sau khi thử', 'lẽ thường'],
  };
  const tied = explainBookQuestion({
    categoryId: 'grammar',
    lessonId: 'g3d4',
    content,
    question: q('電話しようと思っていた（　）なんです。', ['ところ', 'もの'], 0),
  });
  assert.ok(tied === null || tied.tier === 'locator', 'ところ belongs to two patterns in this lesson');
  const generic = explainBookQuestion({
    categoryId: 'grammar',
    lessonId: 'g3d4',
    content,
    question: q('これは私の（　）です。', ['もの', 'こと'], 0),
  });
  assert.ok(generic === null || generic.tier !== 'exact');
});

test('producer: order and multi questions explain the completed sentence', () => {
  const order = explainBookQuestion({
    categoryId: 'grammar',
    lessonId: 'g1d1',
    content: grammarContent,
    question: {
      prompt: '⑥ 彼は両親を ＿＿＿ ＿＿＿ ＿＿＿ ＿＿＿ だ。',
      type: 'order',
      options: ['休みがち', '仕事も', '悲しげで', '亡くしてから'],
      answerOrder: [3, 2, 1, 0],
      answerIndex: -1,
      answerSource: 'book-key',
    },
  });
  assert.match(order.knowledge.title, /がち/, 'unique longest suffix in the completed sentence');
  const multi = explainBookQuestion({
    categoryId: 'grammar',
    lessonId: 'g2d2',
    content: {
      patterns: [
        { form: '起こり得る', connection: 'V<s>ます</s>得る\nV<s>ます</s>える／うる' },
        { form: '読みかける', connection: 'Vます -かける' },
      ],
      vietnamese: ['có thể xảy ra', 'đang đọc dở'],
    },
    question: {
      prompt: '④ そういう問題は、起こり（a. える　b. うる）だろう。',
      type: 'multi',
      options: ['a. える', 'b. うる'],
      answerIndices: [0, 1],
      answerIndex: -1,
      answerSource: 'book-key',
    },
  });
  assert.ok(multi === null || /得る|える/.test(multi.knowledge?.title || multi.evidence?.text || ''));
});

/* ---------- reading / listening evidence ---------- */

const readingContent = {
  passages: [
    {
      heading: '問題 次の文章を読んで、後の問いに答えなさい。',
      text: '彼は毎朝六時に起きて、川の近くを走ることにしている。\n非常 に楽しみにしていますと、手紙には書かれていた。\nコンサートは来月の三日に開かれる予定である。',
    },
  ],
  questions: [],
};

test('producer: reading 《term》 anchors to its unique line; demonstratives do not anchor', () => {
  const content = {
    ...readingContent,
    passages: [
      {
        heading: '問題 次の文章を読んで答えなさい。',
        text: '彼は毎朝走る。\n《非常に楽しみにしています》と手紙に書かれていた。\nこれは来月の話である。',
      },
    ],
  };
  const out = explainBookQuestion({
    categoryId: 'reading',
    lessonId: 'r2d1',
    questionIndex: 0,
    content,
    block: { passages: content.passages, questions: [] },
    question: q('問1 《非常に楽しみにしています》とあるが、何が楽しみなのか。', ['1 旅行', '2 コンサート'], 1),
  });
  assert.equal(out.tier, 'anchor');
  assert.equal(out.evidence.kind, 'anchor');
  assert.match(out.evidence.text, /楽しみにしています/);
  assert.ok(out.evidence.text.length <= 240);
  assert.ok(out.evidence.highlight);

  const demo = explainBookQuestion({
    categoryId: 'reading',
    lessonId: 'r2d1',
    questionIndex: 0,
    content,
    block: { passages: content.passages, questions: [] },
    question: q('問1 《これ》とは何か。', ['1 旅行', '2 話'], 1),
  });
  assert.notEqual(demo?.tier, 'anchor');
});

test('producer: number+unit and verbatim anchors, then a bounded locator that claims no proof', () => {
  const passages = [
    {
      heading: '問題',
      text: [
        '入場料は大人800円、子ども400円です。',
        '開館時間は午前九時から午後五時までです。',
        'x'.repeat(0) + 'あ'.repeat(2000),
      ].join('\n'),
    },
  ];
  const block = { passages, questions: [] };
  const number = explainBookQuestion({
    categoryId: 'reading',
    lessonId: 'r1d2',
    content: { passages },
    block,
    question: q('子どもはいくらか。', ['1 800円', '2 400円'], 1),
  });
  assert.equal(number.tier, 'anchor');
  assert.match(number.evidence.highlight, /400円/);

  const verbatim = explainBookQuestion({
    categoryId: 'reading',
    lessonId: 'r1d2',
    content: { passages },
    block,
    question: q('いつまで開いているか。', ['1 午前九時から午後五時まで', '2 夜まで'], 0),
  });
  assert.equal(verbatim.tier, 'anchor');

  const locator = explainBookQuestion({
    categoryId: 'reading',
    lessonId: 'r1d2',
    content: { passages },
    block,
    question: q('筆者の考えはどれか。', ['1 賛成である', '2 反対である'], 0),
  });
  assert.equal(locator.source, 'locator');
  assert.equal(locator.tier, 'locator');
  assert.equal(locator.evidence.kind, 'locator');
  assert.equal(locator.evidence.highlight, '', 'a locator must not highlight as if it were proof');
  assert.ok(locator.evidence.text.length <= 1200);
  assert.equal(locator.explanation || '', '');
});

test('producer: listening uses the block transcript; booklet-only or missing transcript is null', () => {
  const question = q('1番', ['1', '2', '3'], 2);
  const withScript = explainBookQuestion({
    categoryId: 'listening',
    lessonId: 'l2d1',
    questionIndex: 0,
    content: { script: '', questions: [question] },
    block: {
      transcript: [
        'あー！今日、早く行かないといけなかったんだ！',
        '1 行かなかったんだー。',
        '2 遅かったね。',
        '3 まだ間に合うよ。',
      ],
      questions: [],
    },
    question,
  });
  assert.equal(withScript.tier, 'locator');
  assert.match(withScript.evidence.text, /間に合う/);
  assert.equal(
    explainBookQuestion({
      categoryId: 'listening',
      lessonId: 'l2d7',
      content: { script: '', questions: [question] },
      block: { transcript: [], scriptPage: 12, questions: [] },
      question,
    }),
    null,
  );
  assert.equal(
    explainBookQuestion({
      categoryId: 'listening',
      lessonId: 'l2d7',
      content: { script: '', questions: [question] },
      block: { transcript: null, questions: [] },
      question,
    }),
    null,
  );
});

test('producer: pure and cached — repeated calls agree and inputs are not mutated', () => {
  const content = vocab([{ jp: '家賃', reading: 'やちん' }], ['tiền thuê nhà']);
  const question = q('（　）を払う。', ['家賃', '礼金'], 0);
  const before = JSON.stringify({ content, question });
  const args = { categoryId: 'vocabulary', lessonId: 'v1d1', content, question };
  assert.deepEqual(explainBookQuestion(args), explainBookQuestion(args));
  assert.equal(JSON.stringify({ content, question }), before);
  const source = fs.readFileSync(path.join(root, 'js/answer-explanation-producer.js'), 'utf8');
  assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|localStorage|gemini|supabase/i);
});

test('producer: split order slots, ○ sentences and the store gloss order', () => {
  const content = {
    patterns: [
      { form: '努力のかいがあって', connection: 'Nの かいがある\nかいがあって' },
      { form: '借金してまで', connection: 'Vてまで(も)' },
    ],
    vietnamese: ['nhờ nỗ lực', 'đến mức'],
  };
  // The marked slot is the question; the fragments around it are not.
  assert.equal(
    explainBookQuestion({
      categoryId: 'grammar',
      lessonId: 'g2d1',
      content,
      question: q('体をこわして ＿＿＿ [　] ＿＿＿ ＿＿＿ ありませんか。', ['1　する', '2　まで'], 0),
    }),
    null,
  );
  assert.match(
    explainBookQuestion({
      categoryId: 'grammar',
      lessonId: 'g2d1',
      content,
      question: q('体をこわして [　] ＿＿＿ ＿＿＿ ＿＿＿ ありませんか。', ['1　する', '2　まで'], 1),
    }).knowledge.title,
    /まで/,
  );
  // A ○ sentence is correct as printed, so its pattern may be shown; a × one may not.
  assert.match(
    explainBookQuestion({
      categoryId: 'grammar',
      lessonId: 'g2d1',
      content,
      question: q('努力のかいがあって合格した。( )', ['○', '×'], 0),
    }).knowledge.title,
    /かいがあって/,
  );
  const storeOrder = explainBookQuestion({
    categoryId: 'vocabulary',
    lessonId: 'v1d1',
    content: vocab([{ jp: '家賃', reading: 'やちん' }]),
    getVietnamese: (lessonId, index) => (lessonId === 'v1d1' && index === 0 ? 'tiền thuê nhà' : null),
    question: q('（　）を払う。', ['家賃', '礼金'], 0),
  });
  assert.equal(storeOrder.knowledge.meaningVi, 'tiền thuê nhà');
});

test('producer: several correct reading statements get a locator, not one line of proof', () => {
  const passages = [{ heading: '問題', text: '入場料は大人800円です。\n開館は午前九時からです。' }];
  const out = explainBookQuestion({
    categoryId: 'reading',
    lessonId: 'r1d2',
    content: { passages },
    block: { passages, questions: [] },
    question: {
      prompt: '正しいものを選ぼう。',
      type: 'multi',
      options: ['1 800円である', '2 午前九時からである', '3 無料である'],
      answerIndices: [0, 1],
      answerIndex: -1,
      answerSource: 'book-key',
    },
  });
  assert.equal(out.tier, 'locator');
  assert.equal(out.evidence.highlight, '');
});

/* ---------- real-data coverage regression ---------- */

const CATEGORIES = [
  ['kanji', 'kanji'],
  ['vocabulary', 'vocabulary'],
  ['grammar', 'grammar'],
  ['reading', 'reading'],
  ['listening', 'listening'],
];

function realData() {
  const vi = {
    kanji: load('kanji.vietnamese'),
    kanjiWords: load('kanji-words.vietnamese'),
    vocabulary: load('vocabulary.vietnamese'),
    grammar: load('grammar.vietnamese'),
  };
  return CATEGORIES.map(([categoryId, file]) => {
    const book = load(file);
    const lessons = Object.entries(book).map(([lessonId, raw]) => ({
      lessonId,
      content: {
        ...raw,
        ...(vi[categoryId]?.[lessonId] ? { vietnamese: vi[categoryId][lessonId] } : {}),
        ...(categoryId === 'kanji' && vi.kanjiWords[lessonId]
          ? { kanjiWordVietnamese: vi.kanjiWords[lessonId] }
          : {}),
      },
    }));
    return { categoryId, lessons, byId: new Map(lessons.map((l) => [l.lessonId, l])) };
  });
}

/** Day 7 tests the whole week: d1–d6 of the same week are the pool. */
const weekOf = (byId, lessonId) =>
  /d7$/.test(lessonId)
    ? [1, 2, 3, 4, 5, 6]
        .map((d) => byId.get(`${lessonId.slice(0, -1)}${d}`))
        .filter(Boolean)
        .map((l) => ({
          lessonId: l.lessonId,
          content: l.content,
          vietnamese: l.content.vietnamese,
          kanjiWordVietnamese: l.content.kanjiWordVietnamese,
        }))
    : undefined;

test('producer: a card names the word the answer reads as, not one that only shares its letters', () => {
  const { byId } = realData().find(({ categoryId }) => categoryId === 'kanji');
  const explain = (lessonId, questionIndex) => {
    const { content } = byId.get(lessonId);
    return explainBookQuestion({
      categoryId: 'kanji', lessonId, questionIndex, content, question: content.practice[questionIndex], weekContents: weekOf(byId, lessonId),
    });
  };
  // 虫に刺されてかゆい: the passive of 刺す, not the 刺さる printed beside it.
  assert.equal(explain('k5d4', 3).knowledge.title, '刺す');
  assert.equal(explain('k7d3', 4).knowledge.title, '含む');
  // 「超（とっきゅう）」 holds きゅう, but 旧 has nothing to do with it.
  assert.equal(explain('k6d7', 22), null);
  // 材料をよく混ぜます。 asks how 混ぜます is read: 材料 is only the word before it.
  assert.equal(explain('k7d7', 7).tier, 'locator');
  assert.match(explain('k7d7', 7).evidence.text, /混/);
});

test('producer coverage: Vietnamese glosses align with cards, flattened words and patterns', () => {
  for (const { categoryId, lessons } of realData()) {
    for (const { lessonId, content } of lessons) {
      if (categoryId === 'kanji') {
        assert.equal(content.vietnamese?.length || 0, (content.kanji || []).length, `${lessonId} card gloss`);
        assert.equal(
          content.kanjiWordVietnamese?.length || 0,
          (content.kanji || []).flatMap((c) => c.words || []).length,
          `${lessonId} word gloss`,
        );
      } else if (categoryId === 'vocabulary') {
        assert.equal(
          content.vietnamese?.length || 0,
          (content.sections || []).flatMap((s) => s.words || []).length,
          `${lessonId} vocab gloss`,
        );
      } else if (categoryId === 'grammar') {
        assert.equal(content.vietnamese?.length || 0, (content.patterns || []).length, `${lessonId} grammar gloss`);
      }
    }
  }
});

test('producer coverage: strong explanations and locators over all 1974 book questions', () => {
  const counts = {};
  let total = 0;
  for (const { categoryId, lessons, byId } of realData()) {
    const tally = (counts[categoryId] = {
      total: 0,
      authored: 0,
      exact: 0,
      stem: 0,
      anchor: 0,
      locator: 0,
      none: 0,
      unverified: 0,
    });
    for (const { lessonId, content } of lessons) {
      const weekContents = weekOf(byId, lessonId);
      const questions = content.practice || content.questions || [];
      questions.forEach((question, questionIndex) => {
        total += 1;
        tally.total += 1;
        const out = explainBookQuestion({ categoryId, lessonId, questionIndex, question, content, weekContents });
        if (question.answerSource === 'unverified') {
          tally.unverified += 1;
          assert.equal(out, null, `${lessonId} q${questionIndex}: unverified must stay unexplained`);
          return;
        }
        if (!out) {
          tally.none += 1;
          return;
        }
        assert.ok(['authored', 'derived', 'locator'].includes(out.source), `${lessonId} q${questionIndex} source`);
        assert.ok(tally[out.tier] !== undefined, `${lessonId} q${questionIndex} tier ${out.tier}`);
        tally[out.tier] += 1;
        if (out.tier === 'locator') {
          assert.equal(out.evidence.kind, 'locator');
          assert.equal(out.evidence.highlight, '');
          assert.ok(out.evidence.text.length <= 1200, `${lessonId} q${questionIndex} locator bounded`);
          assert.equal(out.knowledge?.meaningVi || '', '', 'locator never carries a gloss claim');
        }
        if (out.tier === 'anchor')
          assert.ok(out.evidence.text.length <= 240, `${lessonId} q${questionIndex} anchor line`);
        if (out.knowledge) {
          assert.ok(out.knowledge.title, `${lessonId} q${questionIndex} knowledge title`);
          assert.doesNotMatch(out.knowledge.title, /\{[^{}|]+\|/, 'no raw furigana markup in a title');
        }
      });
    }
  }
  const strong = (c) => c.authored + c.exact + c.stem + c.anchor;
  const summary = Object.fromEntries(Object.entries(counts).map(([k, c]) => [k, { ...c, strong: strong(c) }]));
  console.log('v61 producer coverage', JSON.stringify(summary, null, 1));
  assert.equal(total, 1974);
  assert.deepEqual(Object.fromEntries(Object.entries(counts).map(([k, c]) => [k, c.total])), {
    kanji: 574,
    vocabulary: 581,
    grammar: 526,
    reading: 138,
    listening: 155,
  });
  assert.equal(counts.grammar.authored, 11);
  assert.equal(counts.grammar.unverified, 160);
  const totalStrong = Object.values(counts).reduce((n, c) => n + strong(c), 0);
  const totalLocator = Object.values(counts).reduce((n, c) => n + c.locator, 0);
  assert.ok(totalStrong >= 1000, `strong ${totalStrong} >= 1000`);
  assert.ok(strong(counts.kanji) >= 470, `kanji strong ${strong(counts.kanji)} >= 470`);
  assert.ok(strong(counts.vocabulary) >= 300, `vocab strong ${strong(counts.vocabulary)} >= 300`);
  assert.ok(strong(counts.grammar) >= 210, `grammar strong ${strong(counts.grammar)} >= 210`);
  assert.ok(counts.reading.anchor >= 12, `reading anchors ${counts.reading.anchor} >= 12`);
  assert.ok(counts.listening.anchor >= 5, `listening anchors ${counts.listening.anchor} >= 5`);
  assert.ok(totalLocator >= 300, `locators ${totalLocator} >= 300`);
});
