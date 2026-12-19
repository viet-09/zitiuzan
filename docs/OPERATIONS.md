# Vận hành và triển khai

## Kiểm tra trước release

```powershell
npm ci
npm run build:vendor
npm run check
npm run test:coverage
npm run test:e2e
```

Yêu cầu: Node.js 24+, Python 3 để phục vụ static site trong E2E, Chrome cài trên máy phát triển. CI dùng Chromium do Playwright quản lý.

## Supabase

Biến bí mật nằm trong `.env.local` và không được commit:

- `SUPABASE_PROJECT_REF`
- `SUPABASE_DB_PASSWORD`
- `SUPABASE_PAT`
- `SUPABASE_SERVICE_ROLE_KEY`
- `GEMINI_API_KEY`

Áp dụng migration/schema rồi xác minh:

```powershell
node scripts/apply-schema.mjs
node scripts/verify-schema.mjs
node scripts/link-and-deploy.mjs
```

Migration phát hành nằm trong `supabase/migrations/`. Browser chỉ có quyền đọc trực tiếp tiến độ; thay đổi hoàn thành bài và thời gian học đi qua RPC đã xác thực.

### Đợt 2026-12-18: giới hạn chống lạm dụng (`20261218090000_abuse_limits.sql`)

Thứ tự bắt buộc: **áp schema trước, deploy function sau.** Các Edge Function mới gọi `consume_ai_budget` và `claim_lesson_review_refresh`; thiếu hai RPC này thì mọi tính năng AI trả 503 (cố ý "fail closed"), không còn rơi về bộ đếm trong bộ nhớ.

```powershell
npm run check
node scripts/apply-schema.mjs      # áp toàn bộ supabase/schema.sql (đã gồm migration này, chạy lại an toàn)
node scripts/verify-schema.mjs     # has_ai_budget_rpc / has_review_refresh_rpc / has_leaderboard_avatar_rpc phải là true
node scripts/link-and-deploy.mjs   # deploy lại cả 7 function
```

Chỉ deploy lại các function đã đổi (thay `<ref>` bằng `SUPABASE_PROJECT_REF`; `SUPABASE_ACCESS_TOKEN` = `SUPABASE_PAT`):

```powershell
supabase functions deploy gemini-proxy --project-ref <ref>
supabase functions deploy mint-live-token --project-ref <ref>
supabase functions deploy exam-fetch --project-ref <ref>
supabase functions deploy exam-review --project-ref <ref>
supabase functions deploy exam-check --project-ref <ref>
supabase functions deploy exam-review-explain --project-ref <ref>
supabase functions deploy lesson-review-quiz --project-ref <ref>
```

Secret tuỳ chọn (không đặt thì dùng mặc định):

```powershell
supabase secrets set AI_GLOBAL_DAILY_CALLS=2000 LESSON_REVIEW_REFRESH_COOLDOWN_MINUTES=360 --project-ref <ref>
```

Những gì đợt này thêm:

| Giới hạn | Ở đâu | Giá trị |
|---|---|---|
| Lượt AI mỗi học viên / ngày (giờ Tokyo) | `consume_ai_budget` | 240 (`AI_DAILY_CALLS` trong `_shared/ai-budget.js`) |
| Lượt AI toàn hệ thống / ngày | bảng `ai_global_ledger` | `AI_GLOBAL_DAILY_CALLS`, mặc định 2000 |
| Kích thước request `gemini-proxy` | `_shared/proxy-request.js` | body 9M ký tự, system/user 32k, history 2000 lượt, schema 8k, audio 8M base64 → 413/400 |
| Token Live | `mint-live-token` | dùng 1 lần, 1 phút để mở, phiên tối đa 15 phút, tính vào cùng ngân sách |
| Lượt nộp đề thi | trigger `exam_attempts_rate_limit` | 20 / 24 giờ / học viên |
| Giải thích đề | `exam-review-explain` | chỉ câu đã trả lời và sai; tối đa 30 câu, 24k ký tự / lượt |
| Làm mới bộ "Ôn lại" dùng chung | `claim_lesson_review_refresh` | mỗi bài 1 lần / `LESSON_REVIEW_REFRESH_COOLDOWN_MINUTES` (mặc định 360) |
| Thời gian học | `heartbeat_study_session` | cộng tối đa 1 lần / 50 giây, tối đa 12 giờ / ngày |
| Hoàn thành bài | `set_lesson_completion` | 40 bài mới / ngày (lỗi `lesson_completion_daily_limit`) |
| Chuỗi ngày học | `touch_user_streak` | chỉ tăng khi hôm nay có bài hoàn thành hoặc ≥ 60 giây học thật |
| Tên hiển thị | CHECK `user_profiles_display_name_len` | ≤ 40 ký tự (tên dài hơn bị cắt khi áp migration) |
| Bảng xếp hạng | `get_leaderboard` | không còn gửi ảnh upload; cột mới `has_avatar_photo`, ảnh lấy riêng qua `get_leaderboard_avatar(p_user_id)` |

Rollback riêng đợt này: chạy `supabase/rollback/20261218_abuse_limits.sql` (khôi phục heartbeat, leaderboard, streak, completion cũ; bỏ trigger đề thi; giữ bảng mới). Sau đó **phải** deploy lại function của commit trước, vì function mới cần `consume_ai_budget`.

Việc còn lại (chưa làm, cố ý): `gemini-proxy` vẫn nhận system prompt do client gửi, nên người dùng đã đăng nhập vẫn có thể dùng proxy cho mục đích khác trong phạm vi ngân sách. Muốn chặn hẳn phải dựng system prompt hoàn toàn ở server (tutor, luyện nói, chấm bài) — một thiết kế lại lớn. Các script cục bộ trong `scripts/` vẫn gửi key qua `?key=`; chúng không chạy trên server nhưng nên chuyển sang header `x-goog-api-key` khi sửa tới.

### Đợt v57: điểm ước tính thi thử và chế độ luyện (`20261220090000_exam_scoring.sql`)

Thứ tự: **áp migration trước, deploy function sau** (làm ngược lại vẫn chạy: `exam-review` mới tự ghi lượt thi không kèm cột mới, `exam-check` trả 503 và app giấu đáp án đến khi nộp bài).

```powershell
node scripts/apply-schema.mjs      # hoặc chạy riêng supabase/migrations/20261220090000_exam_scoring.sql
node scripts/verify-schema.mjs     # phải có dòng: EXAM SCORING (20261220090000): OK
supabase functions deploy exam-review --project-ref <ref>
supabase functions deploy exam-check --project-ref <ref>          # function mới
supabase functions deploy exam-review-explain --project-ref <ref>
```

- `exam_attempts.estimate`: điểm ước tính 0–60 mỗi phần, 0–180 tổng, do `exam-review` tính từ chính kết quả chấm (`_shared/exam-score.js`, bản sao y hệt `js/exam-score.js`). Lượt thi cũ được điền một lần bằng `exam_estimate_from_score()`.
- `exam_attempts.mode` (`real` / `practice`) và `section_ms` (thời gian từng phần, do app báo): chỉ để hiển thị, không ảnh hưởng điểm.
- `exam-check` + `consume_exam_checks()`: chế độ luyện xem đáp án từng câu **đã chọn**, tối đa `EXAM_CHECKS_PER_DAY` (300) lần / học viên / ngày Tokyo; chỉ service role gọi được.
- Đề có thể gắn `weight` cho câu hoặc cho cả `問題` trong `exam_content`; khi đó điểm ước tính tính theo điểm thay vì theo số câu.
- Rollback: `supabase/rollback/20261220_exam_scoring.sql` (giữ nguyên mọi lượt thi).

### Đợt v58: gia sư AI dựng prompt trên máy chủ (`20261220120000_ai_tutor.sql`)

Từ v58, trình duyệt **không còn gửi prompt**. `gemini-proxy` chỉ nhận một `mode` trong danh sách cho phép (`_shared/tutor-modes.js`: `tutor.chat`, `tutor.explain`, `tutor.practice`, `tutor.memory`, `explain.word`, `explain.sentence`, `voice.turn`, `voice.audio`, `voice.review`, và `status`) cùng ngữ cảnh có cấu trúc (id bài, khoá câu hỏi kèm câu học viên chọn, tối đa 5 lỗi gần đây, ghi chú học viên ≤ 600 ký tự, ngôn ngữ giải thích, ngắn/dài, chế độ gợi ý). Máy chủ tự đọc nội dung sách từ `/data/book/*.json` của site (`_shared/book-source.js`), tự dựng prompt, schema JSON và giới hạn độ dài trả lời. Mọi chuỗi từ trình duyệt bị cắt theo giới hạn, bỏ ký tự điều khiển và đặt trong khối "dữ liệu"; prompt có luật chỉ hỗ trợ tiếng Nhật/JLPT, nên proxy không còn dùng được như một API LLM tổng quát.

Thứ tự triển khai an toàn: **deploy web trước, rồi migration, rồi function** — thứ tự nào cũng chạy được:

- Web v58 + function v57: web mới vẫn gửi kèm prompt kiểu cũ (`system`, `schema`) cho tới khi thấy máy chủ trả `protocol: 2` lần đầu, nên chat, luyện nói, giải thích từ chạy như cũ. Chỉ "Tạo 3 câu luyện tương tự" báo cần cập nhật máy chủ, và không hiện số lượt còn lại.
- Web v57 + function v58 (giai đoạn chuyển tiếp): prompt cũ chỉ được nhận nếu SHA-256 khớp đúng mẫu của app v57 (`_shared/legacy-prompts.js`); khi khớp, máy chủ trả lời bằng **prompt của chính nó** cho mode tương ứng (chat vẫn chạy, mất ngữ cảnh bài). Prompt lạ bị từ chối 400 `reason: outdated` với lời nhắc tiếng Việt "tải lại trang". Khi mọi máy đã lên v58: `supabase secrets set AI_LEGACY_PROMPTS=off`.
- Function v58 thiếu migration: cache chỉ "thất bại êm" — mọi yêu cầu vẫn gọi Gemini như trước.

```powershell
node scripts/apply-schema.mjs      # hoặc chạy riêng supabase/migrations/20261220120000_ai_tutor.sql
node scripts/verify-schema.mjs     # phải có dòng: AI TUTOR (20261220120000): OK
supabase functions deploy gemini-proxy --project-ref <ref>
# tuỳ chọn: nơi máy chủ đọc sách (mặc định LESSON_CORPUS_BASE_URL, rồi https://zitiuzan.vercel.app)
supabase secrets set TUTOR_BOOK_BASE_URL=https://zitiuzan.vercel.app --project-ref <ref>
```

- `ai_explanation_cache`: lời giải thích dùng chung một ngày cho các mode không mang dữ liệu cá nhân (`tutor.explain`, `tutor.practice`, `explain.word`, `explain.sentence`), khoá là SHA-256 của prompt máy chủ dựng — không có user id, không lịch sử chat, không ghi chú học viên, không câu học viên tự gõ. Lần hỏi trùng được trả từ cache và **không tốn lượt AI**. Chỉ service role đọc/ghi (`ai_cache_get`, `ai_cache_put`); dòng hết hạn bị xoá dần khi ghi dòng mới.
- Số lượt còn lại: mỗi câu trả lời kèm `budget: { used, limit, remaining }` (240 lượt / học viên / ngày Tokyo); `mode: 'status'` đọc số này mà không tiêu lượt. App hiện "Còn N lượt hỏi AI hôm nay" dưới khung chat.
- Câu luyện AI tạo: máy chủ kiểm tra từng câu (3–4 lựa chọn khác nhau, đúng một đáp án) rồi trình duyệt kiểm tra lại; câu học viên giữ lại chỉ lưu trên máy (`n2_ai_practice_v1`), ghi rõ "AI tạo", không đồng bộ và không vào lịch ôn.
- Không stream: app gọi qua `functions.invoke` (đọc trọn body), model chat trả lời ~1 giây, và kiểm tra câu luyện + ghi cache cần trọn câu trả lời.
- Gemini Live (hội thoại giọng nói trực tiếp) vẫn dùng prompt do trình duyệt đặt trong lúc mở WebSocket; token Live chỉ dùng một lần, gắn một model, tối đa 15 phút và tính vào hạn mức AI.
- Rollback: `supabase/rollback/20261220_ai_tutor.sql` (chỉ mất cache của ngày).

## Mục "Ôn lại" trong bài học

Câu ôn thêm do AI soạn từ nội dung từng bài, nằm dưới phần 練習. Sinh bởi Edge Function `lesson-review-quiz` và lưu ở bảng **`lesson_review_quiz` — dùng chung cho mọi học viên**, không cache theo user: câu hỏi thuộc về bài học, mà quota Gemini free chỉ vài chục lượt/ngày nên cache theo user sẽ nhân số lần gọi lên bằng số người dùng.

Client chỉ được `select`; chỉ Edge Function ghi (service role), nên không ai chèn bậy được nội dung mà cả lớp cùng học.

Luật lọc/chống trùng nằm ở `supabase/functions/_shared/lesson-review-rules.js` — file JS thuần, Deno bundle cho function và Node import trong `tests/lesson-review.test.mjs`, nên test chạy đúng logic server chạy.

Muốn soạn lại một bài: xoá dòng tương ứng trong `lesson_review_quiz`, lần mở bài kế tiếp sẽ sinh lại. Học viên bấm "làm mới" chỉ thay được bộ dùng chung mỗi `LESSON_REVIEW_REFRESH_COOLDOWN_MINUTES` phút một lần cho mỗi bài (ghi trong bảng `lesson_review_refresh`); trong thời gian chờ, function trả lại bộ hiện có kèm `refreshAvailable: false`. Khi xuất bản cho mọi người, danh sách "câu đã có" lấy từ sách trên server, không lấy `existing_prompts` client gửi.

## Thứ tự model Gemini

Chuỗi dự phòng nằm ở **`supabase/functions/_shared/gemini-models.js`** — đây là nơi duy nhất ghi thứ tự:

```
gemini-3.7-flash → gemini-3.6-flash → gemini-3.5-flash → gemini-3.5-flash-lite
```

Mỗi model có hạn mức free riêng theo ngày, nên hết lượt model này thì tự tụt xuống model kế tiếp (`withGeminiModelFallback` trong `_shared/gemini-key-pool.ts`, lồng bên ngoài vòng thử từng API key). Chỉ tụt khi gặp 429 / 404 / 5xx — gặp 400 thì dừng, vì request sai định dạng sẽ hỏng ở mọi model. Cooldown khi một cặp (model, key) lỗi được ghi theo từng cặp riêng (`_shared/gemini-cooldown.js`) — trước đây ghi theo key chung nên một model bị 503 sẽ khoá luôn mọi key cho toàn bộ các model phía sau, tắt hẳn cả chuỗi dự phòng.

Secret `GEMINI_MODEL` (nếu đặt) chỉ **đẩy một model lên đầu chuỗi**, không cắt mất các model dự phòng phía sau. Áp dụng cho `exam-review-explain` và `lesson-review-quiz` — hai hàm "phân tích / tạo bài tập", không phải hội thoại trực tiếp nên đủ thời gian chờ model thông minh hơn.

`gemini-proxy` (chat + luyện nói) thì khác: đây là hội thoại trực tiếp học viên đang chờ, nên **luôn cố định** ở `gemini-3.5-flash-lite` (hằng số `CHAT_MODEL` trong `gemini-proxy/index.ts`) — model học viên chọn không còn ảnh hưởng tới model chat nữa, vì model suy luận (3.6/3.7-flash) có thể mất tới ~18s hoặc trả 503, khiến chat trông như bị treo. Chuỗi dự phòng phía sau `CHAT_MODEL` vẫn còn, chỉ dùng khi cả lite cũng hết lượt. Cài đặt trong app giờ chỉ còn chọn model cho hội thoại trực tiếp (Live API).

Đổi thứ tự chuỗi dùng cho phân tích/tạo bài tập: sửa `TEXT_MODEL_CHAIN` trong `_shared/gemini-models.js`, rồi chạy `npm test` — `tests/gemini-models.test.mjs` bắt lệch. Sau đó deploy lại Edge Functions.

## Âm Hán Việt

`data/kanji-hanviet.json` — âm Hán Việt của 665/683 kanji trong giáo trình, hiện dưới mỗi thẻ kanji và trong tờ luyện viết.

Không dùng thẳng Unihan `kVietnamese` được: trường đó **trộn âm Nôm** (寄→"gửi", 冷→"lạnh", 未→"mùi", 鋭→"nhọn") và thiếu cả những chữ rất thường gặp (愛, 米). Nên script chạy **hai lượt AI diễn đạt khác nhau**, và chỉ giữ âm nào (a) hai lượt khớp nhau, hoặc (b) một lượt khớp Unihan. 18 chữ còn tranh chấp bị bỏ trống thay vì đoán — trong đó 込 và 畑 là kokuji, vốn không có âm Hán Việt.

```powershell
node scripts/build-kanji-hanviet.mjs --unihan-only   # không gọi AI
node scripts/build-kanji-hanviet.mjs                 # dựng lại đầy đủ
```

Tốn ~12 lượt Gemini; hết quota `flash` thì script tự chuyển sang `flash-lite`.

## Dữ liệu nét chữ kanji

`data/kanji-strokes.json` chứa đường nét theo đúng thứ tự viết cho 683 kanji của giáo trình, dùng cho bảng luyện viết (`js/kanji-writing.js` + `js/kanji-stroke-match.js`). File được tải lười khi mở bảng luyện viết, không nằm trong app shell.

Nguồn: **KanjiVG** (https://kanjivg.tagaini.net), Copyright (C) Ulrich Apel, giấy phép **CC BY-SA 3.0**. Đường nét được trích nguyên văn nên vẫn thuộc giấy phép đó — thông tin ghi công nằm trong chính file JSON (khối `license`).

Tạo lại khi giáo trình thêm kanji mới:

```powershell
node scripts/build-kanji-strokes.mjs
node scripts/build-kanji-strokes.mjs --refetch   # bỏ qua cache tạm
```

Script cảnh báo nếu số nét trong `data/book/kanji.json` lệch với KanjiVG — lệch nghĩa là một trong hai nguồn sai, và bảng luyện viết sẽ đòi số nét mà thẻ kanji phủ nhận.

## Audio nghe (GitHub Release)

Audio bài nghe và audio đề thi nằm trên GitHub Release `audio-v1` của repo, không nằm trong git tree và không còn nằm trong Supabase Storage. Client tự dựng URL (`js/audio-source.js`) nên không cần signed URL hay Edge Function nào.

Cần thêm vào `.env.local`:

- `GITHUB_TOKEN` — classic PAT có scope `repo`, hoặc fine-grained token có `Contents: read and write` trên repo này.

```powershell
node scripts/upload-audio-github.mjs --dry-run
node scripts/upload-audio-github.mjs
node scripts/upload-audio-github.mjs --bitrate=64k   # nén mono trước khi up
```

Script tự tạo release nếu chưa có, và ghi đè asset trùng tên nên chạy lại an toàn. Sitting nào không tìm được file nguồn sẽ được cảnh báo và bỏ qua — app hiển thị "Chưa có file nghe cho đề này".

CSP đã cho phép `https://github.com` và `https://objects.githubusercontent.com` trong `media-src` (cả `index.html` và `vercel.json`) — release URL redirect sang host thứ hai.

## Vercel

Triển khai production từ thư mục gốc:

```powershell
npx vercel --prod
```

Sau deploy, kiểm tra `https://zitiuzan.vercel.app/`: CSP, manifest, service worker, cổng đăng nhập Google bắt buộc, hoàn thành bài, leaderboard, audio và Edge Functions.

## config.json

`config.json` được commit có chủ ý: đó là cấu hình phía trình duyệt của bản production, gồm URL project Supabase và **publishable key** (`sb_publishable_…`). Cả hai vốn được gửi tới mọi trình duyệt mở app, nên không phải bí mật; dữ liệu được bảo vệ bằng Row Level Security (RLS) trên từng bảng, không phải bằng việc giấu key.

- Không bao giờ đặt secret key (`sb_secret_…`) hay service-role key vào file này. Các key đó chỉ nằm trong `.env.local` và `supabase secrets`.
- Không script hay test nào được ghi vào `config.json`. Test trình duyệt trả lời `config.json` bằng một backend giả cho mọi context (`tests/e2e/support/test.mjs`), nên không test nào chạm tới backend thật.
- `tests/config-committed.test.mjs` kiểm tra cả ba điều trên.
- Muốn trỏ bản dev sang project khác thì sửa `config.json` trên máy mình và đừng commit thay đổi đó.

## Rollback

1. Redeploy commit production trước đó trên Vercel.
2. Chạy `supabase/rollback/20260818_comprehensive_learning_upgrade.sql` để khôi phục quyền tương thích cho client cũ.
3. Không xóa `curriculum_lessons` hoặc `study_sessions`; rollback này không làm mất dữ liệu.
4. Xác minh đăng nhập, hoàn thành/bỏ hoàn thành một bài, thời gian học và leaderboard.

Sau khi sự cố được xử lý, áp dụng lại migration hiện tại trước khi đưa client mới lên production.
