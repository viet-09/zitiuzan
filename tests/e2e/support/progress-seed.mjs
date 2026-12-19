// v59: a learner with weeks of study to show the exam readiness, the weekly report and the
// achievements: review records in every skill, an activity log over the last two weeks, a few
// mistakes fixed and two mock exams. Built in the page from its own clock (run the page in
// Asia/Tokyo so local days are Tokyo days).

/** Seed once per tab (a reload keeps what the app wrote since). */
export async function seedProgress(page, { exams = true, examDate = 'next', userId = 'learner-a11y', weeks = 2, skillsWithItems = null } = {}) {
  await page.addInitScript(({ exams, examDate, userId, weeks, skillsWithItems }) => {
    if (sessionStorage.getItem('seeded-v59')) return;
    sessionStorage.setItem('seeded-v59', '1');
    const DAY = 86_400_000;
    const now = Date.now();
    const pad = (n) => String(n).padStart(2, '0');
    const key = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
    const skills = ['kanji', 'vocabulary', 'grammar', 'reading', 'listening'];
    const prefix = { kanji: 'k', vocabulary: 'v', grammar: 'g', reading: 'r', listening: 'l' };
    const reviews = [];
    for (const skill of skillsWithItems || skills) {
      for (let i = 0; i < 30; i += 1) {
        const at = new Date(now - (8 + (i % 5)) * DAY).toISOString();
        const wrongOnce = i < 4;
        reviews.push({
          key: `${prefix[skill]}${1 + (i % 3)}d${1 + (i % 6)}:q${i}`, source: 'lesson-book', lessonId: `${prefix[skill]}1d1`, categoryId: skill,
          prompt: `問題 ${skill} ${i}`, attempts: wrongOnce ? 4 : 2, correctAttempts: wrongOnce ? 3 : 2, lapses: wrongOnce ? 1 : 0,
          lastResult: 'correct', intervalDays: 20, lastReviewedAt: at, dueAt: new Date(now + 12 * DAY).toISOString(),
          fsrs: { s: 30, d: 5, reps: 3, lapses: wrongOnce ? 1 : 0, run: wrongOnce ? 3 : 2, state: 'review', at },
        });
      }
    }
    localStorage.setItem('n2_reviews_v1', JSON.stringify(reviews));
    // Activity: this week and the weeks before, most days studied.
    const days = {};
    for (let back = 0; back < 7 * weeks + 3; back += 1) {
      if (back % 4 === 3) continue; // a rest day now and then
      const day = key(now - back * DAY);
      const n = {}; const w = {};
      let a = 0; let c = 0;
      for (const [index, skill] of skills.entries()) {
        const answered = 4 + index;
        const wrong = skill === 'listening' ? 2 : back < 7 ? 0 : 1;
        n[skill] = answered; if (wrong) w[skill] = wrong; a += answered; c += answered - wrong;
      }
      days[day] = { s: (20 + (back % 3) * 10) * 60, l: back % 5 === 0 ? [`g${1 + back}d1`] : [], a, c, n, w };
    }
    const since = key(now - (7 * weeks + 3) * DAY);
    localStorage.setItem('n2_activity_log_v1', JSON.stringify({ v: 1, id: 'seed-log-0001', since, days, meta: {} }));
    // Sổ lỗi sai: the four "wrong once" items of each skill learned (right three times in a row).
    const items = {};
    for (const review of reviews.filter((r) => r.lapses)) items[review.key] = { s: 3, w: 1, t: review.lastReviewedAt, c: review.lastReviewedAt };
    localStorage.setItem('n2_mistake_notebook_v1', JSON.stringify({ v: 1, items }));
    if (exams) {
      const attempt = (id, back, sections) => ({
        id, jlpt_level: 'N2', mode: 'real', source_file: '2010-07', created_at: new Date(now - back * DAY).toISOString(),
        score: { percentage: '58%', total: 58, max: 100 },
        estimate: { v: 1, method: 'proportional', sections: Object.fromEntries(Object.entries(sections).map(([s, scaled]) => [s, { raw: scaled, max: 60, scaled }])), total: null, pass: null, complete: true },
      });
      localStorage.setItem('n2_exam_history_cache_v1', JSON.stringify([
        attempt('exam-2', 6, { language: 36, reading: 31, listening: 22 }),
        attempt('exam-1', 30, { language: 33, reading: 28, listening: 20 }),
      ]));
    }
    const settings = JSON.parse(localStorage.getItem('n2_settings_v2') || '{}');
    if (examDate === 'next') {
      const d = new Date(now + 120 * DAY);
      settings.examTargetDate = key(d);
    } else if (examDate) settings.examTargetDate = examDate;
    localStorage.setItem('n2_settings_v2', JSON.stringify(settings));
    if (userId) localStorage.setItem('n2_storage_owner_v1', userId);
  }, { exams, examDate, userId, weeks, skillsWithItems });
}
