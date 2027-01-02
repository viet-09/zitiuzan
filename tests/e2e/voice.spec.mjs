// Luyện nói. Without a Gemini Live token the record-then-send mode takes over; its first
// opening line is held back here, so a test can leave its topic while the reply is on the way.
// The Live call runs on the browser's real audio, with a fake microphone and a fake server.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({
  serviceWorkers: 'block',
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

async function stubVoice(page) {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const turns = [];
  await page.route('**/functions/v1/mint-live-token', (route) => route.fulfill({ status: 502, json: { error: 'Không thể tạo access token cho Gemini Live' } }));
  await page.route('**/functions/v1/gemini-proxy', async (route) => {
    const body = route.request().postDataJSON() || {};
    if (!String(body.mode).startsWith('voice.')) return route.fulfill({ json: { protocol: 2, budget: { used: 0, limit: 240, remaining: 240 } } });
    const turn = turns.push(body);
    if (turn === 1) await held;
    const reply = `返事${turn}です。`;
    return route.fulfill({ json: { protocol: 2, text: JSON.stringify({ heard: '録音です。', reply, replyFurigana: reply, vi: `Trả lời ${turn}` }) } });
  });
  return { turns, release };
}

test('a topic left while its opening is on the way: the next topic opens, and the late reply goes nowhere', async ({ page }) => {
  await setUp(page, 'account');
  const { turns, release } = await stubVoice(page);
  await page.goto('/#/voice');
  await page.locator('.voice-topic-btn').nth(0).click();
  await expect.poll(() => turns.length).toBe(1);
  await page.locator('#voice-back-btn').click();
  await page.locator('.voice-topic-btn').nth(1).click();
  const replies = page.locator('.chat-msg.model:not(.chat-loading)');
  await expect(replies).toHaveCount(1);
  await expect(replies).toContainText('返事2です。');
  await expect(page.locator('.live-fallback-notice')).toHaveText('Chưa mở được trò chuyện trực tiếp. Đã chuyển sang chế độ ghi rồi gửi.');
  const late = page.waitForResponse((res) => res.url().includes('gemini-proxy'));
  release();
  await late;
  await page.locator('#voice-text-input').fill('はい。');
  await page.locator('#voice-send-btn').click();
  await expect(replies).toHaveCount(2);
  await expect(page.locator('#voice-chat-wrap')).not.toContainText('返事1です。');
});

test('text typed while a recording runs waits for its turn instead of vanishing', async ({ page }) => {
  await setUp(page, 'account');
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
    window.MediaRecorder = class extends EventTarget {
      static isTypeSupported() { return true; }
      mimeType = 'audio/webm';
      state = 'inactive';
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: new Blob(['x']) }));
        this.dispatchEvent(new Event('stop'));
      }
    };
  });
  const { release } = await stubVoice(page);
  release();
  await page.goto('/#/voice');
  await page.locator('.voice-topic-btn').first().click();
  const record = page.locator('#voice-record-btn');
  const input = page.locator('#voice-text-input');
  await expect(page.locator('.chat-msg.model')).toContainText('返事1です。');
  await record.click();
  await expect(record).toHaveText('⏹ Dừng');
  await input.fill('次の質問です。');
  await input.press('Enter');
  await expect(input).toHaveValue('次の質問です。');
  // The recording is sent and answered; the text is still there, and now it goes.
  await record.click();
  await expect(page.locator('.chat-msg.user')).toHaveText(/録音です。/);
  await expect(record).toBeEnabled();
  await expect(input).toHaveValue('次の質問です。');
  await input.press('Enter');
  await expect(page.locator('.chat-msg.user')).toHaveCount(2);
  await expect(input).toHaveValue('');
});

test('tapping "Nói" again while the browser asks for the microphone leaves none on', async ({ page }) => {
  await setUp(page, 'account');
  await page.addInitScript(() => {
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    Object.assign(window, { tracks: [], allow: [] });
    navigator.mediaDevices.getUserMedia = async (options) => {
      await new Promise((resolve) => { window.allow.push(resolve); });
      const stream = await getUserMedia(options);
      window.tracks.push(...stream.getTracks());
      return stream;
    };
  });
  const { release } = await stubVoice(page);
  release();
  await page.goto('/#/voice');
  await page.locator('.voice-topic-btn').first().click();
  await expect(page.locator('.chat-msg.model')).toContainText('返事1です。');
  const record = page.locator('#voice-record-btn');
  // The companion's place is right over this button: the chat pages do without it.
  await expect(page.locator('[data-pet-direct-interaction]')).toBeHidden();
  await record.click();
  await record.click();
  await page.evaluate(() => window.allow.forEach((allow) => allow()));
  await expect(record).toHaveText('⏹ Dừng');
  await expect.poll(() => page.evaluate(() => window.tracks.length)).toBe(2);
  await page.locator('#voice-back-btn').click();
  await expect.poll(() => page.evaluate(() => window.tracks.map((track) => track.readyState))).toEqual(['ended', 'ended']);
});

test('a Live call streams the microphone, shows the reply, and lets go of everything on the way out', async ({ page }) => {
  await setUp(page, 'account');
  await page.addInitScript(() => {
    // What the page opens, to see it closed again.
    window.opened = { tracks: [], contexts: [] };
    const media = navigator.mediaDevices;
    const getUserMedia = media.getUserMedia.bind(media);
    media.getUserMedia = async (options) => {
      const stream = await getUserMedia(options);
      window.opened.tracks.push(...stream.getTracks());
      return stream;
    };
    window.AudioContext = class extends AudioContext {
      constructor(...args) {
        super(...args);
        window.opened.contexts.push(this);
      }
    };
  });
  await page.route('**/functions/v1/mint-live-token', (route) => route.fulfill({ json: { accessToken: 'auth_tokens/test' } }));
  const sent = [];
  const audio = () => sent.filter((message) => message.realtimeInput?.audio);
  let server;
  await page.routeWebSocket(/BidiGenerateContentConstrained/, (socket) => {
    server = socket;
    socket.onMessage((text) => {
      if (sent.push(JSON.parse(text)) === 1) say({ setupComplete: {} });
    });
  });
  // The real server sends its JSON in binary frames.
  const say = (message) => server.send(Buffer.from(JSON.stringify(message)));

  await page.goto('/#/voice');
  await page.locator('.voice-topic-btn').first().click();
  await expect(page.locator('#live-call-status')).toHaveText('Đang nghe tiếng Nhật · nói rõ để AI bắt, có thể ngắt lời AI');
  // v106: the microphone meter with its threshold tick, and no retry hint yet.
  const meter = page.locator('#live-mic-meter');
  await expect(meter).toBeVisible();
  await expect(meter).toHaveAttribute('role', 'meter');
  await expect(meter).toHaveAttribute('aria-valuemax', '100');
  await expect(page.locator('.live-mic-meter-note')).toContainText('tự chỉnh theo tiếng ồn');
  // Placed from script: the page's security policy drops style attributes, so v106's mark sat at 0.
  expect(await meter.evaluate((el) => (el.querySelector('.live-mic-meter__tick').getBoundingClientRect().left - el.getBoundingClientRect().left) / el.clientWidth)).toBeGreaterThan(0.05);
  await expect(page.locator('#live-retry-hint')).toBeHidden();
  expect(sent[0].setup.model).toMatch(/^models\//);
  await expect.poll(() => sent.some((message) => message.realtimeInput?.text === '会話を始めましょう。')).toBe(true);
  await expect.poll(() => audio().length).toBeGreaterThan(10);
  expect(audio()[0].realtimeInput.audio.mimeType).toBe('audio/pcm;rate=16000');
  // The fake microphone beeps: what goes out is sound, not silence.
  await expect.poll(() => audio().some(({ realtimeInput }) => {
    const pcm = Buffer.from(realtimeInput.audio.data, 'base64');
    return Array.from({ length: pcm.length / 2 }, (_, i) => Math.abs(pcm.readInt16LE(i * 2))).some((level) => level > 1000);
  })).toBe(true);
  await expect.poll(async () => Number(await meter.getAttribute('aria-valuenow'))).toBeGreaterThan(0);

  say({ serverContent: { outputTranscription: { text: 'いらっしゃいませ。' }, modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.alloc(24_000).toString('base64') } }] } } });
  say({ serverContent: { turnComplete: true } });
  await expect(page.locator('.chat-msg.model')).toContainText('いらっしゃいませ。');
  await expect(page.locator('.live-fallback-notice')).toHaveCount(0);

  const closed = new Promise((resolve) => { server.onClose(resolve); });
  await page.locator('#voice-back-btn').click();
  expect(await closed).toBe(1000);
  await expect.poll(() => page.evaluate(() => ({
    tracks: window.opened.tracks.map((track) => track.readyState), contexts: window.opened.contexts.map((context) => context.state),
  }))).toEqual({ tracks: ['ended'], contexts: ['closed', 'closed'] });
});
