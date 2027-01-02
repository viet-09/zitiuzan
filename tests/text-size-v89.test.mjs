// v89 "Cỡ chữ": the choice applies before the first paint, and every text follows it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the size chosen in Cài đặt is on <html> before the first paint; anything else is the normal size', async () => {
  const boot = read('js/boot.js');
  const shown = (stored) => {
    const attributes = {};
    const node = () => ({ setAttribute() {}, removeAttribute() {} });
    const window = { location: { hostname: 'x', hash: '' }, localStorage: createFakeStorage(stored == null ? {} : { n2_text_size_v1: stored }), sessionStorage: createFakeStorage(), addEventListener() {} };
    vm.runInNewContext(boot, { window, document: { documentElement: { setAttribute: (name, value) => { attributes[name] = value; }, removeAttribute() {} }, createElement: node, head: { appendChild() {} } } });
    return attributes['data-text'];
  };
  assert.deepEqual(['large', 'larger', 'huge', null].map(shown), ['large', 'larger', undefined, undefined]);

  const root = { dataset: {} };
  Object.assign(globalThis, { localStorage: createFakeStorage(), document: { documentElement: root } });
  const { getTextSize, setTextSize } = await import('../js/theme.js');
  assert.equal(getTextSize(), 'normal');
  setTextSize('larger');
  assert.deepEqual([getTextSize(), root.dataset.text, localStorage.getItem('n2_text_size_v1')], ['larger', 'larger', 'larger']);
  setTextSize('normal');
  assert.deepEqual([getTextSize(), root.dataset.text, localStorage.getItem('n2_text_size_v1')], ['normal', undefined, null]);
  setTextSize('huge');
  assert.equal(getTextSize(), 'normal');
});

test('v113: no rule transitions every property, so a new size shows at once instead of growing into place', () => {
  for (const name of ['styles', 'ux', 'learning', 'app-health']) assert.doesNotMatch(read(`css/${name}.css`), /transition:\s*all\b/, name);
});

test('text is sized in rem or em, so it follows the setting; only what sits in a box of fixed size stays in px', () => {
  // The masthead and the tab bar, a sign in a round button or a check box, a portrait, the fox, chart labels.
  const FIXED = /masthead|nav-btn|\.settings-btn|checkbox|\.tts-btn$|furigana-toggle|modal-close|avatar(?!-)|pet-(art|widget__quest)|writing-trigger|::before|__axis|pass-label|stroke-number/;
  const strays = ['styles', 'ux', 'learning', 'app-health'].flatMap((name) => {
    let selector = '';
    return read(`css/${name}.css`).split('\n').flatMap((line, at) => {
      if (line.includes('{')) selector = line.split('{')[0].trim() || selector;
      return /font(-size)?:[^;}/]*\d(px|vw)/.test(line) && !FIXED.test(selector) && !/clamp\([^)]*rem/.test(line) ? [`${name}.css:${at + 1} ${selector}`] : [];
    });
  });
  assert.deepEqual(strays, []);
});
