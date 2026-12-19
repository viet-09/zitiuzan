import test from 'node:test';
import assert from 'node:assert/strict';

// The streak follows Asia/Tokyo days whatever the device zone; pick one far from it.
process.env.TZ = 'America/Los_Angeles';

const {
  FREEZE_TARGET, restDayBadge, restDayLabel, restDayText, statusFromServer, streakStatMarkup, streakView, tokyoDay,
} = await import('../js/streak.js');

// 2026-12-19 10:00 in Tokyo is 2026-12-18 17:00 in Los Angeles.
const now = new Date('2026-12-19T01:00:00Z');
const server = (patch = {}) => statusFromServer({
  streak: 5, last_study_date: '2026-12-19', covered_through: '2026-12-19', freezes: 1, freeze_progress: 3,
  freeze_used_on: null, today: '2026-12-19', studied_today: true, goal_met_today: false,
  daily_goal_unit: 'minutes', daily_goal_value: 20, ...patch,
}, { userId: 'u1', fetchedAt: now });

test('the streak day is Tokyo\'s, not the device\'s', () => {
  assert.equal(tokyoDay(now), '2026-12-19');
  assert.equal(tokyoDay(new Date('2026-12-19T14:59:00Z')), '2026-12-19');
  assert.equal(tokyoDay(new Date('2026-12-19T15:00:00Z')), '2026-12-20');
});

test('server status rows are read defensively', () => {
  const status = server();
  assert.deepEqual([status.streak, status.freezes, status.freezeProgress, status.restDays, status.goalUnit, status.goalValue], [5, 1, 3, true, 'minutes', 20]);
  const odd = statusFromServer({ streak: -4, freezes: 9, freeze_progress: 40, today: 'nope', daily_goal_unit: 'hours' }, { userId: 'u1', fetchedAt: now });
  assert.deepEqual([odd.streak, odd.freezes, odd.freezeProgress, odd.today, odd.goalUnit], [0, 2, 6, '2026-12-19', '']);
  // An older database: profile columns only, a stale count shows as 0, no rest days.
  const legacyAlive = statusFromServer({ streak: 4, last_study_date: '2026-12-18' }, { userId: 'u1', fetchedAt: now, legacy: true });
  assert.deepEqual([legacyAlive.streak, legacyAlive.restDays, legacyAlive.studiedToday], [4, false, false]);
  const legacyStale = statusFromServer({ streak: 4, last_study_date: '2026-12-10' }, { userId: 'u1', fetchedAt: now, legacy: true });
  assert.equal(legacyStale.streak, 0);
});

test('signed in with today\'s server answer: the server\'s number, rest days and all', () => {
  const view = streakView({ status: server(), ownerId: 'u1', deviceStreak: 9, studiedToday: true, now });
  assert.deepEqual([view.value, view.source, view.freezes, view.freezeProgress, view.note], [5, 'server', 1, 3, '']);
});

test('studied here but not on the server yet: the next day is shown, labelled', () => {
  const pending = server({ streak: 5, last_study_date: '2026-12-18', covered_through: '2026-12-18', studied_today: false });
  const online = streakView({ status: pending, ownerId: 'u1', studiedToday: true, online: true, now });
  assert.deepEqual([online.value, online.source, online.note], [6, 'estimate', 'đang đồng bộ']);
  const offline = streakView({ status: pending, ownerId: 'u1', studiedToday: true, online: false, now });
  assert.equal(offline.note, 'ước tính, chưa đồng bộ');
  // Not studied yet today: the server's number stands, unlabelled.
  assert.equal(streakView({ status: pending, ownerId: 'u1', studiedToday: false, now }).source, 'server');
});

test('an answer from an earlier day is estimated, counting the rest days the server will use', () => {
  const old = server({ today: '2026-12-16', streak: 7, covered_through: '2026-12-16', freezes: 2 });
  // Missed the 17th and 18th: two rest days keep it.
  const kept = streakView({ status: old, ownerId: 'u1', now });
  assert.deepEqual([kept.value, kept.freezes, kept.source], [7, 0, 'estimate']);
  assert.equal(streakView({ status: old, ownerId: 'u1', studiedToday: true, now }).value, 8);
  // One rest day is not enough for two missed days.
  const short = server({ today: '2026-12-16', streak: 7, covered_through: '2026-12-16', freezes: 1 });
  assert.equal(streakView({ status: short, ownerId: 'u1', now }).value, 0);
  assert.equal(streakView({ status: short, ownerId: 'u1', studiedToday: true, now }).value, 1);
});

test('preview and another account\'s status fall back to this device, labelled', () => {
  const preview = streakView({ status: server(), ownerId: '', deviceStreak: 3, now });
  assert.deepEqual([preview.value, preview.source, preview.restDays, preview.note], [3, 'device', false, 'trên thiết bị này']);
  const other = streakView({ status: server(), ownerId: 'someone-else', deviceStreak: 2, now });
  assert.deepEqual([other.value, other.source], [2, 'estimate']);
});

test('rest-day copy is calm and specific', () => {
  const view = streakView({ status: server({ freeze_used_on: '2026-12-15' }), ownerId: 'u1', now });
  assert.equal(restDayLabel(view), '1 ngày nghỉ');
  assert.equal(restDayLabel({ freezes: 0, freezeProgress: 4 }), `Ngày nghỉ 4/${FREEZE_TARGET}`);
  const text = restDayText(view, { now });
  assert.match(text, /được dùng tự động/);
  assert.match(text, /Cứ 7 ngày liền đạt mục tiêu hằng ngày, bạn có thêm 1 ngày nghỉ \(giữ tối đa 2\)/);
  assert.match(text, /3\/7 ngày liền/);
  assert.match(text, /Ngày 15\/12 đã dùng 1 ngày nghỉ, chuỗi học vẫn được giữ\./);
  assert.match(restDayText({ ...view, freezes: 2 }, { now }), /đang giữ đủ 2 ngày nghỉ/);
  assert.match(restDayText(view, { now, hasGoal: false }), /^Ngày nghỉ[\s\S]*Cứ 7 ngày liền có học/);
  // No pressure words.
  for (const sample of [text, restDayLabel(view)]) assert.doesNotMatch(sample, /mất|sắp|nhanh lên|đừng|!|⚠|🔥/i);
});

test('markup: the badge names its tooltip, and nothing shows without rest days', () => {
  const view = streakView({ status: server(), ownerId: 'u1', now });
  const badge = restDayBadge(view);
  const id = /aria-describedby="([^"]+)"/.exec(badge)[1];
  assert.match(badge, new RegExp(`role="tooltip" id="${id}"`));
  assert.match(badge, /<button type="button"/);
  assert.equal(restDayBadge({ ...view, restDays: false }), '');
  const stat = streakStatMarkup(view);
  assert.match(stat, /data-streak-stat data-streak-source="server"/);
  assert.match(stat, /5 ngày/);
  const estimate = streakStatMarkup({ ...view, source: 'estimate', note: 'ước tính, chưa đồng bộ' });
  assert.match(estimate, /· ước tính, chưa đồng bộ/);
  assert.doesNotMatch(streakStatMarkup({ ...view, note: '<img>' }), /<img>/);
});
