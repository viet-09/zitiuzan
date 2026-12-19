// Nhại theo (js/shadowing.js): the recorder's state machine with a fake MediaRecorder and
// microphone, what the browser can do, segment keys and the take stores.
import test from 'node:test';
import assert from 'node:assert/strict';

const {
  MAX_TAKES, STATE_TEXT, createMemoryTakeStore, createRecorder, failureState, keepLatest, microphonePresent, parseSegmentKey,
  pickMimeType, recordingSupport, segmentKey, takeStore,
} = await import('../js/shadowing.js');
const { STORAGE_OWNER_KEY } = await import('../js/account-storage.js');

class FakeTrack {
  constructor() { this.stopped = false; }
  stop() { this.stopped = true; }
}
class FakeStream {
  constructor() { this.tracks = [new FakeTrack()]; }
  getTracks() { return this.tracks; }
}
function fakeMedia({ fail = null } = {}) {
  const calls = [];
  return {
    calls,
    streams: [],
    async getUserMedia(constraints) {
      calls.push(constraints);
      if (fail) throw Object.assign(new Error(fail), { name: fail });
      const stream = new FakeStream();
      this.streams.push(stream);
      return stream;
    },
    async enumerateDevices() { return [{ kind: 'audioinput' }]; },
  };
}
function fakeRecorderClass({ supported = ['audio/webm;codecs=opus'], throwOnStart = false } = {}) {
  const instances = [];
  class FakeMediaRecorder {
    static isTypeSupported(type) { return supported.includes(type); }
    constructor(stream, options = {}) {
      this.stream = stream;
      this.mimeType = options.mimeType || 'audio/webm';
      this.state = 'inactive';
      instances.push(this);
    }
    start() {
      if (throwOnStart) throw new Error('nope');
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob(['voice'], { type: this.mimeType }) });
      queueMicrotask(() => this.onstop?.());
    }
  }
  FakeMediaRecorder.instances = instances;
  return FakeMediaRecorder;
}
const manualTimers = () => {
  const pending = [];
  return {
    pending,
    setTimeout: (fn, ms) => { pending.push({ fn, ms }); return pending.length; },
    clearTimeout: (id) => { if (pending[id - 1]) pending[id - 1].fn = null; },
    fire() { pending.splice(0).forEach((entry) => entry.fn?.()); },
  };
};

test('what the browser can do', () => {
  assert.equal(recordingSupport({}).ok, false);
  assert.match(recordingSupport({}).reason, /MediaRecorder/);
  assert.match(recordingSupport({ MediaRecorder: class {}, navigator: {}, isSecureContext: false }).reason, /https/);
  assert.match(recordingSupport({ MediaRecorder: class {}, navigator: {} }).reason, /micro/);
  assert.deepEqual(recordingSupport({ MediaRecorder: class {}, navigator: { mediaDevices: { getUserMedia() {} } } }), { ok: true, reason: '' });
  assert.equal(pickMimeType(fakeRecorderClass({ supported: ['audio/mp4'] })), 'audio/mp4');
  assert.equal(pickMimeType(class {}), '');
  assert.equal(pickMimeType(fakeRecorderClass({ supported: [] })), '');
});

test('a microphone is looked for without asking for it', async () => {
  assert.equal(await microphonePresent({ enumerateDevices: async () => [{ kind: 'videoinput' }] }), false);
  assert.equal(await microphonePresent({ enumerateDevices: async () => [{ kind: 'audioinput' }] }), true);
  assert.equal(await microphonePresent({ enumerateDevices: async () => { throw new Error('x'); } }), null);
  assert.equal(await microphonePresent(undefined), null);
});

test('recording: idle → requesting → recording → stopping → idle, with the microphone released', async () => {
  const media = fakeMedia();
  const Recorder = fakeRecorderClass();
  let clock = 1000;
  const timers = manualTimers();
  const recorder = createRecorder({ mediaDevices: media, Recorder, now: () => clock, timers });
  const states = [];
  recorder.subscribe((state) => states.push(state));
  assert.equal(recorder.state, 'idle');
  const pending = recorder.start();
  assert.equal(recorder.state, 'requesting');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(recorder.state, 'recording');
  assert.equal(media.calls.length, 1, 'the microphone is asked for once, on start');
  assert.equal(Recorder.instances[0].mimeType, 'audio/webm;codecs=opus');
  assert.equal(await recorder.start(), null, 'a second start while recording does nothing');
  clock += 2500;
  assert.equal(recorder.elapsedMs, 2500);
  recorder.stop();
  const take = await pending;
  assert.equal(take.ms, 2500);
  assert.equal(take.mime, 'audio/webm;codecs=opus');
  assert.equal(await take.blob.text(), 'voice');
  assert.deepEqual(states, ['requesting', 'recording', 'stopping', 'idle']);
  assert.ok(media.streams[0].tracks.every((track) => track.stopped), 'the microphone is let go');
  assert.equal(timers.pending.filter((entry) => entry.fn).length, 0, 'the time limit is cleared');
});

test('a take stops by itself at the time limit', async () => {
  const timers = manualTimers();
  const recorder = createRecorder({ mediaDevices: fakeMedia(), Recorder: fakeRecorderClass(), timers, maxMs: 5000 });
  const pending = recorder.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(timers.pending[0].ms, 5000);
  timers.fire();
  const take = await pending;
  assert.ok(take?.blob);
  assert.equal(recorder.state, 'idle');
});

test('a refused, missing or busy microphone is its own state, and a new start tries again', async () => {
  assert.equal(failureState({ name: 'NotAllowedError' }), 'denied');
  assert.equal(failureState({ name: 'SecurityError' }), 'denied');
  assert.equal(failureState({ name: 'NotFoundError' }), 'nomic');
  assert.equal(failureState({ name: 'NotReadableError' }), 'busy');
  assert.equal(failureState(new Error('x')), 'error');
  for (const state of ['denied', 'nomic', 'busy', 'error']) assert.ok(STATE_TEXT[state]);

  const media = fakeMedia({ fail: 'NotAllowedError' });
  const recorder = createRecorder({ mediaDevices: media, Recorder: fakeRecorderClass(), timers: manualTimers() });
  assert.equal(await recorder.start(), null);
  assert.equal(recorder.state, 'denied');
  assert.equal(await recorder.start(), null);
  assert.equal(media.calls.length, 2, 'the learner can try again after allowing the microphone');
  const missing = createRecorder({ mediaDevices: fakeMedia({ fail: 'NotFoundError' }), Recorder: fakeRecorderClass(), timers: manualTimers() });
  await missing.start();
  assert.equal(missing.state, 'nomic');
});

test('without MediaRecorder or getUserMedia the recorder is unsupported and never asks', async () => {
  const media = fakeMedia();
  const noRecorder = createRecorder({ mediaDevices: media, Recorder: undefined });
  assert.equal(noRecorder.state, 'unsupported');
  assert.equal(await noRecorder.start(), null);
  assert.equal(media.calls.length, 0);
  assert.equal(createRecorder({ mediaDevices: {}, Recorder: fakeRecorderClass() }).state, 'unsupported');
  assert.doesNotThrow(() => noRecorder.stop());
  assert.doesNotThrow(() => noRecorder.cancel());
});

test('cancel throws the take away and releases the microphone, also while the browser is still asking', async () => {
  const media = fakeMedia();
  const recorder = createRecorder({ mediaDevices: media, Recorder: fakeRecorderClass(), timers: manualTimers() });
  const pending = recorder.start();
  await new Promise((resolve) => setImmediate(resolve));
  recorder.cancel();
  assert.equal(await pending, null);
  assert.ok(media.streams[0].tracks[0].stopped);
  assert.equal(recorder.state, 'idle');

  const asking = createRecorder({ mediaDevices: media, Recorder: fakeRecorderClass(), timers: manualTimers() });
  const early = asking.start();
  asking.stop();
  assert.equal(await early, null);
  assert.ok(media.streams[1].tracks[0].stopped, 'a stream granted after the stop is let go at once');
  assert.equal(asking.state, 'idle');
});

test('a recorder that fails to start ends in error and lets go of the microphone', async () => {
  const media = fakeMedia();
  const recorder = createRecorder({ mediaDevices: media, Recorder: fakeRecorderClass({ throwOnStart: true }), timers: manualTimers() });
  assert.equal(await recorder.start(), null);
  assert.equal(recorder.state, 'error');
  assert.ok(media.streams[0].tracks[0].stopped);
});

test('segment keys: the track and its A–B loop to a tenth of a second', () => {
  assert.equal(segmentKey('cd1/25.mp3', { a: 12.345, b: 15.01 }), 'cd1/25.mp3@12.3-15.0');
  assert.equal(segmentKey('cd1/25.mp3', null), 'cd1/25.mp3@all');
  assert.equal(segmentKey('cd1/25.mp3', { a: 3, b: null }), 'cd1/25.mp3@all');
  assert.deepEqual(parseSegmentKey('cd1/25.mp3@12.3-15.0'), { track: 'cd1/25.mp3', a: 12.3, b: 15 });
  assert.deepEqual(parseSegmentKey('cd1/25.mp3@all'), { track: 'cd1/25.mp3', a: null, b: null });
  assert.equal(parseSegmentKey('nope'), null);
});

test('only the newest takes of a segment are kept', async () => {
  const { kept, dropped } = keepLatest([{ id: 'a', at: 1 }, { id: 'b', at: 3 }, { id: 'c', at: 2 }, { id: 'd', at: 4 }], 3);
  assert.deepEqual(kept.map((take) => take.id), ['d', 'b', 'c']);
  assert.deepEqual(dropped.map((take) => take.id), ['a']);

  const store = createMemoryTakeStore();
  const seg = segmentKey('cd1/25.mp3', { a: 1, b: 3 });
  for (let index = 1; index <= MAX_TAKES + 2; index += 1) await store.add(seg, { blob: new Blob([String(index)]), ms: index * 100, at: index });
  const list = await store.list(seg);
  assert.equal(list.length, MAX_TAKES);
  assert.deepEqual(list.map((take) => take.ms), [500, 400, 300]);
  await store.add(segmentKey('cd1/25.mp3', null), { blob: new Blob(['x']), ms: 1, at: 9 });
  const segments = await store.segments('cd1/25.mp3');
  assert.deepEqual(segments.map((entry) => [entry.a, entry.count]), [[null, 1], [1, 3]]);
  await store.remove(list[0].id);
  assert.equal((await store.list(seg)).length, 2);
  await store.clear();
  assert.equal(await store.count(), 0);
});

test('preview and signed-out visitors get the memory store, an account its device store', () => {
  const owned = { getItem: (key) => (key === STORAGE_OWNER_KEY ? 'user-1' : null) };
  const fakeIdb = { open() { throw new Error('not opened until used'); } };
  assert.equal(takeStore({ preview: true, storage: owned, indexedDB: fakeIdb }).kind, 'memory');
  assert.equal(takeStore({ preview: false, storage: { getItem: () => null }, indexedDB: fakeIdb }).kind, 'memory');
  assert.equal(takeStore({ preview: false, storage: owned, indexedDB: undefined }).kind, 'memory');
  const device = takeStore({ preview: false, storage: owned, indexedDB: fakeIdb });
  assert.equal(device.kind, 'device');
  assert.equal(takeStore({ preview: false, storage: owned, indexedDB: fakeIdb }), device, 'one store per account');
  const other = takeStore({ preview: false, storage: { getItem: () => 'user-2' }, indexedDB: fakeIdb });
  assert.notEqual(other, device);
});

test('a device store that cannot open IndexedDB (private browsing) keeps the take in the tab instead of losing it (v54)', async () => {
  const owned = { getItem: (key) => (key === STORAGE_OWNER_KEY ? 'user-private' : null) };
  const brokenIdb = { open() { throw Object.assign(new Error('A mutation operation was attempted on a database that did not allow mutations.'), { name: 'InvalidStateError' }); } };
  const store = takeStore({ preview: false, storage: owned, indexedDB: brokenIdb });
  assert.equal(store.kind, 'device');
  const seg = segmentKey('cd1/25.mp3', { a: 1, b: 3 });
  const kept = await store.add(seg, { blob: new Blob(['voice']), ms: 900, at: 5 });
  assert.equal(kept.length, 1, 'the take is kept');
  assert.equal(store.kind, 'memory', 'and the view can say it lives in this tab only');
  assert.equal((await store.list(seg)).length, 1);
  assert.deepEqual((await store.segments('cd1/25.mp3')).map((entry) => entry.count), [1]);
});
