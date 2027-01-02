// v60: one day rule for every view a learner sees days in (js/local-days.js): the device's
// local calendar day. The activity log files study under it; the study plan's and the
// readiness card's "days left", the weekly report's weeks and its Sổ lỗi sai fixes all count
// it too. Until v59 the readiness card and the weekly report used the Tokyo day, so for a
// learner in Việt Nam (UTC+7) "days left" could differ by one between the plan and the
// readiness card, and 22:00–24:00 study on a Sunday fell into the previous week.
//
// Each case runs in a child process with its own TZ (Asia/Tokyo, Asia/Ho_Chi_Minh), so the
// test never depends on the machine's time zone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** Runs the day-rule probe at instant `iso` in time zone `tz` and returns what each view says. */
function probe(tz, iso) {
  const script = `
    const { dayKey } = await import('./js/local-days.js');
    const { applyAnswer, applySeconds, normalizeLog } = await import('./js/activity-log.js');
    const { buildStudyPlan } = await import('./js/study-plan.js');
    const { assessReadiness } = await import('./js/readiness.js');
    const { buildWeeklyReport, mistakesFixed } = await import('./js/weekly-report.js');
    const now = new Date(${JSON.stringify(iso)});
    let log = normalizeLog(null, now);
    log = applySeconds(log, { seconds: 50, now });
    log = applyAnswer(log, { categoryId: 'grammar', correct: true, now });
    const logDay = Object.keys(log.days)[0];
    const exam = '2027-07-04';
    const plan = buildStudyPlan({ categories: [{ id: 'grammar', total: 10, done: 2, skipped: 0, remaining: 8 }], targetDate: exam, now });
    const readiness = assessReadiness({ examDate: exam, now, days: log.days });
    const report = buildWeeklyReport({ days: log.days, now, notebookEntries: [{ learned: true, learnedAt: now.toISOString() }] });
    console.log(JSON.stringify({
      today: dayKey(now), logDay, planToday: plan.today, planDaysLeft: plan.daysLeft,
      readinessToday: readiness.today, readinessDaysLeft: readiness.timing.daysLeft,
      week: [report.start, report.end], answered: report.current.answered, fixed: report.fixed,
      fixedLocal: mistakesFixed([{ learned: true, learnedAt: now.toISOString() }], logDay, logDay),
    }));`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: root, env: { ...process.env, TZ: tz }, encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').at(-1));
}

// Sunday 7 March 2027, 22:30 in Việt Nam = Monday 8 March, 00:30 in Tokyo.
const LATE_SUNDAY_VN = '2027-03-07T15:30:00Z';

test('v60 day rule: a UTC+7 device studying at 22:30 on Sunday keeps it in that Sunday and that week', () => {
  const vn = probe('Asia/Ho_Chi_Minh', LATE_SUNDAY_VN);
  assert.equal(vn.today, '2027-03-07');
  assert.equal(vn.logDay, '2027-03-07');
  assert.equal(vn.planToday, vn.today);
  assert.equal(vn.readinessToday, vn.today);
  assert.equal(vn.readinessDaysLeft, vn.planDaysLeft, 'the readiness card and the plan count the same days to the exam');
  assert.equal(vn.planDaysLeft, 119);
  assert.deepEqual(vn.week, ['2027-03-01', '2027-03-07']);
  assert.equal(vn.answered, 1, 'the evening study is in this week\'s report');
  assert.equal(vn.fixed, 1);
  assert.equal(vn.fixedLocal, 1);
});

test('v60 day rule: a Tokyo device at the same instant is already on Monday, in every view alike', () => {
  const jp = probe('Asia/Tokyo', LATE_SUNDAY_VN);
  assert.equal(jp.today, '2027-03-08');
  assert.equal(jp.logDay, '2027-03-08');
  assert.equal(jp.planToday, jp.today);
  assert.equal(jp.readinessToday, jp.today);
  assert.equal(jp.readinessDaysLeft, jp.planDaysLeft);
  assert.equal(jp.planDaysLeft, 118);
  assert.deepEqual(jp.week, ['2027-03-08', '2027-03-14']);
  assert.equal(jp.answered, 1);
  assert.equal(jp.fixed, 1);
  assert.equal(jp.fixedLocal, 1);
});

test('v60 day rule: no learner-facing day module reads the Tokyo day (only the streak does)', async () => {
  const { readFileSync } = await import('node:fs');
  for (const file of ['js/readiness.js', 'js/weekly-report.js', 'js/study-plan.js', 'js/activity-log.js', 'js/study-stats.js', 'js/daily-goal.js', 'js/progress-views.js']) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.ok(!/tokyoDay|streakDay|Asia\/Tokyo/.test(source), `${file} keeps to the local day`);
  }
});
