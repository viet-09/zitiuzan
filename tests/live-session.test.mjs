// The Gemini Live session (js/live.js) against a fake socket, microphone and speaker: the
// handshake, what is sent and when, barge-in, transcripts, and that every way out releases
// the microphone, the audio and the socket, and reports a failure once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveSession } from '../js/live.js';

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

class FakeAudioContext {
  constructor() {
    Object.assign(this, { state: 'running', sampleRate: 48_000, currentTime: 0, destination: {} });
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
}

const CALLBACKS = ['onInputTranscript', 'onOutputTranscript', 'onTranscript', 'onTranscriptSettled', 'onActivityStart',
  'onTurnComplete', 'onInterruption', 'onMicrophoneState', 'onFallback'];

/** A session as js/voice.js makes it, up to the socket being created. */
async function dial() {
  Object.assign(world, { mic: null, contexts: [], played: [], tracksStopped: 0 });
  const track = { stop() { world.tracksStopped += 1; } };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } },
  });
  globalThis.WebSocket = FakeSocket;
  globalThis.AudioContext = FakeAudioContext;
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
  return { session, started, of: (name) => events.filter(([event]) => event === name).map(([, payload]) => payload) };
}

/** ... and through the handshake, with the microphone open. */
async function connect() {
  const call = await dial();
  world.socket.open();
  await world.socket.say({ setupComplete: {} });
  await call.started;
  return call;
}

/** One microphone buffer at a constant level: 0 is silence, 0.5 is speech. */
const hear = (level) => world.mic.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(1024).fill(level) } });
const released = () => {
  assert.equal(world.tracksStopped, 1, 'the microphone is off');
  assert.ok(world.contexts.length === 2 && world.contexts.every((context) => context.state === 'closed'), 'both audio contexts are closed');
};

test('the setup message goes first and alone, and the microphone opens only once the server accepted it', async () => {
  const { session, started, of } = await dial();
  assert.match(world.socket.url, /^wss:\/\/generativelanguage\.googleapis\.com\/ws\/.*v1alpha.*Constrained\?access_token=auth_tokens%2F1$/);
  assert.deepEqual(world.socket.sent, []);
  world.socket.open();
  await settle();
  assert.deepEqual(world.socket.sent, [{ setup: {
    model: 'models/gemini-live',
    generationConfig: { responseModalities: ['AUDIO'] },
    realtimeInputConfig: { activityHandling: 'START_OF_ACTIVITY_INTERRUPTS', automaticActivityDetection: { disabled: false, startOfSpeechSensitivity: 'START_SENSITIVITY_LOW' } },
    systemInstruction: { parts: [{ text: 'Nói tiếng Nhật.' }] },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    contextWindowCompression: { slidingWindow: {} },
  } }]);
  assert.equal(world.mic, null);
  assert.throws(() => session.sendText('早い'), { code: 'session-not-ready' });

  await world.socket.say({ setupComplete: {} });
  assert.equal(await started, session);
  assert.deepEqual(of('onMicrophoneState').map((state) => state.active), [true]);
  // The noise gate holds a ~250 ms pre-roll, so the first frames leave some buffers late.
  for (let i = 0; i < 16; i += 1) hear(0);
  const { audio } = world.socket.sent[1].realtimeInput;
  assert.equal(audio.mimeType, 'audio/pcm;rate=16000');
  assert.ok(Math.abs(atob(audio.data).length / 2 - 1024 / 3) <= 1, '48 kHz in, 16 kHz out');
  await session.stop();
});

test('a typed line and an earlier conversation go into the same session', async () => {
  const { session } = await connect();
  session.sendText('はい。');
  const turns = [{ role: 'user', parts: [{ text: 'こんにちは' }] }];
  session.sendClientContent(turns);
  assert.deepEqual(world.socket.sent.slice(1), [{ realtimeInput: { text: 'はい。' } }, { clientContent: { turns, turnComplete: true } }]);
  // A connection that cannot keep up drops frames instead of queueing seconds of speech.
  world.socket.bufferedAmount = 2 * 1024 * 1024;
  hear(0);
  assert.equal(world.socket.sent.length, 3);
  await session.stop();
});

test('the reply plays back to back, and the learner speaking stops it until the server caught up', async () => {
  const { session, of } = await connect();
  const tenth = btoa('\0\0'.repeat(2400)); // 0.1 s at 24 kHz
  const speak = () => world.socket.say({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: tenth } }] } } });
  await speak();
  await speak();
  assert.deepEqual(world.played.map(({ at }) => at), [0, 0.1]);

  hear(0.5);
  assert.equal(of('onActivityStart').length, 0, 'one loud buffer may be a cough');
  hear(0.5);
  assert.equal(of('onActivityStart').length, 1);
  assert.equal(of('onInterruption').length, 1);
  assert.ok(world.played.every(({ source }) => source.stopped));
  await speak();
  assert.equal(world.played.length, 2, 'the rest of the interrupted reply stays silent');

  await world.socket.say({ serverContent: { interrupted: true } });
  for (let i = 0; i < 4; i += 1) hear(0);
  await speak();
  assert.equal(world.played.length, 3);

  // The server has sent all of this reply and says no more about it: speaking over what is
  // still playing silences that, and not the next reply.
  await world.socket.say({ serverContent: { turnComplete: true } });
  hear(0.5);
  hear(0.5);
  assert.ok(world.played[2].source.stopped);
  for (let i = 0; i < 4; i += 1) hear(0);
  await speak();
  assert.equal(world.played.length, 4);
  await session.stop();
});

test('the noise gate sends silence below the threshold, opens on sustained speech with its pre-roll, and closes after a hangover', async () => {
  const { session, of } = await connect();
  const frames = () => world.socket.sent.filter((message) => message.realtimeInput?.audio)
    .map(({ realtimeInput }) => atob(realtimeInput.audio.data));
  const silent = (frame) => [...frame].every((char) => char === '\0');
  const times = (count, level) => { for (let i = 0; i < count; i += 1) hear(level); };

  // Background noise below the speech threshold never leaves as real audio,
  // but the stream keeps its rhythm with silent frames of the same length.
  times(20, 0.01);
  assert.ok(frames().length >= 3, 'silent frames keep the stream going');
  assert.ok(frames().every(silent), 'below-threshold audio is sent as silence');

  // A single loud click does not open the gate or interrupt.
  const beforeClick = frames().length;
  hear(0.5);
  times(20, 0.01);
  assert.ok(frames().slice(beforeClick).every(silent), 'a lone click stays silence');
  assert.equal(of('onActivityStart').length, 0);

  // Sustained speech opens the gate and the pre-roll (the first loud buffer
  // included) goes out as real audio, so the start of the sentence survives.
  const beforeSpeech = frames().length;
  times(3, 0.5);
  const speech = frames().slice(beforeSpeech);
  assert.ok(speech.some((frame) => !silent(frame)), 'sustained speech is sent as real audio');
  assert.equal(of('onActivityStart').length, 1, 'barge-in still fires on clear speech');

  // A short pause inside the sentence stays real audio (hangover)...
  const beforePause = frames().length;
  times(5, 0.01);
  assert.ok(frames().slice(beforePause).every((frame) => !silent(frame)), 'hangover keeps the gate open');
  // ...then the gate closes again and quiet audio returns to silence.
  times(45, 0.01);
  assert.ok(frames().slice(-3).every(silent), 'the gate closes after the hangover');
  await session.stop();
});

test('transcripts keep their order, and one that comes after the turn ended still joins it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session, of } = await connect();
  await world.socket.say({ serverContent: { inputTranscription: { text: 'こん' } } });
  await world.socket.say({ serverContent: { outputTranscription: { text: 'はい' }, turnComplete: true } });
  await world.socket.say({ serverContent: { inputTranscription: { text: 'にちは' } } });
  assert.deepEqual(of('onTranscript').map(({ direction, text, sequence }) => [direction, text, sequence]), [['input', 'こん', 1], ['output', 'はい', 2], ['input', 'にちは', 3]]);
  assert.deepEqual(of('onInputTranscript').map(({ text }) => text), ['こん', 'にちは']);
  assert.deepEqual(of('onOutputTranscript').map(({ text }) => text), ['はい']);
  assert.equal(of('onTurnComplete')[0].transcriptSnapshot.turnCompleteCount, 1);
  assert.equal(of('onTranscriptSettled').length, 0);
  t.mock.timers.tick(500);
  const { snapshot } = of('onTranscriptSettled')[0];
  assert.deepEqual(snapshot, { sequence: 3, turnCompleteCount: 1 });
  await session.stop();
  assert.equal(of('onTranscriptSettled').length, 1, 'nothing new to settle');
});

test('stopping releases everything once and is not a failure, also before the call was connected', async () => {
  const { session, of } = await connect();
  hear(0);
  await Promise.all([session.stop(), session.stop()]);
  assert.deepEqual(world.socket.sent.at(-1), { realtimeInput: { audioStreamEnd: true } });
  assert.equal(world.socket.closed, 1000);
  released();
  assert.deepEqual(of('onFallback'), []);
  assert.deepEqual(of('onMicrophoneState').map((state) => state.active), [true, false]);

  const early = await dial();
  await early.session.stop();
  await assert.rejects(early.started, { code: 'session-stopped' });
  assert.equal(world.socket.closed, 1000);
  assert.deepEqual(early.of('onFallback'), []);

  // The browser still asks for the microphone: leaving does not wait for the answer, and a
  // late yes is switched off again.
  const asking = await dial();
  const { getUserMedia } = navigator.mediaDevices;
  let allow;
  navigator.mediaDevices.getUserMedia = () => new Promise((resolve) => { allow = () => getUserMedia().then(resolve); });
  world.socket.open();
  await world.socket.say({ setupComplete: {} });
  await asking.session.stop();
  assert.equal(world.socket.closed, 1000);
  await allow();
  await assert.rejects(asking.started, { code: 'session-stopped' });
  assert.equal(world.tracksStopped, 1);
});

test('without the microphone the call is handed over with the reason', async () => {
  const { started, of } = await dial();
  navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Permission denied', 'NotAllowedError'); };
  world.socket.open();
  await world.socket.say({ setupComplete: {} });
  await assert.rejects(started, { code: 'microphone-unavailable' });
  assert.deepEqual(of('onFallback').map(({ error }) => error.message), ['không truy cập được microphone, có thể do bị từ chối quyền']);
  assert.equal(world.socket.closed, 4000);
});

test('a lost, expiring or silent connection is handed over once, with everything released', async (t) => {
  // Safari and Firefox fire error before close when the network drops: still a closed call,
  // the code js/voice.js reconnects on.
  const lost = await connect();
  Object.assign(world.socket, { readyState: 3 });
  world.socket.onerror?.({});
  world.socket.onclose?.({ code: 1006, reason: '', wasClean: false });
  await settle();
  assert.deepEqual(lost.of('onFallback').map(({ error }) => error.code), ['websocket-closed']);
  released();

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const expiring = await connect();
  await world.socket.say({ goAway: { timeLeft: '10s' } });
  assert.deepEqual(expiring.of('onFallback'), [], 'the conversation goes on until the time is up');
  t.mock.timers.tick(10_000);
  await settle();
  assert.deepEqual(expiring.of('onFallback').map(({ error }) => error.code), ['server-go-away']);
  released();

  const silent = await dial();
  world.socket.open();
  t.mock.timers.tick(15_000);
  await assert.rejects(silent.started, { code: 'setup-timeout' });
  assert.deepEqual(silent.of('onFallback').map(({ error }) => error.code), ['setup-timeout']);

  // An error from the server, or something that is not a message, ends the call the same way.
  const refused = await connect();
  await world.socket.say({ error: { message: 'quota' } });
  await settle();
  assert.deepEqual(refused.of('onFallback').map(({ error }) => [error.code, error.message]), [['server-error', 'quota']]);
});
