import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TZ = 'Asia/Tokyo';

const {
  DEFAULT_REMINDER_TIME, buildReminderIcs, escapeIcsText, firstReminderDay, foldIcsLine, goalLabel, goalProgress, icsLocal, icsUtc,
  isTime, minutesOfDay, normalizeGoal, normalizeReminder, randomUid, shouldRemind,
} = await import('../js/daily-goal.js');

const at = (iso) => new Date(iso);
const octets = (text) => new TextEncoder().encode(text).length;

test('goals are validated', () => {
  assert.deepEqual(normalizeGoal({ unit: 'minutes', value: '20' }), { unit: 'minutes', value: 20 });
  assert.deepEqual(normalizeGoal({ unit: 'items', value: 30 }), { unit: 'items', value: 30 });
  for (const bad of [null, 'x', {}, { unit: 'hours', value: 2 }, { unit: 'minutes', value: 0 }, { unit: 'minutes', value: 9999 }, { unit: 'items', value: 'abc' }]) {
    assert.equal(normalizeGoal(bad), null);
  }
  assert.deepEqual(normalizeReminder(null), { time: DEFAULT_REMINDER_TIME, notify: false });
  assert.deepEqual(normalizeReminder({ time: '07:30', notify: true }), { time: '07:30', notify: true });
  assert.deepEqual(normalizeReminder({ time: '24:00', notify: 'yes' }), { time: '20:00', notify: false });
  assert.equal(isTime('9:00'), false);
  assert.equal(minutesOfDay('07:30'), 450);
  assert.ok(Number.isNaN(minutesOfDay('x')));
});

test('goal progress in minutes and in items', () => {
  const day = { s: 725, a: 12, l: ['a', 'b'] };
  const minutes = goalProgress({ unit: 'minutes', value: 20 }, day);
  assert.deepEqual(minutes, { goal: { unit: 'minutes', value: 20 }, value: 12, target: 20, ratio: 0.6, met: false, minutes: 12, items: 14 });
  assert.equal(goalLabel(minutes), '12/20 phút');
  const items = goalProgress({ unit: 'items', value: 10 }, day);
  assert.equal(items.value, 14);
  assert.equal(items.ratio, 1, 'the ring never overflows');
  assert.equal(items.met, true);
  assert.equal(goalLabel(items), '14/10 câu & bài');
  const exact = goalProgress({ unit: 'minutes', value: 10 }, { s: 600 });
  assert.equal(exact.met, true);
  const none = goalProgress(null, day);
  assert.equal(none.goal, null);
  assert.equal(none.met, false);
  assert.equal(goalLabel(none), '');
  assert.equal(goalProgress({ unit: 'minutes', value: 10 }, undefined).value, 0);
});

test('the in-app reminder fires once, after the chosen time, only while the goal is open', () => {
  const evening = at('2026-12-18T20:05:00+09:00');
  const open = goalProgress({ unit: 'minutes', value: 20 }, { s: 300 });
  const base = { now: evening, reminder: { time: '20:00', notify: true }, permission: 'granted', progress: open };
  assert.equal(shouldRemind(base), true);
  assert.equal(shouldRemind({ ...base, now: at('2026-12-18T19:59:00+09:00') }), false);
  assert.equal(shouldRemind({ ...base, permission: 'default' }), false, 'never without a granted permission');
  assert.equal(shouldRemind({ ...base, reminder: { time: '20:00', notify: false } }), false);
  assert.equal(shouldRemind({ ...base, lastNotifiedDay: '2026-12-18' }), false);
  assert.equal(shouldRemind({ ...base, lastNotifiedDay: '2026-12-17' }), true);
  assert.equal(shouldRemind({ ...base, progress: goalProgress({ unit: 'minutes', value: 5 }, { s: 300 }) }), false);
  assert.equal(shouldRemind({ ...base, progress: goalProgress(null, {}) }), true, 'no goal: remind when nothing was studied');
  assert.equal(shouldRemind({ ...base, progress: goalProgress(null, {}), studiedToday: true }), false);
  assert.equal(shouldRemind(), false);
});

test('iCalendar text escaping and line folding', () => {
  assert.equal(escapeIcsText('a,b;c\\d\ne\r\nf'), 'a\\,b\\;c\\\\d\\ne\\nf');
  assert.equal(foldIcsLine('SHORT:x'), 'SHORT:x');
  const long = `DESCRIPTION:${'Học tiếng Nhật mỗi ngày 日本語の勉強 '.repeat(6)}`;
  const folded = foldIcsLine(long);
  const physical = folded.split('\r\n');
  assert.ok(physical.length > 1);
  physical.forEach((line, index) => {
    assert.ok(octets(line) <= 75, `line ${index} is ${octets(line)} octets`);
    if (index) assert.equal(line[0], ' ');
  });
  // Unfolding (§3.1) gives the original back, so no character was split.
  assert.equal(folded.replace(/\r\n /g, ''), long);
  assert.equal(foldIcsLine('X'.repeat(75)), 'X'.repeat(75));
  assert.equal(foldIcsLine('X'.repeat(76)), `${'X'.repeat(75)}\r\n X`);
});

test('date-time forms', () => {
  assert.equal(icsUtc(at('2026-12-18T03:04:05Z')), '20261218T030405Z');
  assert.equal(icsLocal('2026-12-18', '20:00'), '20261218T200000');
  assert.equal(firstReminderDay('20:00', at('2026-12-18T19:00:00+09:00')), '2026-12-18');
  assert.equal(firstReminderDay('20:00', at('2026-12-18T20:00:00+09:00')), '2026-12-19');
  assert.equal(firstReminderDay('08:00', at('2026-12-31T21:00:00+09:00')), '2027-01-01');
  assert.match(randomUid(() => 0.5), /^[0-9a-f]{16}-[0-9a-f]{8}$/);
});

test('the reminder .ics is valid RFC 5545, checked line by line', () => {
  const ics = buildReminderIcs({
    time: '20:30',
    now: at('2026-12-18T21:15:00+09:00'),
    durationMinutes: 20,
    untilDay: '2027-07-04',
    uid: 'fixed-uid',
    url: 'https://example.test/#/session',
  });
  assert.ok(ics.endsWith('\r\n'), 'the object ends with CRLF');
  assert.doesNotMatch(ics.replace(/\r\n/g, ''), /[\r\n]/, 'every line break is CRLF');
  const lines = ics.slice(0, -2).split('\r\n');
  for (const line of lines) assert.ok(octets(line) <= 75, `${line} is longer than 75 octets`);
  const unfolded = ics.replace(/\r\n /g, '').slice(0, -2).split('\r\n');
  assert.deepEqual(unfolded, [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//N2 Study Journal//Daily reminder//VI',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:fixed-uid@n2-study-journal',
    'DTSTAMP:20261218T121500Z',
    'DTSTART:20261219T203000', // 21:15 is past 20:30, so it starts tomorrow; floating local time
    'DURATION:PT20M',
    'RRULE:FREQ=DAILY;UNTIL=20270704T235959', // floating UNTIL to match the floating DTSTART
    'SUMMARY:Học tiếng Nhật N2 · 日本語の勉強',
    'DESCRIPTION:Một phiên học ngắn mỗi ngày giữ nhịp ôn thi JLPT N2.\\nhttps://example.test/#/session',
    'TRANSP:TRANSPARENT',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Đến giờ học N2',
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ]);
  // Required properties appear exactly once in the event.
  for (const name of ['UID', 'DTSTAMP', 'DTSTART', 'RRULE']) {
    assert.equal(unfolded.filter((line) => line.startsWith(`${name}:`)).length, 1, name);
  }
  // No TZID is referenced, so no VTIMEZONE is required.
  assert.doesNotMatch(ics, /TZID/);
});

test('the reminder .ics falls back safely', () => {
  const ics = buildReminderIcs({ time: 'bad', now: at('2026-12-18T09:00:00+09:00'), durationMinutes: 999, untilDay: '2026-12-01', uid: 'u' });
  const lines = ics.replace(/\r\n /g, '').split('\r\n');
  assert.ok(lines.includes('DTSTART:20261218T200000'));
  assert.ok(lines.includes('DURATION:PT240M'));
  assert.ok(lines.includes('RRULE:FREQ=DAILY'), 'an UNTIL before the first event is dropped');
  assert.ok(lines.some((line) => /^UID:.+@n2-study-journal$/.test(line)));
  assert.match(buildReminderIcs(), /^BEGIN:VCALENDAR\r\n/);
});
