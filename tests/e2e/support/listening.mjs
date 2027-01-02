// Shared by the v53 listening practice specs: a seekable fake track, the lesson's practice
// panel, and the accessibility and overflow checks.
import { expect } from '@playwright/test';
import axeCore from 'axe-core';

export const LESSON = 'l2d2';

export function silentWav(seconds = 40, rate = 8000) {
  const samples = Math.round(seconds * rate);
  const buffer = Buffer.alloc(44 + samples);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + samples, 4); buffer.write('WAVE', 8);
  buffer.write('fmt ', 12); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate, 28); buffer.writeUInt16LE(1, 32); buffer.writeUInt16LE(8, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(samples, 40); buffer.fill(128, 44);
  return buffer;
}
export async function fakeAudio(page, seconds) {
  const wav = silentWav(seconds);
  await page.route('https://github.com/**', (route) => {
    const match = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '');
    if (!match) return route.fulfill({ status: 200, contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes' }, body: wav });
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), wav.length - 1) : wav.length - 1;
    return route.fulfill({
      status: 206, contentType: 'audio/wav', body: wav.subarray(start, end + 1),
      headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${wav.length}` },
    });
  });
}

export async function dismissGate(page) {
  await page.locator('.auth-modal').waitFor({ state: 'attached' });
  await page.evaluate(() => {
    document.querySelector('.auth-modal').remove();
    document.body.classList.remove('modal-open');
    document.querySelectorAll('[inert]').forEach((el) => { el.inert = false; el.removeAttribute('aria-hidden'); });
  });
}

/** The lesson, its first track with a transcript, and that track's practice panel. */
export async function openLesson(page, { preview = false, seconds } = {}) {
  await fakeAudio(page, seconds);
  if (preview) await page.addInitScript(() => sessionStorage.setItem('n2_preview_v1', '1'));
  await page.goto(`/#/lesson/${LESSON}`);
  if (!preview) await dismissGate(page);
  const panel = page.locator('.lp:has([data-lp-mode="dictation"])').first();
  await panel.waitFor();
  await panel.scrollIntoViewIfNeeded();
  return panel;
}

export async function expectAccessible(page, include) {
  await page.evaluate(axeCore.source);
  const violations = await page.evaluate(async (selector) => (await axe.run(selector, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
  })).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`), include);
  expect(violations).toEqual([]);
}

export const noOverflow = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
