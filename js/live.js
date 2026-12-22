// Gemini Live API transport for browser voice conversations.
//
// One instance is one call: connect, wait for setupComplete, open the microphone, then
// stream PCM16 both ways until stop() or a failure. Make a new one for the next call.
//
// Usage from voice.js: mint a short-lived ephemeral token via the
// mint-live-token Edge Function (see js/voice.js), then:
//   const live = createLiveSession({
//     accessToken,
//     model: settings.liveModel,
//     systemInstruction,
//     callbacks: {
//       onInputTranscript: ({ text }) => { /* update learner caption */ },
//       onOutputTranscript: ({ text }) => { /* update model caption */ },
//       // Transcription messages may arrive after turnComplete. Persist by
//       // idempotently upserting every onTranscript event. onTranscriptSettled
//       // is only a non-final UI debounce and may be followed by more text.
//       onTranscript: ({ direction, text, sequence }) => { /* upsert caption */ },
//       onTranscriptSettled: ({ snapshot }) => { /* render quiet snapshot */ },
//       onFallback: ({ error }) => { /* switch to record -> send */ },
//     },
//   });
//   await live.start(); // connect, wait for setupComplete, then open the mic
//   await live.stop();

const LIVE_INPUT_SAMPLE_RATE = 16000;
const LIVE_OUTPUT_SAMPLE_RATE = 24000;

// Ephemeral access tokens are only supported on v1alpha (unlike the rest of
// this app's Gemini calls, which stay on v1beta) — see
// https://ai.google.dev/gemini-api/docs/ephemeral-tokens
const LIVE_ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained';
const SOCKET_OPEN = 1;
const SETUP_TIMEOUT_MS = 15000;
const PROCESSOR_BUFFER_SIZE = 1024;
const MAX_BUFFERED_BYTES = 1024 * 1024;
const TRANSCRIPT_SETTLE_MS = 500;
const GO_AWAY_MARGIN_MS = 250;
/** Louder than this for SPEECH_BUFFERS microphone buffers in a row is the learner speaking. */
const SPEECH_RMS = 0.035;
const SPEECH_BUFFERS = 2;
const MICROPHONE = Object.freeze({
  channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
});

const audioContextClass = () => globalThis.AudioContext || globalThis.webkitAudioContext;

/** Whether this browser can hold a call, without asking for any permission. */
export function isLiveSupported() {
  return typeof WebSocket !== 'undefined' && Boolean(audioContextClass())
    && typeof globalThis.navigator?.mediaDevices?.getUserMedia === 'function';
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function float32ToPcm16Bytes(samples) {
  const view = new DataView(new ArrayBuffer(samples.length * 2));
  for (let i = 0; i < samples.length; i += 1) {
    const sample = Math.min(1, Math.max(-1, samples[i]));
    view.setInt16(i * 2, Math.round(sample * (sample < 0 ? 0x8000 : 0x7fff)), true);
  }
  return new Uint8Array(view.buffer);
}

function base64Pcm16ToFloat32(value) {
  const bytes = Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(Math.floor(bytes.length / 2));
  for (let i = 0; i < samples.length; i += 1) {
    const sample = view.getInt16(i * 2, true);
    samples[i] = sample / (sample < 0 ? 0x8000 : 0x7fff);
  }
  return samples;
}

function audioRms(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

async function closeContext(context) {
  if (!context || context.state === 'closed') return;
  try {
    await context.close();
  } catch {
    // The browser may already be closing it.
  }
}

/** Streaming linear resampler that keeps its fractional position across callbacks. */
class StreamingResampler {
  constructor(sourceRate, targetRate) {
    this.ratio = sourceRate / targetRate;
    this.buffer = new Float32Array(0);
    this.position = 0;
    this.downsampling = sourceRate > targetRate;
    this.filterAlpha = 1 - Math.exp((-2 * Math.PI * targetRate * 0.45) / sourceRate);
    this.filterA = 0;
    this.filterB = 0;
    this.filterReady = false;
  }

  process(input) {
    let source = input;
    if (this.downsampling) {
      source = new Float32Array(input.length);
      if (!this.filterReady) {
        this.filterA = input[0];
        this.filterB = input[0];
        this.filterReady = true;
      }
      for (let i = 0; i < input.length; i += 1) {
        this.filterA += this.filterAlpha * (input[i] - this.filterA);
        this.filterB += this.filterAlpha * (this.filterA - this.filterB);
        source[i] = this.filterB;
      }
    }

    const joined = new Float32Array(this.buffer.length + source.length);
    joined.set(this.buffer, 0);
    joined.set(source, this.buffer.length);

    const output = [];
    let position = this.position;
    while (position + 1 < joined.length) {
      const index = Math.floor(position);
      const fraction = position - index;
      output.push(joined[index] + (joined[index + 1] - joined[index]) * fraction);
      position += this.ratio;
    }

    const consumed = Math.floor(position);
    this.buffer = joined.slice(Math.min(consumed, joined.length));
    this.position = Math.max(0, position - consumed);
    return Float32Array.from(output);
  }
}

/** `code` says what happened (js/voice.js reconnects on some); `message` is shown to the learner. */
class LiveSessionError extends Error {
  constructor(message, code, cause) {
    super(message, { cause });
    this.name = 'LiveSessionError';
    this.code = code;
  }
}

const asLiveError = (error, code, message) => (error instanceof LiveSessionError ? error : new LiveSessionError(message, code, error));
const stoppedError = () => new LiveSessionError('Phiên Gemini Live đã dừng.', 'session-stopped');

class LiveSession {
  constructor({ accessToken, model, systemInstruction, callbacks }) {
    this.accessToken = accessToken;
    this.model = model.startsWith('models/') ? model : `models/${model}`;
    this.systemInstruction = systemInstruction;
    this.callbacks = callbacks;

    // idle → connecting → ready → closed (stop) or failed. The last two are final: whatever
    // was still on its way when the call ended finds it inactive and does nothing.
    this.state = 'idle';
    this.socket = null;
    this.stream = null;
    this.inputContext = null;
    this.inputSource = null;
    this.processor = null;
    this.silentGain = null;
    this.resampler = null;
    this.outputContext = null;
    this.playbackSources = new Set();
    this.nextPlaybackTime = 0;

    this._connected = null;
    this._stopping = null;
    this._failing = null;
    this._fatalError = null;
    this._goAwayError = null;
    this._setupTimer = null;
    this._goAwayTimer = null;
    this._transcriptTimer = null;
    this._messageQueue = Promise.resolve();
    this._loudBuffers = 0;
    this._quietBuffers = 0;
    this._learnerSpeaking = false;
    this._suppressOutput = false;
    this._awaitingServerInterruption = false;
    this._modelResponseActive = false;
    this._transcriptSequence = 0;
    this._turnCompleteCount = 0;
    this._settled = { sequence: 0, turnCompleteCount: 0 };
  }

  get active() {
    return this.state === 'connecting' || this.state === 'ready';
  }

  get ready() {
    return this.state === 'ready' && this.socket?.readyState === SOCKET_OPEN;
  }

  /** Connect, unlock audio playback, wait for setupComplete, and start always-on mic input. */
  async start() {
    if (this.state !== 'idle') {
      throw new LiveSessionError('Phiên Gemini Live chỉ dùng được một lần; hãy tạo phiên mới.', 'session-not-reusable');
    }
    this.state = 'connecting';
    try {
      await this._ensureOutputContext();
      if (this.active) await this._connect();
      if (this.ready) await this._openMicrophone();
      if (!this.ready) throw stoppedError();
      return this;
    } catch (error) {
      const liveError = asLiveError(error, 'live-start-failed', 'Không mở được phiên Gemini Live.');
      if (this.state !== 'closed') await this._abort(liveError);
      throw this._fatalError || liveError;
    }
  }

  /** End the call and release everything. Safe to call again, and while it is still connecting. */
  stop() {
    if (this._failing) return this._failing;
    this._stopping ||= this._stop();
    return this._stopping;
  }

  /** A line the learner typed, in the same call. */
  sendText(text) {
    this._send({ realtimeInput: { text } });
  }

  /** The conversation so far, for a call that continues an earlier one. */
  sendClientContent(turns) {
    this._send({ clientContent: { turns, turnComplete: true } });
  }

  _send(payload) {
    if (!this.ready) throw new LiveSessionError('Kết nối Gemini Live chưa sẵn sàng.', 'session-not-ready');
    this.socket.send(JSON.stringify(payload));
  }

  async _stop() {
    if (this.ready && this.processor) this._send({ realtimeInput: { audioStreamEnd: true } });
    this.state = 'closed';
    this._connected?.reject(stoppedError());
    await this._release(1000, 'client-stop');
  }

  /** The first failure ends the call. The fallback comes last: it may open the microphone again. */
  _abort(error) {
    this._failing ||= (async () => {
      this._fatalError = error;
      this.state = 'failed';
      await this._release(4000, 'live-failure');
      this._connected?.reject(error);
      this._emit('onFallback', { error });
    })();
    return this._failing;
  }

  /** Let go of the timers, the speaker, the socket and the microphone. */
  async _release(code, reason) {
    clearTimeout(this._setupTimer);
    clearTimeout(this._goAwayTimer);
    clearTimeout(this._transcriptTimer);
    this._clearPlayback();
    const { socket, outputContext } = this;
    this.socket = null;
    this.outputContext = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.close(code, reason);
    }
    await Promise.all([this._releaseMicrophone(), closeContext(outputContext)]);
    this._settleTranscript();
  }

  // --- connection ---

  /** Open the socket; resolves once the server acknowledges the setup message. */
  _connect() {
    const connected = new Promise((resolve, reject) => { this._connected = { resolve, reject }; });
    const socket = new WebSocket(`${LIVE_ENDPOINT}?access_token=${encodeURIComponent(this.accessToken)}`);
    this.socket = socket;
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => {
      // Protocol invariant: setup must be the first and only first message.
      socket.send(JSON.stringify(this._setupMessage()));
      this._armSetupTimer();
    };
    socket.onmessage = (event) => this._enqueueMessage(event.data);
    // No onerror: the browser always fires close after it. Taking the error for a failure of
    // its own kept a dropped call from reconnecting where both fire (Safari, Firefox).
    socket.onclose = ({ reason }) => {
      void this._abort(this._goAwayError
        || new LiveSessionError(`Kết nối Gemini Live đã đóng${reason ? `: ${reason}` : ''}.`, 'websocket-closed'));
    };
    this._armSetupTimer();
    return connected;
  }

  /** Covers opening the socket, then again the setup handshake. */
  _armSetupTimer() {
    clearTimeout(this._setupTimer);
    this._setupTimer = setTimeout(() => {
      void this._abort(new LiveSessionError('Gemini Live không phản hồi đúng hạn.', 'setup-timeout'));
    }, SETUP_TIMEOUT_MS);
  }

  _setupMessage() {
    return {
      setup: {
        model: this.model,
        generationConfig: { responseModalities: ['AUDIO'] },
        realtimeInputConfig: {
          activityHandling: 'START_OF_ACTIVITY_INTERRUPTS',
          automaticActivityDetection: { disabled: false },
        },
        systemInstruction: { parts: [{ text: this.systemInstruction }] },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        contextWindowCompression: { slidingWindow: {} },
      },
    };
  }

  /** One message at a time, in order: playing a reply waits for the audio context. */
  _enqueueMessage(data) {
    this._messageQueue = this._messageQueue.then(async () => {
      if (!this.active) return;
      try {
        await this._handleServerMessage(JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data)));
      } catch (error) {
        if (this.active) void this._abort(asLiveError(error, 'invalid-server-message', 'Gemini Live gửi dữ liệu không hợp lệ.'));
      }
    });
  }

  async _handleServerMessage(message) {
    if (message.error) throw new LiveSessionError(message.error.message || 'Gemini Live báo lỗi.', 'server-error');
    if ('setupComplete' in message) {
      if (this.state !== 'connecting') return;
      clearTimeout(this._setupTimer);
      this.state = 'ready';
      this._connected.resolve();
      return;
    }
    if (this.state !== 'ready') {
      throw new LiveSessionError('Gemini Live gửi dữ liệu trước setupComplete.', 'protocol-before-setup-complete');
    }
    if (message.serverContent) await this._handleServerContent(message.serverContent);
    if (message.goAway && this.active) this._handleGoAway(message.goAway);
  }

  /** The server closes the call soon ("10s"): it goes on until then, and js/voice.js reconnects. */
  _handleGoAway({ timeLeft }) {
    this._goAwayError = new LiveSessionError('Gemini Live sẽ đóng phiên hiện tại.', 'server-go-away');
    const seconds = Number.parseFloat(timeLeft);
    if (!Number.isFinite(seconds)) return;
    clearTimeout(this._goAwayTimer);
    this._goAwayTimer = setTimeout(() => void this._abort(this._goAwayError), Math.max(0, seconds * 1000 - GO_AWAY_MARGIN_MS));
  }

  // --- the partner speaks ---

  async _handleServerContent(content) {
    this._recordTranscript('input', content.inputTranscription?.text);
    this._recordTranscript('output', content.outputTranscription?.text);
    for (const { inlineData } of content.modelTurn?.parts || []) {
      this._modelResponseActive = true;
      if (inlineData?.data) await this._playAudio(inlineData);
      if (!this.active) return;
    }

    if (!content.interrupted && !content.generationComplete && !content.turnComplete) return;
    this._modelResponseActive = false;
    this._awaitingServerInterruption = false;
    this._suppressOutput = this._learnerSpeaking;
    if (content.interrupted) {
      this._clearPlayback();
      this._emit('onInterruption');
    }
    if (content.turnComplete) {
      this._turnCompleteCount += 1;
      this._emit('onTurnComplete', { transcriptSnapshot: this._transcriptSnapshot() });
      this._scheduleTranscriptSettled();
    }
  }

  async _ensureOutputContext() {
    if (!this.outputContext || this.outputContext.state === 'closed') this.outputContext = new (audioContextClass())();
    if (this.outputContext.state === 'suspended') await this.outputContext.resume();
    return this.outputContext;
  }

  /** Queue one piece of the reply right after the previous one. */
  async _playAudio({ data, mimeType = '' }) {
    if (this._suppressOutput) return;
    try {
      const context = await this._ensureOutputContext();
      const samples = base64Pcm16ToFloat32(data);
      if (!this.active || this._suppressOutput || !samples.length) return;
      const sampleRate = Number(/rate=(\d+)/i.exec(mimeType)?.[1]) || LIVE_OUTPUT_SAMPLE_RATE;
      const buffer = context.createBuffer(1, samples.length, sampleRate);
      buffer.copyToChannel(samples, 0);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.onended = () => {
        this.playbackSources.delete(source);
        source.disconnect();
      };
      const startAt = Math.max(context.currentTime, this.nextPlaybackTime);
      source.start(startAt);
      this.nextPlaybackTime = startAt + buffer.duration;
      this.playbackSources.add(source);
    } catch (error) {
      // One piece that cannot be played does not end the call.
      if (this.active) console.warn('[live] playback failed:', error?.message || error);
    }
  }

  /** Stop the reply and drop what is queued. Returns whether anything was playing. */
  _clearPlayback() {
    const hadPlayback = this.playbackSources.size > 0;
    for (const source of this.playbackSources) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    this.playbackSources.clear();
    this.nextPlaybackTime = 0;
    return hadPlayback;
  }

  // --- the learner speaks ---

  /** Stream the microphone as PCM16 LE at 16 kHz. */
  async _openMicrophone() {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: MICROPHONE });
    } catch (error) {
      throw new LiveSessionError('không truy cập được microphone, có thể do bị từ chối quyền', 'microphone-unavailable', error);
    }
    if (this.ready) {
      this.inputContext = new (audioContextClass())();
      if (this.inputContext.state === 'suspended') await this.inputContext.resume();
    }
    // The learner may have left while the browser asked for permission.
    if (!this.ready) {
      await this._releaseMicrophone();
      return;
    }

    const context = this.inputContext;
    this.resampler = new StreamingResampler(context.sampleRate, LIVE_INPUT_SAMPLE_RATE);
    this.inputSource = context.createMediaStreamSource(this.stream);
    this.processor = context.createScriptProcessor(PROCESSOR_BUFFER_SIZE, 1, 1);
    this.processor.onaudioprocess = (event) => this._handleMicrophoneBuffer(event.inputBuffer.getChannelData(0));
    // A processor only runs while it is connected to an output: a silent one.
    this.silentGain = context.createGain();
    this.silentGain.gain.value = 0;
    this.inputSource.connect(this.processor);
    this.processor.connect(this.silentGain);
    this.silentGain.connect(context.destination);
    this._emit('onMicrophoneState', { active: true });
  }

  async _releaseMicrophone() {
    const { stream, inputContext, processor } = this;
    Object.assign(this, { stream: null, inputContext: null, inputSource: null, processor: null, silentGain: null });
    if (!stream) return;
    if (processor) processor.onaudioprocess = null;
    for (const track of stream.getTracks()) track.stop();
    await closeContext(inputContext);
    this._emit('onMicrophoneState', { active: false });
  }

  _handleMicrophoneBuffer(samples) {
    if (!this.ready) return;
    this._trackSpeech(samples);
    const pcm = float32ToPcm16Bytes(this.resampler.process(samples));
    // A connection that cannot keep up drops buffers instead of queueing seconds of speech.
    if (!pcm.length || this.socket.bufferedAmount > MAX_BUFFERED_BYTES) return;
    this._send({ realtimeInput: { audio: { data: bytesToBase64(pcm), mimeType: `audio/pcm;rate=${LIVE_INPUT_SAMPLE_RATE}` } } });
  }

  /** The learner speaking silences the reply at once, before the server notices. */
  _trackSpeech(samples) {
    if (audioRms(samples) >= SPEECH_RMS) {
      this._loudBuffers += 1;
      this._quietBuffers = 0;
      if (this._learnerSpeaking || this._loudBuffers < SPEECH_BUFFERS) return;
      this._learnerSpeaking = true;
      this._emit('onActivityStart');
      this._suppressOutput = true;
      const interrupted = this._clearPlayback();
      // Only a reply the server is still sending is announced as interrupted: with all of it
      // sent, waiting for that would mute the next reply.
      this._awaitingServerInterruption ||= this._modelResponseActive;
      if (interrupted) this._emit('onInterruption');
      return;
    }
    this._loudBuffers = 0;
    this._quietBuffers += 1;
    if (!this._learnerSpeaking || this._quietBuffers < SPEECH_BUFFERS * 2) return;
    this._learnerSpeaking = false;
    if (!this._awaitingServerInterruption) this._suppressOutput = false;
  }

  // --- transcripts ---

  _transcriptSnapshot() {
    return { sequence: this._transcriptSequence, turnCompleteCount: this._turnCompleteCount };
  }

  _recordTranscript(direction, text) {
    if (!text) return;
    this._transcriptSequence += 1;
    const fragment = { direction, text, sequence: this._transcriptSequence };
    this._emit(direction === 'input' ? 'onInputTranscript' : 'onOutputTranscript', fragment);
    this._emit('onTranscript', fragment);
    this._scheduleTranscriptSettled();
  }

  _scheduleTranscriptSettled() {
    clearTimeout(this._transcriptTimer);
    this._transcriptTimer = setTimeout(() => this._settleTranscript(), TRANSCRIPT_SETTLE_MS);
  }

  /** Nothing new for a moment, or the call ended: tell the page once per change. */
  _settleTranscript() {
    const snapshot = this._transcriptSnapshot();
    if (snapshot.sequence === this._settled.sequence && snapshot.turnCompleteCount === this._settled.turnCompleteCount) return;
    this._settled = snapshot;
    this._emit('onTranscriptSettled', { snapshot });
  }

  /** A callback that throws must not end the call. */
  _emit(name, payload) {
    try {
      this.callbacks[name]?.(payload);
    } catch (error) {
      console.warn(`[live] ${name} failed:`, error?.message || error);
    }
  }
}

export function createLiveSession(options) {
  return new LiveSession(options);
}
