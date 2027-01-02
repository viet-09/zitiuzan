// v106 (prep): Live pre-roll ~250 ms before the threshold at the real sample
// rate, a throttled microphone meter with the RMS 0.035 tick, and a retry hint
// that only fires when speech was heard and nothing came back. Fake mic/socket.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

Object.defineProperty(globalThis, 'localStorage', { value: createFakeStorage(), configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });

const { createLiveSession, LIVE_RETRY_HINT_DELAY_MS, LIVE_SPEECH_RMS, speechThreshold } = await import('../js/live.js');
const { liveFallbackNotice, micMeterPercent } = await import('../js/voice.js');

const settle = () => new Promise((resolve) => setImmediate(resolve));
const world = {};

class FakeSocket {
  constructor(url) {
    Object.assign(this, { url, readyState: 0, bufferedAmount: 0, sent: [], closed: 0 });
    world.socket = this;
  }

  send(text) { this.sent.push(JSON.parse(text)); }
  close(code) { this.readyState = 3; this.closed = code; }
  open() { this.readyState = 1; this.onopen(); }
  async say(message) { this.onmessage({ data: JSON.stringify(message) }); await settle(); }
}

const node = (extra) => ({ connect() {}, disconnect() {}, ...extra });

function fakeContextClass(sampleRate) {
  return class FakeAudioContext {
    constructor() {
      Object.assign(this, { state: 'running', sampleRate, currentTime: 0, destination: {} });
      world.contexts.push(this);
    }

    createMediaStreamSource() { return node(); }
    createScriptProcessor() { world.mic = node(); return world.mic; }
    createGain() { return node({ gain: { value: 1 } }); }
    createBuffer(channels, length, rate) { return { duration: length / rate, copyToChannel() {} }; }
    createBufferSource() {
      const source = node({ stop() { source.stopped = true; }, start(at) { world.played.push({ at, source }); } });
      return source;
    }

    async close() { this.state = 'closed'; }
  };
}

const CALLBACKS = ['onInputTranscript', 'onOutputTranscript', 'onTranscript', 'onTranscriptSettled',
  'onActivityStart', 'onActivityEnd', 'onModelActivity', 'onRetryHint', 'onTurnComplete', 'onInterruption',
  'onMicrophoneState', 'onMicrophoneLevel', 'onFallback'];

async function connect(sampleRate = 48_000) {
  Object.assign(world, { mic: null, contexts: [], played: [], tracksStopped: 0 });
  const track = { stop() { world.tracksStopped += 1; } };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } },
  });
  globalThis.WebSocket = FakeSocket;
  globalThis.AudioContext = fakeContextClass(sampleRate);
  const events = [];
  const session = createLiveSession({
    accessToken: 'auth_tokens/1',
    model: 'gemini-live',
    systemInstruction: 'Nói tiếng Nhật.',
    callbacks: Object.fromEntries(CALLBACKS.map((name) => [name, (payload) => events.push([name, payload])])),
  });
  const started = session.start();
  started.catch(() => {});
  await settle();
  world.socket.open();
  await world.socket.say({ setupComplete: {} });
  await started;
  return { session, of: (name) => events.filter(([event]) => event === name).map(([, payload]) => payload) };
}

const hear = (level) => world.mic.onaudioprocess({
  inputBuffer: { getChannelData: () => new Float32Array(1024).fill(level) },
});
const times = (count, level) => { for (let i = 0; i < count; i += 1) hear(level); };
/** Peak |PCM16| of each audio frame sent so far. */
const framePeaks = () => world.socket.sent.filter((message) => message.realtimeInput?.audio)
  .map(({ realtimeInput }) => {
    const bytes = Buffer.from(realtimeInput.audio.data, 'base64');
    let peak = 0;
    for (let i = 0; i + 1 < bytes.length; i += 2) peak = Math.max(peak, Math.abs(bytes.readInt16LE(i)));
    return peak;
  });

for (const sampleRate of [48_000, 44_100, 16_000]) {
  test(`v106: pre-roll keeps ~250 ms before the threshold at ${sampleRate} Hz`, async () => {
    const { session } = await connect(sampleRate);
    const bufferMs = 1024 / sampleRate * 1000;
    // Silence, then a quiet sentence head below the threshold, then clear speech.
    times(30, 0);
    times(30, 0.02);
    times(2, 0.5);
    const peaks = framePeaks();
    const firstLoud = peaks.findIndex((peak) => peak > 2000);
    assert.ok(firstLoud > 0, 'clear speech went out as real audio');
    // Real (non-silent, still quiet) frames immediately before the first loud one.
    let quietBefore = 0;
    for (let i = firstLoud - 1; i >= 0 && peaks[i] > 0 && peaks[i] <= 2000; i -= 1) quietBefore += 1;
    assert.ok(quietBefore * bufferMs >= 240,
      `${quietBefore} quiet frames = ${Math.round(quietBefore * bufferMs)} ms before the threshold, want ~250 ms`);
    assert.ok(quietBefore * bufferMs < 340, 'pre-roll is ~250 ms, not an unbounded queue');
    await session.stop();
  });
}

test('v106: a lone click still never opens the gate, and barge-in still interrupts', async () => {
  const { session, of } = await connect(48_000);
  times(20, 0);
  hear(0.5); // click: one loud buffer
  times(30, 0.01);
  assert.ok(framePeaks().every((peak) => peak === 0), 'click and quiet audio stay silence');
  assert.equal(of('onActivityStart').length, 0);

  const tenth = btoa('\0\0'.repeat(2400));
  await world.socket.say({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: tenth } }] } } });
  assert.equal(world.played.length, 1);
  assert.ok(of('onModelActivity').length >= 1, 'model audio is signalled');
  hear(0.5);
  hear(0.5);
  assert.equal(of('onActivityStart').length, 1, 'clear speech is activity');
  assert.equal(of('onInterruption').length, 1, 'barge-in still interrupts');
  assert.ok(world.played[0].source.stopped);
  times(4, 0);
  assert.equal(of('onActivityEnd').length, 1, 'speech end is signalled once');
  times(4, 0);
  assert.equal(of('onActivityEnd').length, 1);
  await session.stop();
});

test('v106: microphone level is throttled, carries the 0.035 threshold and the window peak', async () => {
  const { session, of } = await connect(48_000);
  // One loud buffer inside the first ~100 ms window: the meter must show it.
  hear(0.01); hear(0.01); hear(0.5); hear(0.01); hear(0.01);
  const first = of('onMicrophoneLevel');
  assert.equal(first.length, 1, 'one level event per ~100 ms, not per buffer');
  assert.equal(first[0].threshold, 0.035);
  assert.ok(Math.abs(first[0].rms - 0.5) < 0.01, `peak rms ${first[0].rms}`);
  times(45, 0.01);
  const levels = of('onMicrophoneLevel');
  assert.ok(levels.length <= 11, `50 buffers (~1 s) gave ${levels.length} level events, want ~10`);
  assert.ok(levels.slice(1).every(({ rms }) => Math.abs(rms - 0.01) < 0.005));
  await session.stop();
  assert.equal(of('onMicrophoneLevel').at(-1).rms, 0, 'meter zeroes when the microphone stops');
});

test('v106: meter scale puts the 0.035 tick at its true proportion', () => {
  assert.equal(micMeterPercent(0), 0);
  assert.equal(micMeterPercent(-1), 0);
  for (const threshold of [0.012, LIVE_SPEECH_RMS]) {
    assert.ok(micMeterPercent(threshold) >= 8 && micMeterPercent(threshold) < 50, 'threshold tick is visible, not squeezed at an edge');
  }
  assert.equal(micMeterPercent(10), 100);
});

test('v106: retry hint fires once per turn after the wait, only with no response', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.ok(LIVE_RETRY_HINT_DELAY_MS >= 3000 && LIVE_RETRY_HINT_DELAY_MS <= 8000, 'a reasonable wait');
  const { session, of } = await connect(48_000);
  const speak = () => { hear(0.5); hear(0.5); times(4, 0); };

  // Speech, then silence from the AI: one hint after the delay, never twice.
  speak();
  t.mock.timers.tick(LIVE_RETRY_HINT_DELAY_MS - 1);
  assert.equal(of('onRetryHint').length, 0, 'no hint while the AI may still be thinking');
  t.mock.timers.tick(1);
  assert.equal(of('onRetryHint').length, 1);
  t.mock.timers.tick(60_000);
  assert.equal(of('onRetryHint').length, 1, 'at most once per turn');
  // Speaking again in the same turn (no turnComplete yet) earns no second hint.
  speak();
  t.mock.timers.tick(60_000);
  assert.equal(of('onRetryHint').length, 1);

  // After the turn completes, a later silent turn may hint again.
  await world.socket.say({ serverContent: { turnComplete: true } });
  speak();
  t.mock.timers.tick(LIVE_RETRY_HINT_DELAY_MS);
  assert.equal(of('onRetryHint').length, 2);
  await session.stop();
});

test('v106: no retry hint when a transcript or the model responds in time', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session, of } = await connect(48_000);
  const speak = () => { hear(0.5); hear(0.5); times(4, 0); };

  // Input transcript arrives while waiting: the AI heard, no hint.
  speak();
  t.mock.timers.tick(1000);
  await world.socket.say({ serverContent: { inputTranscription: { text: 'はい' } } });
  t.mock.timers.tick(60_000);
  assert.equal(of('onRetryHint').length, 0);
  await world.socket.say({ serverContent: { turnComplete: true } });

  // Model audio while the learner is still speaking also suppresses it.
  hear(0.5); hear(0.5);
  const tenth = btoa('\0\0'.repeat(2400));
  await world.socket.say({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: tenth } }] } } });
  times(4, 0);
  t.mock.timers.tick(60_000);
  assert.equal(of('onRetryHint').length, 0);
  await world.socket.say({ serverContent: { turnComplete: true } });

  // Speaking again cancels a pending hint.
  speak();
  t.mock.timers.tick(1000);
  hear(0.5); hear(0.5);
  t.mock.timers.tick(60_000);
  assert.equal(of('onRetryHint').length, 0, 'resumed speech cancels the pending hint');
  times(4, 0);
  t.mock.timers.tick(LIVE_RETRY_HINT_DELAY_MS);
  assert.equal(of('onRetryHint').length, 1, 'then silence after that speech hints once');
  await session.stop();
  t.mock.timers.tick(60_000);
  assert.equal(of('onRetryHint').length, 1, 'stopping drops the timer');
});

// v113: the level that counts as speech follows the room, so a quiet speaker is heard. 0.035 is its
// maximum, and the level while the AI speaks.
/** Audio frames sent that are not silence. */
const realFrames = () => framePeaks().filter((peak) => peak > 0).length;
const SECOND = 48_000 / 1024;

test('v113: speech is three times the quietest recent tenth of a second, between 0.012 and 0.035', () => {
  assert.equal(speechThreshold([]), LIVE_SPEECH_RMS);
  assert.equal(speechThreshold(Array(4).fill(0.001)), LIVE_SPEECH_RMS, 'half a second is too little to judge a room');
  assert.equal(speechThreshold(Array(5).fill(0.001)), 0.012);
  assert.ok(Math.abs(speechThreshold(Array(5).fill(0.006)) - 0.018) < 1e-9);
  assert.equal(speechThreshold(Array(5).fill(0.02)), LIVE_SPEECH_RMS);
  assert.ok(Math.abs(speechThreshold([0.03, 0.03, 0.03, 0.03, 0.005]) - 0.015) < 1e-9, 'speech in between does not raise it');
});

test('v113: a quiet speaker in a quiet room is heard, and the meter shows the level that counts', async () => {
  const { session, of } = await connect();
  times(60, 0.003);
  assert.equal(of('onMicrophoneLevel').at(-1).threshold, 0.012);
  assert.equal(realFrames(), 0);
  times(20, 0.02);
  assert.equal(of('onActivityStart').length, 1);
  assert.ok(realFrames() > 10);
  for (let i = 0; i < 10; i += 1) { times(80, 0.02); times(10, 0.003); }
  assert.equal(of('onMicrophoneLevel').at(-1).threshold, 0.012, 'twenty seconds of speech with short pauses stay speech');
  await session.stop();
  assert.equal(of('onMicrophoneLevel').at(-1).threshold, LIVE_SPEECH_RMS);
});

test('v113: steady noise never counts as speech, at any level below 0.035', async () => {
  for (const noise of [0.002, 0.008, 0.012, 0.02, 0.034]) {
    const { session, of } = await connect();
    times(Math.round(12 * SECOND), noise);
    assert.equal(of('onActivityStart').length, 0, `noise ${noise}`);
    assert.equal(realFrames(), 0, `noise ${noise}`);
    await session.stop();
  }
});

test('v113: a noisy room keeps 0.035, and a click in a quiet one still opens nothing', async () => {
  const noisy = await connect();
  times(300, 0.015); times(20, 0.03);
  assert.equal(realFrames(), 0);
  await noisy.session.stop();
  const quiet = await connect();
  times(60, 0.003); hear(0.5); times(60, 0.003);
  assert.equal(quiet.of('onActivityStart').length, 0);
  assert.equal(realFrames(), 0);
  await quiet.session.stop();
});

test('v113: noise that starts later closes the gate again within six seconds', async () => {
  const { session } = await connect();
  times(60, 0.003);
  times(Math.ceil(6 * SECOND), 0.02);
  const sent = realFrames();
  times(60, 0.02);
  assert.equal(realFrames(), sent);
  await session.stop();
});

test('v113: the AI\'s own voice from the speaker does not interrupt it, nor for half a second after', async () => {
  const { session, of } = await connect();
  times(60, 0.003);
  const tenth = btoa('\0\0'.repeat(2400));
  await world.socket.say({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: tenth } }] } } });
  times(100, 0.03);
  assert.equal(of('onActivityStart').length, 0);
  assert.equal(of('onInterruption').length, 0);
  await world.socket.say({ serverContent: { turnComplete: true } });
  world.played[0].source.onended();
  times(22, 0.03);
  assert.equal(of('onActivityStart').length, 0, 'echo tail');
  times(20, 0.003); times(12, 0.02);
  assert.equal(of('onActivityStart').length, 1, 'then a quiet answer is heard');
  await session.stop();
});

const tenthOfReply = () => world.socket.say({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: btoa('\0\0'.repeat(2400)) } }] } } });

test('v113: a soft noise while the AI gets ready does not cost the start of its reply, a clear voice still stops it', async () => {
  for (const noise of [6, 60]) {
    const { session } = await connect();
    times(60, 0.003); times(20, 0.1); times(6, 0.003);
    times(noise, 0.02);
    for (let i = 0; i < 3; i += 1) await tenthOfReply();
    assert.equal(world.played.length, 3, `${noise} buffers of noise`);
    await session.stop();
  }
  const { session } = await connect();
  times(60, 0.003); times(20, 0.02); times(4, 0.1);
  await tenthOfReply();
  assert.equal(world.played.length, 0, 'the learner goes on talking');
  times(4, 0.003);
  await tenthOfReply();
  assert.equal(world.played.length, 1, 'and the reply goes on once they stop');
  await session.stop();
});

test('v113: a short soft noise is no turn of the learner, a soft sentence is', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session, of } = await connect();
  times(60, 0.003); times(6, 0.02); times(10, 0.003);
  t.mock.timers.tick(60_000);
  assert.equal(of('onActivityStart').length, 0);
  assert.equal(of('onRetryHint').length, 0);
  // Syllables with short gaps between them.
  for (let i = 0; i < 4; i += 1) { times(4, 0.02); times(2, 0.005); }
  times(10, 0.003);
  assert.equal(of('onActivityStart').length, 1);
  assert.equal(of('onActivityEnd').length, 1);
  t.mock.timers.tick(LIVE_RETRY_HINT_DELAY_MS);
  assert.equal(of('onRetryHint').length, 1);
  await session.stop();
});

test('v113: a live call that does not open says what the learner can do, not what broke inside', () => {
  const live = (message, code) => Object.assign(new Error(message), { name: 'LiveSessionError', code });
  assert.equal(liveFallbackNotice(null), 'Đang dùng chế độ ghi rồi gửi.');
  for (const inside of [live('Kết nối Gemini Live đã đóng: API key not valid.', 'websocket-closed'), new TypeError("Cannot read properties of undefined (reading 'x')"),
    new Error('Không thể tạo access token cho Gemini Live')]) {
    assert.equal(liveFallbackNotice(inside), 'Chưa mở được trò chuyện trực tiếp. Đã chuyển sang chế độ ghi rồi gửi.');
  }
  assert.match(liveFallbackNotice(live('x', 'microphone-unavailable')), /cho phép trang này dùng micro/);
  assert.match(liveFallbackNotice(new Error('Bạn đã dùng hết lượt AI hôm nay.')), /trực tiếp\. Bạn đã dùng hết lượt AI hôm nay\. Đã chuyển/);
});
