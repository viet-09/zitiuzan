// Shared by the a11y sweep and the layout checks: the app in one of four
// states, against an isolated Supabase fixture on a *.supabase.co host the CSP
// allows, so nothing leaves the test.
const SUPABASE = 'https://fixture.supabase.co';
const user = { id: 'learner-a11y', aud: 'authenticated', role: 'authenticated', email: 'a11y@example.com', user_metadata: {}, app_metadata: {} };
const LEADERS = [
  { user_id: 'learner-a11y', rank: 1, display_name: 'Learner', completion_percent: 12, total_study_ms: 7_200_000, today_study_ms: 900_000, streak: 3, avatar_type: 'fox' },
  { user_id: 'other', rank: 2, display_name: 'Bạn học', completion_percent: 8, total_study_ms: 3_600_000, today_study_ms: 0, streak: 1, avatar_type: 'cat' },
];

const SITTING = {
  level: 'N2', sitting: '2010-07',
  sections: ['vocab_grammar', 'reading', 'listening'].map((id) => ({
    id,
    parts: [{ part: '問題1', questions: Array.from({ length: 12 }, (_, i) => ({ number: i + 1, prompt: '次の文の＿＿の言葉の読み方として最もよいものを選びなさい。', options: ['一つ目の選択肢', '二', '三', '四'] })) }],
  })),
};

/**
 * mode: 'gate' (no session), 'preview' (Xem thử), 'account' (a learner with
 * some progress) or 'fresh' (a learner with nothing recorded yet).
 */
export async function setUp(page, mode) {
  await page.route('**/config.json', (route) => route.fulfill({ json: { url: SUPABASE, anonKey: 'local-fixture' } }));
  await page.route(`${SUPABASE}/**`, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/auth/v1/user') {
      return mode === 'account' || mode === 'fresh' ? route.fulfill({ json: user }) : route.fulfill({ status: 401, json: {} });
    }
    if (url.pathname.startsWith('/functions/v1/exam-fetch')) {
      const body = request.postDataJSON() || {};
      return route.fulfill({ json: body.sitting ? SITTING : { exams: [{ level: 'N2', sitting: '2010-07' }, { level: 'N2', sitting: '2012-12' }] } });
    }
    if (url.pathname.startsWith('/functions/v1/')) return route.fulfill({ json: {} });
    if (url.pathname === '/rest/v1/rpc/get_leaderboard') return route.fulfill({ json: LEADERS });
    if (request.method() !== 'GET') return route.fulfill({ json: [] });
    const table = url.pathname.split('/').pop();
    const rows = mode === 'fresh'
      ? { user_profiles: [{ display_name: '', avatar_type: 'fox', streak: 0 }] }
      : { learning_progress: [{ lesson_id: 'k1d1' }, { lesson_id: 'g1d1' }], user_profiles: [{ display_name: 'Learner', avatar_type: 'fox', streak: 3 }],
        app_feedback: [{ id: 1, message: 'Chữ bị che', status: 'fixed', reply: 'Đã sửa ở v79', created_at: '2026-12-20T05:00:00Z' }] };
    return route.fulfill({ json: rows[table] || [] });
  });
  if (mode === 'account' || mode === 'fresh') {
    await page.addInitScript((u) => {
      localStorage.setItem('n2_migrated_v1', '1');
      localStorage.setItem('n2_sb_session', JSON.stringify({
        access_token: 'isolated-test', refresh_token: 'isolated-test', token_type: 'bearer',
        expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: u,
      }));
    }, user);
  }
  if (mode === 'preview') {
    await page.addInitScript(() => sessionStorage.setItem('n2_preview_v1', '1'));
  }
}

