// v56 review of the generated grammar items (js/grammar-study.js, js/grammar-meta.js), read
// as a teacher reads them: every class of item that turned out to have two right answers,
// or a wrong option that is in fact right, has a regression test here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const study = await import('../js/grammar-study.js');
const { SKIP_EXAMPLES } = await import('../js/grammar-meta.js');

const read = (path) => JSON.parse(fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const lessons = read('data/lessons.json');
const book = read('data/book/grammar.json');
const vi = read('data/book/grammar.vietnamese.json');
const index = study.buildGrammarIndex({ lessons, getContent: (id) => book[id] || null, getVietnamese: (id, i) => vi[id]?.[i] || '' });
const pattern = (key) => index.byKey.get(key);

/** Every wrong option a blank of `key` built on the example containing `fragment` is ever given. */
function wrongOptions(key, fragment, seeds = 60) {
  const entry = pattern(key);
  const blank = study.clozeBlanks(entry).find((candidate) => candidate.example.plain.includes(fragment));
  assert.ok(blank, `${key}: an example with ${fragment}`);
  const seen = new Set();
  for (let seed = 0; seed < seeds; seed += 1) {
    for (const option of study.clozeDistractors(index, entry, blank.blank.answerPlain, { random: study.seededRandom(`${key}-${seed}`), before: blank.blank.before, after: blank.blank.after })) {
      seen.add(option.key);
    }
  }
  return seen;
}

test('a blank never offers a lesson-mate a native reader would accept in the same sentence', () => {
  const cases = [
    // [answer key, sentence fragment, keys that also fit there]
    ['g1d1:2', '忘れ', ['g1d1:1']], // 忘れっぽくなる / 忘れがちになる
    ['g1d1:3', '疲れ', ['g1d1:1']], // 疲れ気味だ / 疲れがちだ
    ['g1d3:0', '自転車も', ['g1d3:1', 'g1d3:2']], // 車はもとより / はまだしも / はともかく自転車もない
    ['g1d3:2', '留学なんて', ['g1d3:1']], // 旅行はまだしも / はともかくとして、留学なんて無理
    ['g3d1:0', '生きる', ['g3d1:1']], // 自分の思うとおりに / 思うままに生きる
    ['g3d1:1', 'セールスマン', ['g3d1:0']], // 言われるまま / とおりにサインした
    ['g4d3:0', '営業時間', ['g4d3:2', 'g4d3:1']], // 客の意見にこたえて / により / に対して延長する
    ['g4d3:1', '目上の人', ['g7d2:2']], // 目上の人に対して / 目上の人にしろ、失礼だ
    ['g4d3:3', '汚職事件', ['g4d3:2']], // 汚職事件にかかわって / により逮捕された
    ['g4d3:2', '地震', ['g4d3:3']], // その地震による / にかかわる被害
    ['g4d6:2', 'アンケート', ['g4d6:0']], // 開発に先立って / にあたってアンケート
    ['g4d6:0', '図書カード', ['g4d6:2']], // 利用にあたり / に先立って
    ['g5d1:2', 'お引き受け', ['g5d1:3']], // お引き受けしかねます / しがたい
    ['g5d6:2', '能力', ['g5d6:1']], // 能力に応じた / に基づいてクラスに分ける
    ['g5d6:1', '市の計画', ['g5d6:2', 'g5d6:3']], // 計画に基づいて / に応じて / の下で進める
    ['g5d6:3', 'ご指導', ['g5d6:1']], // ご指導の下 / に基づいて
    ['g6d6:2', 'その点', ['g6d6:1']], // その点において / をめぐって疑問がある
    ['g7d1:1', '大勢', ['g7d1:0']], // 雨にもかかわらず / 雨もかまわず集まった
    ['g7d1:0', '靴', ['g7d1:1']], // 脱げるのもかまわず / のにもかかわらず
    ['g7d6:0', '発明', ['g7d6:2']], // 失敗をもとにして / を契機として発明する
  ];
  for (const [key, fragment, fits] of cases) {
    const seen = wrongOptions(key, fragment);
    for (const other of fits) assert.ok(!seen.has(other), `${key} (${fragment}): ${pattern(other).label} also fits, never a wrong option`);
  }
});

test('connectors: a blank never offers a connector of the same family', () => {
  const cases = [
    ['g8d4:3', '雨の場合', ['g8d5:1']], // ただし / なお、雨の場合は中止
    ['g8d5:0', '水は', ['g8d5:1', 'g8d4:3']], // もっとも / なお / ただし、水は飲んでもいい
    ['g8d6:3', '資源ごみ', ['g8d5:1', 'g8d4:3']], // ちなみに / なお
    ['g8d2:3', '試験', ['g8d2:2', 'g8d5:2']], // それはそうと / そういえば / さて
    ['g8d2:2', '田中君', ['g8d2:3']], // そういえば / それはそうと
    ['g8d6:0', '大負け', ['g8d4:0']], // 要するに / ということは
    ['g8d2:0', 'たばこ', ['g8d1:0']], // それが / それなのに、三日でまた吸った
    ['g8d1:0', '時計', ['g8d2:0']],
    ['g8d4:1', '卵', ['g8d3:3']], // というのは / だって、アレルギーが
    ['g8d2:1', '車が混む', ['g8d1:3', 'g8d4:2']], // そこで / それで / したがって
    ['g8d4:2', '誠実', ['g8d4:0']], // したがって / ということは
    ['g8d4:4', '品はいい', ['g8d3:2']], // ただ / だが値段が高すぎる
    ['g8d5:3', '薬を塗った', ['g8d1:3']], // すると / それで痛みが治まった
    ['g8d4:2', '急用', ['g8d3:0', 'g8d6:0']], // したがって / すなわち / 要するに講義は中止です
    ['g8d5:4', '外出', ['g8d6:0', 'g8d4:0']], // すると / 要するに / ということは、誰もいなかった
    ['g8d4:0', '欠席', ['g8d1:3']], // ということは / それで、欠席ということですね
  ];
  for (const [key, fragment, fits] of cases) {
    const seen = wrongOptions(key, fragment, 120);
    for (const other of fits) assert.ok(!seen.has(other), `${key} (${fragment}): ${pattern(other).label} also fits`);
  }
});

test('a blank reads its sentence: additive patterns stay out when も follows, わけ double negatives stay apart', () => {
  // 先生が嫌いなばかりに、英語も嫌いに… — ばかりでなく reads as well with the も.
  for (const additive of ['g5d4:1', 'g5d4:3', 'g4d1:0', 'g1d3:0']) assert.ok(!wrongOptions('g5d4:2', '英語も').has(additive), additive);
  // ほしくないわけではない / ほしくないわけがない けれど… say the same.
  assert.ok(!wrongOptions('g3d2:1', 'ほしくない').has('g3d2:2'));
  assert.ok(!wrongOptions('g3d2:2', 'うれしくない').has('g3d2:1'));
  // Without も after the blank the additive patterns are still fair wrong options.
  assert.equal(study.contextFits(pattern('g5d4:1'), { before: 'あの飛行機に乗った', after: '、彼は死んだ。' }), false);
  assert.equal(study.contextFits(pattern('g5d4:1'), { before: '英語の先生が嫌いな', after: '、英語も嫌いになってしまった。' }), true);
});

test('an option is never the answer in a politer or plainer form (本人次第です beside 本人次第だ)', () => {
  assert.equal(study.sameSurface('次第だ', '次第です'), true);
  assert.equal(study.sameSurface('てはならない', 'てはなりません'), true);
  assert.equal(study.sameSurface('ものだから', 'ものですから'), true);
  assert.equal(study.sameSurface('もの', 'もん'), true);
  assert.equal(study.sameSurface('次第で', '次第です'), false);
  assert.ok(!wrongOptions('g4d2:1', '本人').has('g4d2:3'), '次第です is 次第だ, politely');
  for (const entry of index.patterns) {
    for (const seed of [1, 2, 3, 4]) {
      const [item] = study.buildRound(index, { mode: 'cloze', pool: [entry], seed: `${entry.key}-p${seed}` });
      if (!item) continue;
      item.options.forEach((option, i) => {
        item.options.forEach((other, j) => {
          if (i < j) assert.equal(study.sameSurface(option, other), false, `${entry.key}: ${option} / ${other}`);
        });
      });
    }
  }
});

test('the connection drill never marks wrong a form everyday Japanese puts before the pattern', () => {
  const allowed = {
    'g1d1:0': ['Vmasu'], // 意味ありげ, 自信ありげ
    'g1d1:2': ['Ai'], // 安いっぽい (colloquial)
    'g1d2:0': ['Vyou'], // 言おうものなら
    'g1d4:0': ['Vte'], // 気になってたまらない
    'g1d4:2': ['Vte'], // 気になってかなわない
    'g1d5:0': ['Vru', 'Vta', 'Ai', 'nana'], // 心配することはない, 行ったことはない
    'g1d5:1': ['Vru', 'Vta', 'Ai', 'nana'], // 謝ることもない
    'g2d1:0': ['Vru'], // the book: Vる/Vた + かいがある
    'g2d1:3': ['N', 'Nno', 'Vru', 'Vta'], // 駅まで, 私のまで, 来るまで, 言ったまで
    'g2d4:2': ['N', 'Vba'], // これこそ, 思えばこそ
    'g2d4:3': ['Vta', 'Vte'], // 着いたばかりだ, 寝てばかりだ
    'g2d5:3': ['Vyou'], // 出かけようとして
    'g2d6:0': ['Ai'], // 軽いとともに丈夫だ
    'g3d3:3': ['Vru', 'Vnai', 'Ai', 'N', 'Nno', 'Vyou'], // 雨が降るかと思ったら, 男の子かと思ったら
    'g3d4:0': ['Vru', 'Vnai', 'nana'], // 出かけるところ, 大変なところ
    'g3d4:1': ['Vru', 'Vnai', 'nana'],
    'g3d4:2': ['Ai'], // 痛いどころではない
    'g3d5:1': ['N', 'Vmasu'], // 二人きり, これきり, つききり
    'g4d1:1': ['Vru'], // 生活する上で
    'g4d4:0': ['Vnai'], // わからないながらも
    'g5d2:3': ['Vru'], // 彼の言うことには
    'g5d3:3': ['Vta'], // 助かっただけましだ
    'g5d5:0': ['N', 'Vru', 'Vta', 'Vnai', 'Ai'], // 問題ではないか, 言ったではないか
    'g6d3:0': ['Vta', 'Vnai'], // 失敗したからといって (the book: V普)
    'g6d5:1': ['Vta', 'Ai'], // やったとは限らない, 高いとは限らない
    'g7d1:2': ['Vru', 'Vnai', 'Ai'], // 来る来ないにかかわらず (the book)
    'g7d1:3': ['Vru', 'Vnai'], // 行く行かないを問わず
    'g7d2:2': ['Vta', 'Ai'], // 失敗したにしろ, 高いにしろ (the book: V/A普)
    'g7d3:0': ['Vta', 'nana'], // よく遊んだものだ, 気楽なものだ
    'g7d3:2': ['Vta', 'Ai', 'nana'], // 見られたものではない, 甘いものではない
    'g7d3:3': ['Vru', 'Vta', 'Vnai', 'Ai'], // the book: Vる/na/N + というものだ
    'g7d3:4': ['Vta'], // どうしたものか
    'g7d5:0': ['Vnai', 'Vta'], // 間に合わない恐れがある, 漏れた恐れがある
    'g7d5:1': ['Vnai', 'Vta'], // 理解できないものがある
    'g7d5:3': ['Vta'],
  };
  for (const [key, tags] of Object.entries(allowed)) {
    const entry = pattern(key);
    for (let seed = 0; seed < 80; seed += 1) {
      const item = study.connectItem(entry, study.seededRandom(`${key}-${seed}`), index);
      if (!item) break;
      item.options.forEach((tag, position) => {
        if (position !== item.correctIndex) assert.ok(!tags.includes(tag), `${key} ${entry.label}: ${tag} is right too, never a wrong option`);
      });
    }
  }
  // The book's own connection, where it says V普: the plain past is an answer, not only allowed.
  for (const key of ['g6d3:0', 'g5d3:3', 'g6d5:1', 'g7d2:2']) assert.ok(pattern(key).takes.includes('Vta'), key);
  assert.ok(pattern('g2d1:0').takes.includes('Vru'), 'かいがある: Vる/Vた');
  assert.ok(pattern('g7d3:3').takes.includes('Vru'), 'というものだ: Vる/na/N');
});

test('並べ替え: a phrase that can move as a whole (経験に基づき, 年齢を問わず) never sits beside a particle phrase', () => {
  // 長年の経験に基づき新入社員を教育する = 新入社員を長年の経験に基づき教育する: two orders, so
  // 経験に基づき never stands as one chunk beside 新入社員を.
  const adverbial = /.(?:に基づき|に基づいて|を問わず|を通じて|に沿って|にしたがって|として|をこめて|を中心に|をもとに|をきっかけに|にわたって|に応じて|に反して|にかかわらず|に先立って|にあたって|において|をめぐって|抜きで|とともに|につれて)$/u;
  let checked = 0;
  for (const entry of index.patterns) {
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const { puzzle, source } of study.orderPuzzles(entry, study.seededRandom(`${entry.key}-${seed}`))) {
        if (source !== 'example') continue;
        checked += 1;
        const chunks = puzzle.chunks.map((chunk) => chunk.plain);
        const moving = chunks.filter((chunk) => adverbial.test(chunk));
        const particle = chunks.filter((chunk) => /[はがをにでへともやか]$/u.test(chunk));
        assert.ok(!(moving.length && particle.length), `${entry.key}: ${chunks.join('|')}`);
      }
    }
  }
  assert.ok(checked > 100, `${checked} puzzles checked`);
  const kiso = pattern('g5d6:1').examples.find((example) => example.plain.includes('長年の経験'));
  for (let seed = 0; seed < 10; seed += 1) {
    const puzzle = study.orderPuzzle(kiso.jp, pattern('g5d6:1').core, study.seededRandom(seed));
    assert.ok(!puzzle || !puzzle.chunks.some((chunk) => chunk.plain === '経験に基づき'), puzzle?.chunks.map((chunk) => chunk.plain).join('|'));
  }
  // A pattern opening with a particle is not cut right after it before kana (目的と｜して, 点に｜おいて).
  for (const entry of index.patterns) {
    for (const seed of [1, 2, 3]) {
      for (const { puzzle, source } of study.orderPuzzles(entry, study.seededRandom(`${entry.key}-k${seed}`))) {
        if (source !== 'example') continue;
        for (const chunk of puzzle.chunks) assert.doesNotMatch(chunk.plain, /^(?:して|した|おいて|おける|めぐって|こめて|もとに|はじめ)/u, `${entry.key}: ${chunk.plain}`);
      }
    }
  }
  // A chunk never ends in a free adverb that belongs to the next chunk (ようにとただ｜祈る).
  for (const entry of index.patterns) {
    for (const { puzzle, source } of study.orderPuzzles(entry, study.seededRandom(entry.key))) {
      if (source !== 'example') continue;
      for (const chunk of puzzle.chunks) {
        assert.doesNotMatch(chunk.plain, /.(?:ただ|もう|まだ|また|よく|すぐ|とても|きっと|この|その|あの)$/u, `${entry.key}: ${chunk.plain}`);
      }
    }
  }
});

test('g6d3 example 2 reads as the book prints it (p.98: しゃべれるようにはならない) and is drilled', () => {
  // v57: the scan prints 日本語がしゃべれるようにはならない; the data had a transcription slip
  // (しゃべれるいには) and the drills used to skip it.
  const entry = pattern('g6d3:0');
  const example = entry.examples.find((candidate) => candidate.plain.includes('住んでいるからといって'));
  assert.ok(example);
  assert.match(example.plain, /日本語がしゃべれるようにはならない。/u);
  assert.ok(!example.skip);
  assert.ok(!SKIP_EXAMPLES.includes(`g6d3:0:${example.index}`));
  assert.ok(study.clozeBlanks(entry).some((blank) => blank.example === example));
});

test('a blank keeps the lesson-mates that clash least: げ gets っぽい and 気味, not がち alone', () => {
  // Seen over many rounds: no seed leaves げ with a single lesson-mate.
  const entry = pattern('g1d1:0');
  const blank = study.clozeBlanks(entry)[0];
  for (let seed = 0; seed < 40; seed += 1) {
    const picked = study.clozeDistractors(index, entry, blank.blank.answerPlain, { random: study.seededRandom(seed), before: blank.blank.before, after: blank.blank.after });
    assert.ok(picked.filter((option) => option.key.startsWith('g1d1:')).length >= 2, picked.map((option) => option.text).join());
  }
});
