// A stand-in for the browser's speechSynthesis, installed before the app loads: a ja-JP voice
// (or none), every utterance recorded in window.__speech.spoken ({ text, lang, voice, rate })
// and every cancel counted, each utterance "read" in a few milliseconds. The app's pronunciation
// (js/speech.js) then behaves as on a device with (or without) a Japanese voice.

/** voices: 'ja' (a Japanese and an English voice), 'none' (English only) or 'unsupported'. */
export async function installFakeSpeech(page, { voices = 'ja' } = {}) {
  await page.addInitScript((kind) => {
    if (kind === 'unsupported') {
      try { delete window.speechSynthesis; } catch { /* not configurable */ }
      Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true });
      Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: undefined, configurable: true });
      return;
    }
    const record = { spoken: [], cancels: 0 };
    window.__speech = record;
    const list = [{ name: 'Samantha', lang: 'en-US', localService: true, default: true, voiceURI: 'samantha' }];
    if (kind === 'ja') list.push({ name: 'Kyoko', lang: 'ja-JP', localService: true, default: false, voiceURI: 'kyoko' });
    class FakeUtterance { constructor(text) { this.text = text; } }
    let current = null;
    const synth = {
      speaking: false, paused: false, pending: false,
      getVoices: () => list,
      speak(utterance) {
        record.spoken.push({ text: utterance.text, lang: utterance.lang, voice: utterance.voice?.name || '', rate: utterance.rate });
        current = utterance;
        synth.speaking = true;
        setTimeout(() => {
          if (current !== utterance) return;
          utterance.onstart?.();
          setTimeout(() => {
            // window.__speechHold keeps the voice reading (a test of what stops it).
            if (current !== utterance || window.__speechHold) return;
            synth.speaking = false;
            current = null;
            utterance.onend?.();
          }, 40);
        }, 5);
      },
      cancel() { record.cancels += 1; synth.speaking = false; current = null; },
      resume() {}, pause() {},
      addEventListener() {}, removeEventListener() {},
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true });
  }, voices);
}

/** What the page has read aloud so far: [{ text, lang, voice, rate }]. */
export const spoken = (page) => page.evaluate(() => window.__speech?.spoken || []);
/** How many times the page stopped the voice. */
export const cancels = (page) => page.evaluate(() => window.__speech?.cancels || 0);
