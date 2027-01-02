// v60: one day rule in the browser, on a Tokyo device and on a Việt Nam (UTC+7) device: the
// activity log, the study plan, the readiness card's days left and the weekly report's week
// all go by the device's local calendar day (js/local-days.js). The streak alone keeps the
// server's Tokyo day.
import { test, expect } from './support/test.mjs';

// Sunday 7 March 2027, 22:30 in Việt Nam = Monday 8 March, 00:30 in Tokyo.
const INSTANT = '2027-03-07T15:30:00Z';

for (const [timezoneId, today, week, daysLeft] of [
  ['Asia/Ho_Chi_Minh', '2027-03-07', ['2027-03-01', '2027-03-07'], 119],
  ['Asia/Tokyo', '2027-03-08', ['2027-03-08', '2027-03-14'], 118],
]) {
  test.describe(`day rule on a ${timezoneId} device`, () => {
    test.use({ timezoneId });

    test('the log, the plan, the readiness card and the weekly report agree on the day', async ({ page }) => {
      await page.goto('/');
      const seen = await page.evaluate(async (iso) => {
        const { dayKey } = await import('/js/local-days.js');
        const { applyAnswer, normalizeLog } = await import('/js/activity-log.js');
        const { buildStudyPlan } = await import('/js/study-plan.js');
        const { assessReadiness } = await import('/js/readiness.js');
        const { buildWeeklyReport } = await import('/js/weekly-report.js');
        const { tokyoDay } = await import('/js/streak.js');
        const now = new Date(iso);
        const log = applyAnswer(normalizeLog(null, now), { categoryId: 'grammar', correct: true, now });
        const plan = buildStudyPlan({ targetDate: '2027-07-04', now });
        const readiness = assessReadiness({ examDate: '2027-07-04', now, days: log.days });
        const report = buildWeeklyReport({ days: log.days, now });
        return {
          today: dayKey(now), logDay: Object.keys(log.days)[0], planDaysLeft: plan.daysLeft,
          readinessDaysLeft: readiness.timing.daysLeft, week: [report.start, report.end],
          answered: report.current.answered, streakDay: tokyoDay(now),
        };
      }, INSTANT);
      expect(seen.today).toBe(today);
      expect(seen.logDay).toBe(today);
      expect(seen.planDaysLeft).toBe(daysLeft);
      expect(seen.readinessDaysLeft).toBe(daysLeft);
      expect(seen.week).toEqual(week);
      expect(seen.answered).toBe(1);
      // Without a zone on the account the streak is the server's Tokyo day on either device.
      expect(seen.streakDay).toBe('2027-03-08');
    });
  });
}
