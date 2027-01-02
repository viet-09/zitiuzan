
const LIVE_INPUT_SAMPLE_RATE = 16000;
const LIVE_OUTPUT_SAMPLE_RATE = 24000;

const LIVE_ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained';
const SOCKET_OPEN = 1;
const SETUP_TIMEOUT_MS = 15000;
const PROCESSOR_BUFFER_SIZE = 1024;
const MAX_BUFFERED_BYTES = 1024 * 1024;
const TRANSCRIPT_SETTLE_MS = 500;
const GO_AWAY_MARGIN_MS = 250;
/** The level that always counts as speech: the maximum speechThreshold() gives, and the level while the AI speaks. */
export const LIVE_SPEECH_RMS = 0.035;
const MIN_SPEECH_RMS = 0.012;
const NOISE_MARGIN = 3;
const NOISE_MIN_BLOCKS = 5;
const NOISE_BLOCKS = 50;
const ECHO_HOLD_MS = 500;
const SPEECH_BUFFERS = 2;
const SOFT_SPEECH_MS = 250;
const GATE_PRE_ROLL_MS = 250;
const GATE_HANGOVER_MS = 300;
const LEVEL_INTERVAL_MS = 100;
export const LIVE_RETRY_HINT_DELAY_MS = 5000;
const MICROPHONE = Object.freeze({
  channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
});

const audioContextClass = () => globalThis.AudioContext || globalThis.webkitAudioContext;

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

/**
 * The level that counts as speech in this room: three times the quietest of the last ~5 s, from
 * averages of ~100 ms taken while the AI is silent. A quiet speaker's pauses keep it low; steady
 * noise raises it, so noise alone never passes.
 */
export function speechThreshold(blocks) {
  if (blocks.length < NOISE_MIN_BLOCKS) return LIVE_SPEECH_RMS;
  return Math.min(LIVE_SPEECH_RMS, Math.max(MIN_SPEECH_RMS, Math.min(...blocks) * NOISE_MARGIN));
}

async function closeContext(context) {
  if (!context || context.state === 'closed') return;
  try {
    await context.close();
  } catch {
  }
}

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
    this._hintTimer = null;
    this._hintResponded = false;
    this._hintShown = false;
    this._messageQueue = Promise.resolve();
    Object.assign(this, { _loudBuffers: 0, _clearBuffers: 0, _quietBuffers: 0, _softBuffers: 12 });
    Object.assign(this, { _gateOpen: false, _gateLoud: 0, _gateQuiet: 0, _gateHangover: 14, _gatePreRollBuffers: 14, _preRoll: [], _levelEvery: 5, _levelCount: 0, _levelPeak: 0 });
    Object.assign(this, { _threshold: LIVE_SPEECH_RMS, _noise: [], _noiseEnergy: 0, _noiseCount: 0, _echoHold: 0, _echoHoldBuffers: 0 });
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

  stop() {
    if (this._failing) return this._failing;
    this._stopping ||= this._stop();
    return this._stopping;
  }

  sendText(text) {
    this._noteResponse();
    this._send({ realtimeInput: { text } });
  }

  _noteResponse() {
    this._hintResponded = true;
    clearTimeout(this._hintTimer);
    this._hintTimer = null;
  }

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

  async _release(code, reason) {
    clearTimeout(this._setupTimer);
    clearTimeout(this._goAwayTimer);
    clearTimeout(this._transcriptTimer);
    clearTimeout(this._hintTimer);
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


  _connect() {
    const connected = new Promise((resolve, reject) => { this._connected = { resolve, reject }; });
    const socket = new WebSocket(`${LIVE_ENDPOINT}?access_token=${encodeURIComponent(this.accessToken)}`);
    this.socket = socket;
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => {
      socket.send(JSON.stringify(this._setupMessage()));
      this._armSetupTimer();
    };
    socket.onmessage = (event) => this._enqueueMessage(event.data);
    socket.onclose = ({ reason }) => {
      void this._abort(this._goAwayError
        || new LiveSessionError(`Kết nối Gemini Live đã đóng${reason ? `: ${reason}` : ''}.`, 'websocket-closed'));
    };
    this._armSetupTimer();
    return connected;
  }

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
          automaticActivityDetection: { disabled: false, startOfSpeechSensitivity: 'START_SENSITIVITY_LOW' },
        },
        systemInstruction: { parts: [{ text: this.systemInstruction }] },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        contextWindowCompression: { slidingWindow: {} },
      },
    };
  }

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

  _handleGoAway({ timeLeft }) {
    this._goAwayError = new LiveSessionError('Gemini Live sẽ đóng phiên hiện tại.', 'server-go-away');
    const seconds = Number.parseFloat(timeLeft);
    if (!Number.isFinite(seconds)) return;
    clearTimeout(this._goAwayTimer);
    this._goAwayTimer = setTimeout(() => void this._abort(this._goAwayError), Math.max(0, seconds * 1000 - GO_AWAY_MARGIN_MS));
  }


  async _handleServerContent(content) {
    this._recordTranscript('input', content.inputTranscription?.text);
    this._recordTranscript('output', content.outputTranscription?.text);
    if (content.inputTranscription?.text || content.outputTranscription?.text) this._noteResponse();
    if (content.modelTurn?.parts?.length) { this._noteResponse(); this._emit('onModelActivity'); }
    for (const { inlineData } of content.modelTurn?.parts || []) {
      this._modelResponseActive = true;
      if (inlineData?.data) await this._playAudio(inlineData);
      if (!this.active) return;
    }

    if (!content.interrupted && !content.generationComplete && !content.turnComplete) return;
    this._modelResponseActive = false;
    this._awaitingServerInterruption = false;
    this._suppressOutput &&= this._learnerSpeaking;
    if (content.interrupted) {
      this._clearPlayback();
      this._emit('onInterruption');
    }
    if (content.turnComplete) {
      this._noteResponse();
      this._hintShown = false;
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
      if (this.active) console.warn('[live] playback failed:', error?.message || error);
    }
  }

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
    if (!this.ready) {
      await this._releaseMicrophone();
      return;
    }

    const context = this.inputContext;
    this._gateHangover = Math.max(4, Math.round((GATE_HANGOVER_MS / 1000) * context.sampleRate / PROCESSOR_BUFFER_SIZE));
    this._gatePreRollBuffers = Math.ceil((GATE_PRE_ROLL_MS / 1000) * context.sampleRate / PROCESSOR_BUFFER_SIZE) + SPEECH_BUFFERS;
    this._levelEvery = Math.max(1, Math.round((LEVEL_INTERVAL_MS / 1000) * context.sampleRate / PROCESSOR_BUFFER_SIZE));
    this._echoHoldBuffers = Math.ceil((ECHO_HOLD_MS / 1000) * context.sampleRate / PROCESSOR_BUFFER_SIZE);
    this._softBuffers = Math.ceil((SOFT_SPEECH_MS / 1000) * context.sampleRate / PROCESSOR_BUFFER_SIZE);
    this._levelCount = 0;
    this._levelPeak = 0;
    this.resampler = new StreamingResampler(context.sampleRate, LIVE_INPUT_SAMPLE_RATE);
    this.inputSource = context.createMediaStreamSource(this.stream);
    this.processor = context.createScriptProcessor(PROCESSOR_BUFFER_SIZE, 1, 1);
    this.processor.onaudioprocess = (event) => this._handleMicrophoneBuffer(event.inputBuffer.getChannelData(0));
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
    this._emit('onMicrophoneLevel', { rms: 0, threshold: LIVE_SPEECH_RMS, gateOpen: false });
    this._emit('onMicrophoneState', { active: false });
  }

  _handleMicrophoneBuffer(samples) {
    if (!this.ready) return;
    const rms = audioRms(samples);
    const threshold = this._thresholdFor(rms);
    const loud = rms >= threshold;
    this._trackSpeech(loud, rms >= LIVE_SPEECH_RMS);
    this._levelPeak = Math.max(this._levelPeak, rms);
    this._levelCount += 1;
    const pcm = float32ToPcm16Bytes(this.resampler.process(samples));
    if (pcm.length) {
      for (const frame of this._gateFrames(pcm, loud)) {
        if (this.socket.bufferedAmount > MAX_BUFFERED_BYTES) break;
        this._send({ realtimeInput: { audio: { data: bytesToBase64(frame), mimeType: `audio/pcm;rate=${LIVE_INPUT_SAMPLE_RATE}` } } });
      }
    }
    if (this._levelCount >= this._levelEvery) {
      this._levelCount = 0;
      const peak = this._levelPeak;
      this._levelPeak = 0;
      this._emit('onMicrophoneLevel', { rms: peak, threshold, gateOpen: this._gateOpen });
    }
  }

  /** While the AI speaks, and for the echo after it, the level stays at its maximum and the room is not measured. */
  _thresholdFor(rms) {
    if (this.playbackSources.size || this._modelResponseActive) this._echoHold = this._echoHoldBuffers;
    else if (this._echoHold) this._echoHold -= 1;
    if (this._echoHold) return LIVE_SPEECH_RMS;
    const threshold = this._threshold;
    this._noiseEnergy += rms * rms;
    this._noiseCount += 1;
    if (this._noiseCount >= this._levelEvery) {
      const average = Math.sqrt(this._noiseEnergy / this._noiseCount);
      // Exact zeros are a microphone warming up or muted, not a quiet room.
      if (average > 0) this._noise = [...this._noise.slice(1 - NOISE_BLOCKS), average];
      this._threshold = speechThreshold(this._noise);
      this._noiseEnergy = 0;
      this._noiseCount = 0;
    }
    return threshold;
  }

  _gateFrames(pcm, loud) {
    if (this._gateOpen) {
      this._gateQuiet = loud ? 0 : this._gateQuiet + 1;
      if (this._gateQuiet >= this._gateHangover) Object.assign(this, { _gateOpen: false, _gateLoud: 0, _gateQuiet: 0 });
      return [pcm];
    }
    this._gateLoud = loud ? this._gateLoud + 1 : 0;
    this._preRoll.push(pcm);
    const frames = this._preRoll.length > this._gatePreRollBuffers
      ? [new Uint8Array(this._preRoll.shift().length)] : [];
    if (this._gateLoud >= SPEECH_BUFFERS) {
      this._gateOpen = true;
      this._gateQuiet = 0;
      frames.push(...this._preRoll);
      this._preRoll = [];
    }
    return frames;
  }

  /** A soft sound may be a cough or the TV: it is speech only once it lasts, and only a `clear` voice silences the AI. */
  _trackSpeech(loud, clear) {
    if (loud) {
      this._loudBuffers += 1;
      this._clearBuffers = clear ? this._clearBuffers + 1 : 0;
      this._quietBuffers = 0;
      const voice = this._clearBuffers >= SPEECH_BUFFERS;
      if (!this._learnerSpeaking && (voice || this._loudBuffers >= this._softBuffers)) {
        this._learnerSpeaking = true;
        clearTimeout(this._hintTimer);
        this._hintTimer = null;
        this._hintResponded = false;
        this._emit('onActivityStart');
      }
      if (!voice || this._suppressOutput) return;
      this._suppressOutput = true;
      const interrupted = this._clearPlayback();
      this._awaitingServerInterruption ||= this._modelResponseActive;
      if (interrupted) this._emit('onInterruption');
      return;
    }
    this._clearBuffers = 0;
    this._quietBuffers += 1;
    if (this._quietBuffers < SPEECH_BUFFERS * 2) return;
    this._loudBuffers = 0;
    if (!this._learnerSpeaking) return;
    this._learnerSpeaking = false;
    this._emit('onActivityEnd');
    if (!this._hintResponded && !this._hintShown) {
      clearTimeout(this._hintTimer);
      this._hintTimer = setTimeout(() => {
        this._hintTimer = null;
        this._hintShown = true;
        this._emit('onRetryHint');
      }, LIVE_RETRY_HINT_DELAY_MS);
    }
    if (!this._awaitingServerInterruption) this._suppressOutput = false;
  }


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

  _settleTranscript() {
    const snapshot = this._transcriptSnapshot();
    if (snapshot.sequence === this._settled.sequence && snapshot.turnCompleteCount === this._settled.turnCompleteCount) return;
    this._settled = snapshot;
    this._emit('onTranscriptSettled', { snapshot });
  }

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
