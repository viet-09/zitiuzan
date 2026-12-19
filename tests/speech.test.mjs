// v56 pronunciation (js/speech.js): the device's Japanese voice through the Web Speech API,
// tested with a fake speechSynthesis — which voice is chosen, when the 🔊 buttons may show,
// what is read (furigana, the book's notation, a word's reading) and at what speed, and that
// a new word or a stop ends the one playing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SPEAK_LABEL_NOTE, VOICE_WAIT_MS, createSpeech, pickJapaneseVoice, preferredRate, speakButton, spokenText, spokenWord,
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
  assert.ok(synth.cancelled >= 2);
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
