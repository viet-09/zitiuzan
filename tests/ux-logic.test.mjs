// Pure logic behind the UX layer: preview storage shadow, theme choice,
// first-run onboarding eligibility and the "Học tiếp" resume point.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TZ = 'Asia/Tokyo';

const { installStorageShadow } = await import('../js/preview-mode.js');
const { normalizeThemeChoice, resolveTheme, THEME_COLORS } = await import('../js/theme.js');
const { shouldOfferOnboarding, sessionMinutesForGoal, DAILY_MINUTE_CHOICES } = await import('../js/onboarding.js');
const { normalizeResume, isResumeFresh, relativeTimeVi, resumePlaceLabel, RESUME_MAX_AGE_DAYS } = await import('../js/resume.js');
const { USER_SCOPED_STORAGE_KEYS } = await import('../js/account-storage.js');

class MemoryStorage {
  constructor(initial = {}) { this.values = new Map(Object.entries(initial)); }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

test('preview shadows account-scoped keys in memory and leaves everything else alone', () => {
  const local = new MemoryStorage({ n2_progress_v2: '{"old":true}', n2_theme_v1: 'dark' });
  const session = new MemoryStorage();
  const proto = MemoryStorage.prototype;
  const { restore, snapshot } = installStorageShadow(local, ['n2_progress_v2', 'n2_reviews_v1'], proto);
  try {
    // The previous learner's data is not shown to a preview visitor.
    assert.equal(local.getItem('n2_progress_v2'), null);
    local.setItem('n2_progress_v2', '{"g1d1":true}');
    local.setItem('n2_reviews_v1', '[1]');
    assert.equal(local.getItem('n2_progress_v2'), '{"g1d1":true}');
    local.removeItem('n2_reviews_v1');
    assert.equal(local.getItem('n2_reviews_v1'), null);
    // Device preferences and other storages pass through.
    local.setItem('n2_theme_v1', 'light');
    session.setItem('n2_progress_v2', 'tab');
    assert.equal(session.getItem('n2_progress_v2'), 'tab');
    assert.deepEqual(snapshot(), { n2_progress_v2: '{"g1d1":true}' });
  } finally {
    restore();
  }
  // Nothing written in preview reached the real storage.
  assert.equal(local.values.get('n2_progress_v2'), '{"old":true}');
  assert.equal(local.values.has('n2_reviews_v1'), false);
  assert.equal(local.values.get('n2_theme_v1'), 'light');
  assert.equal(local.getItem('n2_progress_v2'), '{"old":true}');
});

test('the preview shadow covers every key a sign-in would claim', () => {
  assert.ok(USER_SCOPED_STORAGE_KEYS.length >= 5);
  const local = new MemoryStorage();
  const { restore } = installStorageShadow(local, USER_SCOPED_STORAGE_KEYS, MemoryStorage.prototype);
  try {
    for (const key of USER_SCOPED_STORAGE_KEYS) local.setItem(key, 'x');
  } finally {
    restore();
  }
  assert.equal(local.values.size, 0);
});

test('theme choice resolves against the system preference', () => {
  assert.equal(normalizeThemeChoice('dark'), 'dark');
  assert.equal(normalizeThemeChoice('sepia'), 'system');
  assert.equal(normalizeThemeChoice(null), 'system');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
  assert.equal(resolveTheme('bogus', true), 'dark');
  assert.match(THEME_COLORS.light, /^#[0-9A-F]{6}$/i);
  assert.match(THEME_COLORS.dark, /^#[0-9A-F]{6}$/i);
});

test('onboarding is offered only to a signed-in learner with nothing recorded', () => {
  assert.equal(shouldOfferOnboarding({}), true);
  assert.equal(shouldOfferOnboarding({ preview: true }), false);
  assert.equal(shouldOfferOnboarding({ settings: { onboarding: 'done' } }), false);
  assert.equal(shouldOfferOnboarding({ settings: { onboarding: 'skipped' } }), false);
  assert.equal(shouldOfferOnboarding({ settings: { onboarding: 'again', examTargetDate: '2027-07-04' } }), false);
  assert.equal(shouldOfferOnboarding({ settings: { dailyGoal: { unit: 'minutes', value: 20 } } }), false);
  assert.equal(shouldOfferOnboarding({ settings: { dailyGoal: { unit: 'hours', value: 2 } } }), true);
  assert.equal(shouldOfferOnboarding({ progress: { g1d1: true } }), false);
  assert.equal(shouldOfferOnboarding({ progress: { g1d1: false } }), true);
  assert.equal(shouldOfferOnboarding({ reviewCount: 1 }), false);
  assert.equal(shouldOfferOnboarding({ examCount: 1 }), false);
});

test('onboarding waits for the account\'s first pull on this device', () => {
  // A returning learner on a new device has nothing local until the server answers.
  assert.equal(shouldOfferOnboarding({ synced: false }), false);
  assert.equal(shouldOfferOnboarding({ synced: true }), true);
  assert.equal(shouldOfferOnboarding({ settings: { onboarding: 'again' }, synced: false }), true, 'asked for again from Cài đặt');
});

test('a daily goal maps to a session length that holds it', () => {
  assert.deepEqual(DAILY_MINUTE_CHOICES.map((choice) => sessionMinutesForGoal(choice.minutes)), [15, 30, 30, 60]);
  assert.equal(sessionMinutesForGoal(15), 15);
  assert.equal(sessionMinutesForGoal(200), 90);
  assert.equal(sessionMinutesForGoal('abc'), 90);
});

test('resume points are validated and labelled', () => {
  assert.equal(normalizeResume(null), null);
  assert.equal(normalizeResume({ lessonId: '', at: '2026-12-01T00:00:00Z' }), null);
  assert.equal(normalizeResume({ lessonId: 'g1d1', at: 'nope' }), null);
  const safe = normalizeResume({ lessonId: 'g1d1', part: 'evil', heading: '  さびしげ \n  ', ratio: 4, at: '2026-12-01T00:00:00Z' });
  assert.deepEqual(safe, { lessonId: 'g1d1', part: 'lesson-content', heading: 'さびしげ', ratio: 1, at: '2026-12-01T00:00:00.000Z' });
  assert.equal(normalizeResume({ lessonId: 'g1d1', at: '2026-12-01T00:00:00Z', heading: 'x'.repeat(300) }).heading.length, 120);
  assert.equal(resumePlaceLabel(safe), 'Nội dung · さびしげ');
  assert.equal(resumePlaceLabel({ lessonId: 'g1d1', part: 'lesson-practice', heading: 'Luyện tập', at: '2026-12-01T00:00:00Z' }), 'Luyện tập');
  assert.equal(resumePlaceLabel(null), '');
});

test('a resume point goes stale after a month', () => {
  const now = new Date('2026-12-18T12:00:00+09:00');
  const at = (days) => new Date(now.getTime() - days * 86_400_000).toISOString();
  assert.equal(isResumeFresh({ lessonId: 'g1d1', at: at(1) }, now), true);
  assert.equal(isResumeFresh({ lessonId: 'g1d1', at: at(RESUME_MAX_AGE_DAYS + 1) }, now), false);
  assert.equal(isResumeFresh({ lessonId: 'g1d1', at: at(-1) }, now), false);
  assert.equal(isResumeFresh(null, now), false);
});

test('relative times read naturally in Vietnamese', () => {
  const now = new Date('2026-12-18T15:00:00+09:00');
  const ago = (minutes) => new Date(now.getTime() - minutes * 60_000).toISOString();
  assert.equal(relativeTimeVi(ago(0), now), 'vừa xong');
  assert.equal(relativeTimeVi(ago(15), now), '15 phút trước');
  assert.equal(relativeTimeVi(ago(180), now), '3 giờ trước');
  assert.equal(relativeTimeVi('2026-12-17T22:00:00+09:00', now), 'hôm qua');
  assert.equal(relativeTimeVi('2026-12-14T10:00:00+09:00', now), '4 ngày trước');
  assert.equal(relativeTimeVi('bad', now), '');
});
