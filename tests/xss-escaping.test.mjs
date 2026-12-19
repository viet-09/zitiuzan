// The shared renderers that turn stored or AI-written text into markup must
// never let a tag or an attribute through. The page-level counterpart, which
// feeds the same payloads through the leaderboard, tutor, exam review and AI
// review screens in a browser, is tests/e2e/security.spec.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

globalThis.localStorage ??= createFakeStorage();

const { renderFurigana } = await import('../js/furigana.js');
const { escapeProfileHtml, normalizeProfile, renderAvatar, sanitizeProfileName } = await import('../js/profile-avatar.js');
const { singleChoiceOptions, renderDialogue } = await import('../js/quiz-items.js');

const PAYLOADS = [
  '<img src=x onerror=alert(1)>',
  '"><svg onload=alert(1)>',
  "'><script>alert(1)</script>",
  '<a href="javascript:alert(1)">x</a>',
  '{漢<img src=x onerror=alert(1)>|かん}',
  '{<b onclick=alert(1)>|<i>}',
  '__<img src=x onerror=alert(1)>__',
  '<ruby>漢<rt><img src=x onerror=alert(1)></rt></ruby>',
];

/** Every tag in `html` is one the renderer itself writes, with no attributes. */
function assertOnlySafeTags(html, allowed) {
  for (const [, name, attrs] of html.matchAll(/<\/?([a-z0-9-]+)([^>]*)>/gi)) {
    assert.ok(allowed.includes(name.toLowerCase()), `unexpected <${name}> in ${html}`);
    assert.equal(attrs.trim(), '', `attributes on <${name}> in ${html}`);
  }
}

/** No element the payloads try to create exists as real markup (escaped text is fine). */
const INJECTED_TAG = /<(?:img|svg|script|a|b|i)\b/i;
const INJECTED_HANDLER = /<[^>]*\son[a-z]+=/i;

test('renderFurigana escapes everything but its own ruby, underline and line-break tags', () => {
  for (const payload of PAYLOADS) {
    const html = renderFurigana(payload);
    assertOnlySafeTags(html, ['ruby', 'rt', 'u', 'br']);
    assert.doesNotMatch(html, INJECTED_TAG, payload);
  }
});

test('profile names and avatars cannot carry markup or a script URL', () => {
  for (const payload of PAYLOADS) {
    assert.doesNotMatch(escapeProfileHtml(payload), /[<>"']/);
    const name = sanitizeProfileName(`${payload}\u0000\u0007`);
    assert.doesNotMatch(name, /[\u0000-\u001f]/);
  }
  for (const avatarData of [
    'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+',
    'data:image/png;base64,AA" onerror="alert(1)',
    'javascript:alert(1)',
    'https://evil.example/pixel.png',
    'fox" onerror="alert(1)',
  ]) {
    const profile = normalizeProfile({ name: '<b>x</b>', avatarType: 'upload', avatarData });
    assert.equal(profile.avatarType, 'preset', avatarData);
    const html = renderAvatar({ avatarType: 'upload', avatarData, name: '<img src=x onerror=alert(1)>' });
    assert.doesNotMatch(html, /onerror|javascript:|evil\.example|svg\+xml|<img src=x/i, avatarData);
  }
});

test('answer options and dialogue lines from the AI are rendered as text', () => {
  const options = singleChoiceOptions(PAYLOADS);
  assert.doesNotMatch(options, INJECTED_TAG);
  assert.doesNotMatch(options, INJECTED_HANDLER);
  assert.equal((options.match(/<button\b/g) || []).length, PAYLOADS.length, 'one button per option, none injected');
  const dialogue = renderDialogue(PAYLOADS.map((text) => `<img src=x onerror=alert(1)>：${text}`));
  assert.doesNotMatch(dialogue, INJECTED_TAG);
  assert.doesNotMatch(dialogue, INJECTED_HANDLER);
});
