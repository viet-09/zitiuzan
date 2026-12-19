// The Japanese-aware dictation comparison (js/jp-compare.js): kana or kanji, punctuation,
// widths, long vowels, small kana, romaji, and the marks a learner sees.
import test from 'node:test';
import assert from 'node:assert/strict';

const {
  HEARD_RIGHT, NEAR_COST, collectIssues, compareDictation, comparableChars, foldText, normalizeInput, parseTarget, plainOf, readingOf, scoreLabel,
} = await import('../js/jp-compare.js');

const score = (target, input) => compareDictation(target, input).score;
const LINE = '{大人|おとな}3{人|にん}、{子|こ}ども{2人|ふたり}お{願|ねが}いします。';

test('folding: widths, katakana, kanji digits, dashes and 々', () => {
  assert.equal(foldText('ｶﾀｶﾅ'), 'かたかな');
  assert.equal(foldText('カタカナ'), 'かたかな');
  assert.equal(foldText('３ＡＢ'), '3ab');
  assert.equal(foldText('三人'), '3人');
  assert.equal(foldText('コ-ヒ－'), 'こーひー');
  assert.equal(foldText('時々'), '時時');
  assert.deepEqual(comparableChars('「はい、そうです。」 ！？…'), [...'はいそうです']);
});

test('the target keeps furigana groups as units and drops punctuation from the comparison', () => {
  const units = parseTarget('{窓口|まどぐち}で、《{男|おとこ}》');
  assert.deepEqual(units.map((unit) => [unit.surface, unit.reading, Boolean(unit.ruby), Boolean(unit.skip)]), [
    ['窓口', 'まどぐち', true, false], ['で', 'で', false, false], ['、', '', false, true], ['男', 'おとこ', true, false],
  ]);
  assert.equal(plainOf(LINE), '大人3人、子ども2人お願いします。');
  assert.equal(readingOf(LINE), 'おとな3にん、こどもふたりおねがいします。');
});

test('kanji, kana and a mix of both are the same line', () => {
  assert.equal(score(LINE, '大人3人、子ども2人お願いします。'), 100);
  assert.equal(score(LINE, 'おとな3にん、こどもふたりおねがいします'), 100);
  assert.equal(score(LINE, '大人3にん子どもふたりお願いします'), 100);
  assert.equal(score(LINE, 'オトナ3ニン、コドモフタリオネガイシマス'), 100);
  assert.ok(compareDictation(LINE, '大人3人子ども2人お願いします').perfect);
});

test('digits: full width, kanji numerals and a lone digit read aloud', () => {
  assert.equal(score(LINE, 'おとな３にん、こどもふたりおねがいします'), 100);
  assert.equal(score(LINE, 'おとな三にん、こども二人おねがいします'), 100);
  assert.equal(score(LINE, 'おとなさんにん、こどもふたりおねがいします'), 100);
  // A longer number is not read digit by digit.
  assert.ok(score('1000{円|えん}', 'いちぜろぜろぜろえん') < 50);
});

test('punctuation, spaces and quotes never count', () => {
  assert.equal(score('「はい、そうです。」', 'はい そうです'), 100);
  assert.equal(score('え？　そうなの？', 'え!そうなの'), 100);
  assert.equal(score('ちょっと…', 'ちょっと'), 100);
});

test('long vowels: ー or the vowel, both ways', () => {
  assert.equal(score('コーヒー', 'こうひい'), 100);
  assert.equal(score('コーヒー', 'コーヒー'), 100);
  assert.equal(score('せんせい', 'せんせー'), 100);
  assert.equal(score('とおり', 'とーり'), 100);
  assert.equal(score('こうこう', 'こーこー'), 100);
  // ー after a kana with another vowel is not that vowel.
  assert.ok(score('かあさん', 'かうさん') < 100);
});

test('small っ and ゃゅょ: left out is an error, written big is a near miss', () => {
  const missed = compareDictation('ひっこしのトラック', 'ひこしのとらく');
  assert.equal(missed.issues.length, 2);
  assert.ok(missed.issues.every((issue) => issue.kind === 'missed' && issue.expected === 'っ'));
  assert.equal(missed.score, Math.round((1 - 2 / 9) * 100));
  const big = compareDictation('がっこう', 'がつこう');
  assert.equal(big.cost, NEAR_COST);
  assert.equal(big.issues[0].kind, 'near');
  assert.equal(score('きょう', 'きよう'), Math.round((1 - NEAR_COST / 3) * 100));
  assert.equal(score('きょう', 'kyou'), 100);
});

test('same-sounding spellings and particles are near misses, voicing is an error', () => {
  assert.equal(compareDictation('{今日|きょう}は', 'きょうわ').issues[0].kind, 'near');
  assert.equal(compareDictation('みかづき', 'みかずき').issues[0].kind, 'near');
  assert.equal(compareDictation('ほんを', 'ほんお').issues[0].kind, 'near');
  const voiced = compareDictation('かかく', 'かがく');
  assert.equal(voiced.issues[0].kind, 'wrong');
  assert.equal(voiced.issues[0].expected, 'か');
  assert.equal(voiced.issues[0].typed, 'が');
});

test('another spelling of a kanji word with fewer okurigana counts', () => {
  assert.equal(score('{引っ越し|ひっこし}', '引越し'), 100);
  assert.equal(score('{申し込み|もうしこみ}', '申込'), 100);
  // Different kanji are not a spelling of it.
  assert.ok(score('{引っ越し|ひっこし}', '引越す') < 100);
});

test('a kanji word half in kanji, half in kana', () => {
  assert.equal(score('65{歳以上|さいいじょう}です', '65さい以上です'), 100);
  assert.equal(score('65{歳以上|さいいじょう}です', '65歳いじょうです'), 100);
  assert.equal(score('{入園料|にゅうえんりょう}', '入園りょう'), 100);
  assert.ok(score('{入園料|にゅうえんりょう}', '入園りよう') < 100);
});

test('a half-known kanji word shows which kana were misheard', () => {
  const result = compareDictation('{入園料|にゅうえんりょう}', 'にゅうえんりよう');
  const unit = result.units[0];
  assert.equal(unit.status, 'near');
  assert.equal(unit.via, 'reading');
  assert.deepEqual(unit.chars.filter((entry) => entry.status !== 'ok').map((entry) => [entry.ch, entry.typed]), [['ょ', 'よ']]);
  const typedKanji = compareDictation('{入園料|にゅうえんりょう}', '入園料');
  assert.equal(typedKanji.units[0].via, 'surface');
});

test('missing, wrong and extra parts are told apart and listed in order', () => {
  const result = compareDictation('あしたはあめです', 'あしたあめだですね');
  const kinds = result.issues.map((issue) => issue.kind);
  assert.deepEqual(kinds, ['missed', 'extra', 'extra']);
  assert.equal(result.issues[0].expected, 'は');
  assert.equal(result.extraAfter, 'ね');
  assert.ok(result.score < 100 && result.score > 40);
});

test('scores: empty input, wildly long input and clamping', () => {
  const empty = compareDictation('あいうえお', '');
  assert.equal(empty.score, 0);
  assert.ok(empty.empty);
  assert.equal(empty.issues[0].kind, 'missed');
  assert.equal(score('あいうえお', 'あいうえおかきくけこさしすせそ'), 0);
  assert.equal(score('', 'あ'), 0);
});

test('romaji is read as kana only when the line has no Latin of its own', () => {
  assert.deepEqual(normalizeInput('kitte'), [...'きって']);
  assert.equal(score('パソコンのバックアップ', 'pasokonnobakkuappu'), 100);
  assert.equal(score('OKです', 'okです'), 100);
  assert.equal(score('OKです', 'おけです') < 100, true);
});

test('issue runs merge neighbouring marks', () => {
  const units = parseTarget('あいう').map((unit) => ({ ...unit, extraBefore: '', chars: [{ ch: unit.reading, status: 'wrong', typed: 'x' }] }));
  assert.deepEqual(collectIssues(units), [{ expected: 'あいう', typed: 'xxx', kind: 'wrong' }]);
  assert.deepEqual(collectIssues([], 'ね'), [{ expected: '', typed: 'ね', kind: 'extra' }]);
});

test('labels for the score', () => {
  assert.equal(scoreLabel(100), 'Chính xác tuyệt đối');
  assert.equal(scoreLabel(HEARD_RIGHT), 'Rất tốt');
  assert.equal(scoreLabel(75), 'Gần đúng');
  assert.equal(scoreLabel(50), 'Nghe lại đoạn khó');
  assert.equal(scoreLabel(10), 'Nghe lại từng đoạn ngắn');
});

test('real transcript lines', () => {
  const line = '{申|もう}し{訳|わけ}ございません。{子|こ}ども{料金|りょうきん}は、{小学生|しょうがくせい}までということで…。';
  assert.equal(score(line, '申し訳ございません。子ども料金は小学生までということで'), 100);
  assert.equal(score(line, 'もうしわけございません こどもりょうきんは しょうがくせいまでということで'), 100);
  const sloppy = compareDictation(line, 'もうしわけございません。こどもりょきんはしょがくせいまでとゆうことで');
  assert.ok(sloppy.score >= 80 && sloppy.score < 100, String(sloppy.score));
  assert.ok(sloppy.issues.some((issue) => issue.expected.includes('う')));
});
