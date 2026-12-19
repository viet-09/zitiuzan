// v56 pronunciation (js/speech.js): the device's Japanese voice through the Web Speech API,
// tested with a fake speechSynthesis — which voice is chosen, when the 🔊 buttons may show,
// what is read (furigana, the book's notation, a word's reading) and at what speed, and that
// a new word or a stop ends the one playing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SPEAK_LABEL_NOTE, SPEECH_CHUNK_MAX, VOICE_WAIT_MS, createSpeech, pickJapaneseVoice, preferredRate, speakButton, spokenDuration, spokenText, spokenWord,
} from '../js/speech.js';

const JA = { name: 'Kyoko', lang: 'ja-JP', localService: true };
const JA_NET = { name: 'Google 日本語', lang: 'ja-JP', localService: false };
const EN = { name: 'Samantha', lang: 'en-US', localService: true, default: true };

/** A speechSynthesis stand-in: records utterances; `finish(i)` ends the i-th, `fail(i)` errors it. */
function fakeSynth(voices = [JA]) {
  const listeners = {};
  const synth = {
    voices,
    spoken: [],
    cancelled: 0,
    paused: false,
    getVoices: () => synth.voices,
    speak(utterance) { synth.spoken.push(utterance); utterance.onstart?.(); },
    cancel() { synth.cancelled += 1; },
    resume() {},
    addEventListener(type, listener) { (listeners[type] ||= []).push(listener); },
    fire(type) { for (const listener of listeners[type] || []) listener(); },
    finish(i = synth.spoken.length - 1) { synth.spoken[i].onend?.(); },
    fail(i = synth.spoken.length - 1) { synth.spoken[i].onerror?.(); },
  };
  return synth;
}
class Utterance { constructor(text) { this.text = text; } }
const timers = () => {
  const queue = [];
  return { setTimer: (fn, ms) => queue.push({ fn, ms }), run: (upTo = Infinity) => queue.filter((entry) => entry.ms <= upTo).forEach((entry) => entry.fn()) };
};

test('the voice: ja-JP that works offline first, then any ja-JP, then any Japanese; none without one', () => {
  assert.equal(pickJapaneseVoice([EN, JA_NET, JA]), JA);
  assert.equal(pickJapaneseVoice([EN, JA_NET]), JA_NET);
  assert.equal(pickJapaneseVoice([EN, { name: 'Otoya', lang: 'ja_JP' }]).name, 'Otoya');
  assert.equal(pickJapaneseVoice([EN, { name: 'x', lang: 'jv-ID' }]), null, 'Javanese is not Japanese');
  // v57: some Android engines name the language with three letters.
  assert.equal(pickJapaneseVoice([EN, { name: 'Samsung', lang: 'jpn_JPN' }]).name, 'Samsung');
  assert.equal(pickJapaneseVoice([EN, { name: 'y', lang: 'JA-jp' }]).name, 'y');
  assert.equal(pickJapaneseVoice([]), null);
  assert.equal(pickJapaneseVoice(null), null);
});

test('status: unknown while the device lists its voices, yes with a Japanese voice, no without one', () => {
  const synth = fakeSynth([]);
  const clock = timers();
  const speech = createSpeech({ synth, Utterance, setTimer: clock.setTimer, rate: () => 1 });
  const seen = [];
  speech.onChange((status) => seen.push(status));
  assert.equal(speech.status, 'unknown');
  synth.voices = [EN, JA];
  synth.fire('voiceschanged');
  assert.equal(speech.status, 'yes');
  assert.equal(speech.voice(), JA);
  assert.deepEqual(seen, ['yes']);

  const english = createSpeech({ synth: fakeSynth([EN]), Utterance, setTimer: () => {} });
  assert.equal(english.status, 'no', 'a device with voices but no Japanese one');
  const silent = createSpeech({ synth: fakeSynth([]), Utterance, setTimer: clock.setTimer });
  assert.equal(silent.status, 'unknown');
  clock.run(VOICE_WAIT_MS);
  assert.equal(silent.status, 'no', 'after waiting, an empty list means no voice');
  assert.equal(createSpeech({ synth: undefined, Utterance }).status, 'no', 'no speech synthesis at all');
  assert.equal(createSpeech({ synth: fakeSynth(), Utterance: undefined }).status, 'no');
});

test('speak: Japanese voice, ja-JP, the learner’s speed; resolves true at the end, false when stopped or replaced', async () => {
  const synth = fakeSynth([EN, JA]);
  const speech = createSpeech({ synth, Utterance, setTimer: () => {}, rate: () => 0.75 });
  const events = [];
  const first = speech.speak('{家賃|やちん}', { onStart: () => events.push('start'), onEnd: (ended) => events.push(`end:${ended}`) });
  const [utterance] = synth.spoken;
  assert.equal(utterance.text, '家賃');
  assert.equal(utterance.lang, 'ja-JP');
  assert.equal(utterance.voice, JA);
  assert.equal(utterance.rate, 0.75);
  assert.ok(speech.speaking());
  synth.finish(0);
  assert.equal(await first, true);
  assert.deepEqual(events, ['start', 'end:true']);
  assert.equal(speech.speaking(), false);

  const replaced = speech.speak('敷金');
  const next = speech.speak('礼金');
  assert.equal(await replaced, false, 'a new word ends the one playing');
  assert.equal(synth.cancelled, 1, 'cancelled only what was playing');
  synth.fail();
  assert.equal(await next, false, 'an engine error resolves false');
  const stopped = speech.speak('管理費');
  speech.stop();
  assert.equal(await stopped, false);
  // A late end event of a stopped utterance changes nothing.
  synth.finish();
  assert.equal(speech.speaking(), false);
  assert.equal(await speech.speak('   '), false, 'nothing to read');
  assert.equal(await createSpeech({ synth: fakeSynth([EN]), Utterance, setTimer: () => {} }).speak('家賃'), false, 'no Japanese voice, nothing read');
});

test('what is read: printed text without furigana or the book’s marks; a word by its reading', () => {
  assert.equal(spokenText('{人間|にんげん}は{必|かなら}ず{死|し}ぬ。'), '人間は必ず死ぬ。');
  assert.equal(spokenText('〜付き\n※注意'), '付き。注意');
  assert.equal(spokenText('<b>x</b>'), 'x');
  assert.equal(spokenWord('神に祈る', 'かみ いの'), 'かみにいのる');
  assert.equal(spokenWord('無料／ただ', 'むりょう／ただ'), 'むりょう');
  assert.equal(spokenWord('見方\n見方を変える', 'みかた\nみかた を かえる'), 'みかた');
  assert.equal(spokenWord('マイホーム', ''), 'マイホーム');
  assert.equal(spokenWord('(〜を)かく', '〜を かく'), 'かく');
  assert.equal(spokenWord('家賃', ''), '家賃', 'no reading: the word as printed');
  assert.equal(spokenWord('', 'x'), '');
});

test('the speed is the listening speed the learner chose (0,75× / 1× / 1,25×), else 1×', () => {
  assert.equal(preferredRate({ listeningRate: 0.75 }), 0.75);
  assert.equal(preferredRate({ listeningRate: 1.25 }), 1.25);
  assert.equal(preferredRate({ listeningRate: 3 }), 1);
  assert.equal(preferredRate({}), 1);
});

test('the 🔊 button says it is the device’s synthetic voice, and escapes what it reads', () => {
  const button = speakButton('{家賃|やちん}', { say: 'やちん', className: 'x' });
  assert.match(button, /^<button type="button" class="speak-btn x" data-speak="やちん"/);
  assert.match(button, /aria-label="Nghe 「家賃」/);
  assert.ok(button.includes(SPEAK_LABEL_NOTE));
  assert.match(SPEAK_LABEL_NOTE, /không phải CD của sách/);
  assert.doesNotMatch(speakButton('"><img src=x onerror=alert(1)>'), /<img/);
  assert.equal(speakButton(''), '');
});

// --- v57 review: the engines' quirks, with the fake speechSynthesis -----------------------------

test('a long text is read in sentence-sized parts queued at once (Chrome cuts one utterance off after ~15 s)', async () => {
  const synth = fakeSynth([JA]);
  const speech = createSpeech({ synth, Utterance, setTimer: () => {}, rate: () => 1 });
  const sentence = 'これは日本語の長い文です。';
  const long = `${sentence.repeat(12)}そして、${'とても長い説明が続きます、'.repeat(10)}終わり。`;
  const events = [];
  const done = speech.speak(long, { onStart: () => events.push('start'), onEnd: (ended) => events.push(`end:${ended}`) });
  assert.ok(synth.spoken.length >= 3, `${synth.spoken.length} parts`);
  assert.ok(synth.spoken.every((utterance) => utterance.text.length <= SPEECH_CHUNK_MAX), synth.spoken.map((u) => u.text.length).join());
  assert.equal(synth.spoken.map((utterance) => utterance.text).join(''), spokenText(long));
  assert.ok(synth.spoken.every((utterance) => utterance.voice === JA && utterance.lang === 'ja-JP'));
  // Every part was queued in the tap itself (iOS reads only what a tap started).
  synth.finish(0);
  assert.ok(speech.speaking(), 'still reading after the first part');
  synth.finish(synth.spoken.length - 1);
  assert.equal(await done, true);
  assert.deepEqual(events.filter((event) => event === 'start'), ['start'], 'one start for the whole text');
  assert.deepEqual(events.at(-1), 'end:true');
  // Stopped half-way: false, and the parts' own cancel errors change nothing.
  const again = speech.speak(long);
  speech.stop();
  for (let i = 0; i < synth.spoken.length; i += 1) synth.fail(i);
  assert.equal(await again, false);
  assert.equal(speech.speaking(), false);
});

test('nothing playing, nothing cancelled: Safari can drop a speak() right after a cancel()', async () => {
  const synth = fakeSynth([JA]);
  const speech = createSpeech({ synth, Utterance, setTimer: () => {} });
  const first = speech.speak('家賃');
  synth.finish();
  await first;
  void speech.speak('敷金');
  assert.equal(synth.cancelled, 0);
  // The engine itself still busy (a part the app no longer tracks): cancelled before the next.
  synth.finish();
  synth.speaking = true;
  void speech.speak('礼金');
  assert.equal(synth.cancelled, 1);
});

test('rapid taps: the same button again stops it; another button takes over', async () => {
  const synth = fakeSynth([JA]);
  const speech = createSpeech({ synth, Utterance, setTimer: () => {} });
  const first = speech.speak('家賃', { id: 'a' });
  const second = speech.speak('家賃', { id: 'a' });
  assert.equal(await first, false);
  assert.equal(await second, false, 'a second tap on the playing button stops it');
  assert.equal(speech.speaking(), false);
  assert.equal(synth.spoken.length, 1);
  const third = speech.speak('敷金', { id: 'a' });
  const fourth = speech.speak('礼金', { id: 'b' });
  assert.equal(await third, false);
  assert.ok(speech.speaking());
  synth.finish();
  assert.equal(await fourth, true);
  // Many taps in a row leave one reading, never a pile of queued words.
  for (const word of ['一', '二', '三', '四', '五']) void speech.speak(word, { id: word });
  assert.ok(speech.speaking());
  synth.finish();
  assert.equal(speech.speaking(), false);
});

test('an engine that never says it ended (some Android voices) does not leave a button marked as playing', async () => {
  const synth = fakeSynth([JA]);
  const clock = timers();
  const speech = createSpeech({ synth, Utterance, setTimer: clock.setTimer, rate: () => 1 });
  let ended = null;
  const done = speech.speak('{人間|にんげん}は{必|かなら}ず{死|し}ぬ。', { onEnd: (value) => { ended = value; } });
  assert.ok(speech.speaking());
  clock.run(spokenDuration('人間は必ず死ぬ。', 1) - 1);
  assert.ok(speech.speaking(), 'not before it could have been read');
  clock.run(Infinity);
  assert.equal(await done, true);
  assert.equal(ended, true);
  assert.equal(speech.speaking(), false);
  // Slower speech is given more time.
  assert.ok(spokenDuration('人間は必ず死ぬ。', 0.75) > spokenDuration('人間は必ず死ぬ。', 1));
});

test('the voice list that comes in two batches (Android, Chrome): a Japanese voice found later still counts', () => {
  const synth = fakeSynth([EN]);
  const speech = createSpeech({ synth, Utterance, setTimer: () => {} });
  assert.equal(speech.status, 'no');
  synth.voices = [EN, { name: 'ja', lang: 'ja_JP', localService: true }];
  synth.fire('voiceschanged');
  assert.equal(speech.status, 'yes');
  // A list refreshed with new objects: the voice used is the one in the current list.
  const fresh = { name: 'ja', lang: 'ja_JP', localService: true };
  synth.voices = [EN, fresh];
  synth.fire('voiceschanged');
  void speech.speak('家賃');
  assert.equal(synth.spoken.at(-1).voice, fresh);
});
