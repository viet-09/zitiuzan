# 日本語総まとめ N2 Study Journal

Ứng dụng tự học JLPT N2 theo bộ sách 日本語総まとめ (Hán tự, Từ vựng, Ngữ pháp, Đọc hiểu, Nghe hiểu), triển khai tại [zitiuzan.vercel.app](https://zitiuzan.vercel.app/). Giao diện tiếng Việt, cài được như một PWA, có giao diện sáng/tối. Nội dung bài học được trích từ bộ sách người dùng sở hữu; giao diện không tự tạo nội dung thay thế sách.

Kỹ thuật: HTML/CSS/JavaScript ES modules thuần, **không có bước build** (trừ việc đóng gói thư viện Supabase vào `vendor/`), triển khai tĩnh trên Vercel; máy chủ là Supabase (Postgres + Edge Functions Deno). Đăng nhập bằng Google; có chế độ "Xem thử" không cần tài khoản.

## Tính năng cho người học

**Học theo sách**
- 233 bài theo đúng cấu trúc 5 cuốn (Hán tự 56, Từ vựng 56, Ngữ pháp 56, Đọc hiểu 42, Nghe hiểu 23). Mỗi bài có furigana, nghĩa tiếng Việt, bài tập 練習 với đáp án đối chiếu từ sách đáp án, ảnh trang sách gốc (WebP) và nút 🔊 đọc bằng giọng tiếng Nhật có sẵn trên máy.
- Trang **Hôm nay**: một nút chính "Bắt đầu phiên học", thẻ "Học tiếp" mở đúng chỗ đang học dở, kế hoạch đếm ngược tới ngày thi JLPT, mục tiêu hằng ngày, thẻ mức sẵn sàng thi và tóm tắt tuần trước.
- **Phiên học hằng ngày** theo thời lượng chọn (15/30/60/90 phút): bài mới, mục đến hạn ôn và các bước ngắn (Từ vựng, Hán tự, Ngữ pháp, Nghe chép, và từ 30 phút trở lên thì vài ngày một lần có vài câu **Đề thật**) chọn theo nhu cầu; không bao giờ dài hơn thời lượng đã chọn. Trang Hôm nay và `#/session` dùng chung một kế hoạch.
- **Ôn tập FSRS-5**: lịch ôn theo độ nhớ của từng mục, tỉ lệ nhớ mục tiêu 80–95%, giới hạn mục ôn / bài mới mỗi ngày, tồn đọng được chia đều.
- **Sổ lỗi sai**: gom mọi câu sai (bài học, phiên học, thẻ nhớ, thi thử), "Luyện đến khi thuộc", đánh dấu câu khó. Câu sai hiện giải thích sẵn/bằng chứng nếu dữ liệu có; chưa có thì báo rõ và mời hỏi gia sư, AI không tự chạy.
- **Câu đã lưu**: "Lưu câu" trong bài đọc và lời thoại bài nghe giữ lại câu kèm ngữ cảnh; ôn trong Sổ lỗi sai theo lịch riêng, không đổi lịch ôn giáo trình.
- **Tra cứu nhanh** (Ctrl/⌘+K): Hán tự, từ vựng, mẫu ngữ pháp; gõ kanji, kana, romaji, âm Hán Việt hoặc nghĩa tiếng Việt.
- **Tra từ trong câu**: chạm một từ có Hán tự trong câu tiếng Nhật của bài học để xem dạng từ điển, cách đọc, nghĩa trong sách và âm Hán Việt, không gọi AI. Chạm chỗ khác trong câu thì AI dịch cả câu.

**Luyện từng kỹ năng**
- **Hán tự** (`#/kanji`): thẻ chi tiết cho 683 chữ (thứ tự nét có hoạt hình, âm Hán Việt, On/Kun, mọi từ trong sách dùng chữ đó), chữ dễ nhầm, gõ/chọn cách đọc, chọn chữ cho từ theo vòng 10 câu, bảng luyện viết 3 chế độ.
- **Ngữ pháp** (`#/grammar`): 並べ替え ★, điền chỗ trống, cách nối (接続), thẻ so sánh các mẫu dễ nhầm.
- **Từ vựng** (`#/vocab`): nghe → nghĩa, nghĩa → gõ từ (kana, romaji hay kanji), từ → nghĩa, chọn cách đọc kiểu 問題1, điền từ vào câu.
- **Nghe** (dưới mỗi bài nghe): Nghe chép chấm kiểu tiếng Nhật (kana/kanji, số, ー), lời thoại chạm từ để xem nghĩa, nhại theo (shadowing) — bản thu chỉ nằm trên máy.

**Thi thử và tiến bộ**
- **Thi thử** (`#/exam`): chế độ Thi thật (giờ như đề thật, nghe một lần) và Luyện (dừng, nghe lại, xem đáp án từng câu). Điểm ước tính kiểu JLPT (0–60 mỗi phần, tổng 180, đỗ khi ≥ 90 và không phần nào dưới 19) do máy chủ tính; kết quả theo từng dạng 問題 (ở Thi thật có cả thời gian mỗi câu so với nhịp nên giữ), "Ôn lại các câu sai", biểu đồ điểm và dự đoán đỗ thận trọng.
- **Luyện theo dạng** (`#/exam/drill`): 14 dạng câu của 言語知識・読解, mỗi bộ là một 問題 của một đề thật (2–12 câu, vài phút), chấm ngay từng câu. Đề cũ ra trước, để dành đề mới cho thi thử. Câu từ vựng, ngữ pháp làm sai (cả khi thi thử) được Ôn tập, Phiên học và Sổ lỗi sai hỏi lại với đủ bốn lựa chọn như trong đề. Mỗi dạng hiện kết quả của khoảng 10 câu mới nhất so với 10 câu trước đó, gộp cả thi thử (`js/type-progress.js`), và có nút dẫn tới dạng nên luyện tiếp.
- **Thống kê** (`#/stats`): bản đồ ngày học 16 tuần, mức sẵn sàng thi từng kỹ năng (nói rõ "Chưa đủ dữ liệu" khi thiếu), báo cáo tuần Thứ Hai–Chủ Nhật so với cùng số ngày tuần trước.
- **Hồ sơ** (`#/profile`): tên, ảnh đại diện, thú cưng đồng hành, chuỗi ngày học có "ngày nghỉ", 24 thành tích gắn với việc học thật. **Bảng xếp hạng** (`#/leaderboard`).

**Gia sư AI (Gemini, qua máy chủ)**
- "Hỏi gia sư về lỗi này" từ Sổ lỗi sai, kết quả thi thử, bài luyện và phiên học; chip "Gia sư đang xem" cho biết gia sư nhận được gì; "Giải thích thêm"; "Tạo 3 câu luyện tương tự" (được kiểm tra trước khi hiện); luyện nói (`#/voice`). App hiện "Còn N lượt hỏi AI hôm nay" (240 lượt / học viên / ngày giờ Tokyo).
- Mọi prompt do máy chủ dựng từ nội dung sách; khoá Gemini chỉ nằm trong `supabase secrets`.

**Dùng ở mọi nơi**
- Tiến độ, lịch ôn, Sổ lỗi sai, câu đã lưu, cài đặt, thời gian học, kết quả nghe chép và tự đánh giá nhại theo đồng bộ theo tài khoản giữa các máy; mất mạng vẫn học được và tự đồng bộ khi có mạng.
- Kế hoạch, thống kê, mục tiêu ngày, mức sẵn sàng và báo cáo tuần tính theo **ngày lịch của máy** (học lúc 23:00 Chủ Nhật ở Việt Nam vẫn thuộc tuần đó); riêng chuỗi ngày học do máy chủ tính, theo múi giờ lưu trên tài khoản (lấy từ máy, đổi tối đa một lần trong 7 ngày).
- Lần đầu dùng có 3 bước làm quen (ngày thi, số phút mỗi ngày, kiểm tra đầu vào). Chế độ "Xem thử" không lưu gì.
- **Giao diện và cỡ chữ** trong Cài đặt: sáng, tối hoặc theo hệ thống; chữ Vừa, Lớn (112,5%) hoặc Rất lớn (125%). Mỗi máy giữ lựa chọn riêng.
- **Chuông thông báo** ở đầu trang: bản mới có gì, form gửi lỗi hoặc góp ý, và kết quả từng góp ý (Đã nhận / Đã sửa / Không sửa, kèm câu trả lời). Chấm đỏ khi có bản mới hoặc có trả lời mới. Dưới lời giải của mỗi câu làm sai có "Báo câu này": mở form với mã câu ghi sẵn. Người vận hành đọc và trả lời bằng `npm run feedback`.

Các đợt thay đổi phía máy chủ theo từng bản: `docs/OPERATIONS.md`.

## Cấu trúc thư mục

| Thư mục / file | Nội dung |
|---|---|
| `index.html`, `sw.js`, `manifest.webmanifest` | Trang duy nhất, service worker (app shell `APP_SHELL`, cache ảnh và dữ liệu), manifest PWA |
| `js/` | ~140 ES module. `app.js` là điểm vào; `router.js` + `route-loader.js` tải lười từng trang (`lesson.js`, `exam.js`, `tutor.js`, `voice.js`, `review.js`, `session-page.js`, `stats-page.js`, `profile-page.js`, `notebook-page.js`, `kanji-drills.js`, `grammar-drills.js`, `vocab-drills.js`, `leaderboard.js`). Các mô hình thuần (không DOM) có test riêng: `fsrs.js`, `learning-engine.js`, `readiness.js`, `weekly-report.js`, `achievements.js`, `exam-score.js`, `study-plan.js`, `local-days.js`, `jp-compare.js`, `furigana.js`, `kanji-study.js`, `grammar-study.js`, `vocab-study.js`… |
| `css/` | `styles.css`, `ux.css`, `learning.css` (nạp từ `index.html`), `app-health.css` (nạp khi cần) |
| `vendor/supabase.js` | `@supabase/supabase-js` đóng gói bằng `npm run build:vendor`, bỏ phần realtime và storage vì app không dùng |
| `data/lessons.json` | Mục lục 233 bài |
| `data/book/` | Nội dung sách: `{kanji,vocabulary,grammar,reading,listening}.json`, bản dịch `*.vietnamese.json`, `*.images.json` + `images/` (ảnh trang WebP), `listening.timings.json`, `verification/` (bằng chứng đáp án theo trang sách) |
| `data/` | `jp-readings.json` (từ điển cách đọc lấy từ chính sách), `kanji-strokes.json` (KanjiVG), `kanji-similar.json`, `kanji-hanviet.json`, `ai-eval/` (bộ ca kiểm tra gia sư) |
| `supabase/` | `migrations/` (theo thứ tự thời gian), `schema.sql` (gộp toàn bộ, chạy lại an toàn), `rollback/`, `functions/` (Edge Functions + `_shared/`) |
| `scripts/` | Dựng dữ liệu, kiểm tra, triển khai (xem dưới) |
| `tests/` | `*.test.mjs` (node --test), `*.db.test.mjs` (Postgres thật), `e2e/*.spec.mjs` (Playwright) |
| `docs/` | `OPERATIONS.md` (vận hành), `EXTRACT_SPEC.md` (schema dữ liệu), `DESIGN_TYPO.md`, các báo cáo rà soát |

## Chạy cục bộ

```powershell
npm ci
npm run build:vendor
python scripts/dev-server.py 4173
```

Mở `http://127.0.0.1:4173/`. Không mở bằng `file://` (trình duyệt cần tải ES modules và JSON qua HTTP). `scripts/dev-server.py` bắt trình duyệt kiểm tra lại mọi file như Vercel (`max-age=0, must-revalidate`); `python -m http.server` cũng chạy được nhưng Chrome có thể giữ JS cũ vài phút.

`config.json` (được commit có chủ ý) trỏ tới project Supabase production bằng publishable key; muốn dùng project khác thì sửa trên máy mình và đừng commit. Bấm "Xem thử không đăng nhập" trên cổng đăng nhập để xem app không cần tài khoản.

## Dữ liệu sách và các script

- Schema: `docs/EXTRACT_SPEC.md`. Kiểm tra nghiêm ngặt: `npm run validate:data` (`scripts/validate-book-data.mjs`); kiểm tra ngữ nghĩa: `npm run audit:content`.
- Trích từ PDF/ảnh (cần `GEMINI_API_KEY`; PDF/MP3 nguồn, ảnh OCR và checkpoint không nằm trong repo):

```powershell
$env:GEMINI_API_KEY = '...'
python scripts/extract_book.py --category grammar --jobs 2   # trích hai lượt, có checkpoint
node scripts/finalize-book-data.mjs                            # đưa checkpoint đủ hai lượt vào data/book, dựng lại mục lục
node scripts/validate-book-data.mjs
```

- Đáp án theo sách: `data/book/verification/*.json` ghi đáp án in trong sách đáp án kèm số trang; `node scripts/apply-source-verification.mjs` áp vào dữ liệu và sinh `js/review-migrations.js` để lượt ôn cũ được chấm lại.
- Sửa cách đọc của một từ đã có thẻ nhớ: ghi `cardIdentity` (`"jp|reading"` cũ) vào từ đó để thẻ giữ nguyên khoá và lịch sử ôn (`js/knowledge-items.js`; ví dụ trong `tests/kanji-readings-v60.test.mjs`, `tests/vocab-readings-v59.test.mjs`).
- Ảnh trang: `python scripts/convert-book-images.py` (PNG → WebP q85).
- Dữ liệu dựng từ sách (chạy lại khi sách đổi; mỗi file có test bắt lệch):
  - `npm run build:jp-readings` → `data/jp-readings.json` (cách đọc theo furigana và danh sách từ của sách, để chấm nghe chép khi gõ bằng kanji).
  - `npm run build:kanji-strokes` → `data/kanji-strokes.json` (KanjiVG; `--refetch` bỏ cache).
  - `npm run build:kanji-similar` → `data/kanji-similar.json` (chữ giống hình, từ đường nét KanjiVG).
  - `npm run build:kanji-hanviet` → `data/kanji-hanviet.json` (`--unihan-only` không gọi AI).
  - `node scripts/build-listening-timings.mjs` → `data/book/listening.timings.json` (mốc đầu, cuối của từng câu lời thoại; cần Python, faster-whisper và GPU NVIDIA).
- Bản dịch tiếng Việt: `scripts/generate-vietnamese-explanations.mjs`, `scripts/generate-kanji-word-vietnamese.mjs`; `scripts/check-vietnamese-glosses.mjs` kiểm tra bản dịch còn đúng mục.
- Đề thi thử nằm ở bảng `exam_content` trên máy chủ: `scripts/load-exam.mjs` (đưa lên), `scripts/export-exam-from-db.mjs` (lấy về).
- Audio: `scripts/upload-audio-github.mjs` (GitHub Release `audio-v1`, xem `docs/OPERATIONS.md`).
- Rà soát mọi bài trong trình duyệt: `node scripts/lesson-sweep.mjs`. Kiểm tra gia sư AI với Gemini thật: `node scripts/eval-tutor.mjs`.
- Phiên bản cache (`?v=N` trong `index.html`, `sw.js`, mọi import): `node scripts/bump-version.mjs` khi phát hành; `npm run check:version` báo lệch.

## Kiểm thử

```powershell
npm run check            # test đơn vị + kiểm tra cú pháp + validate dữ liệu + đồng bộ ?v=
npm run test:coverage    # test đơn vị kèm độ phủ
npm run test:e2e         # Playwright (cổng 4173; trên máy dùng Chrome, CI dùng Chromium)
```

- **Test đơn vị**: `node --test tests/*.test.mjs`. Gồm cả các ngân sách chất lượng: JS của màn hình đầu < 975 KB, tổng CSS < 370 KB, mọi trang tải lười có trong shell đầy đủ `APP_SHELL` (cốt lõi cài ngay, mở rộng tải nền khi mạng phù hợp), mỗi module chỉ một URL (`tests/quality-budgets-v60.test.mjs`); app shell đầy đủ < 2,95 MB, tầng cốt lõi cài ngay < 2,45 MB và gzip < 900 KB (v62) (`tests/sw-caching.test.mjs`).
- **Test trên Postgres thật** (`tests/*.db.test.mjs`): CI chạy ở job `database`; trên máy thì tự bỏ qua nếu không có biến `SCHEMA_TEST_PG`. Cần một Postgres 14+ trống với quyền superuser; test dựng các vai trò kiểu Supabase, chạy mọi migration theo thứ tự rồi `schema.sql` hai lần:

```powershell
$env:SCHEMA_TEST_PG = 'postgres://postgres@127.0.0.1:5432/postgres'
node --test tests/*.db.test.mjs
```

- **E2E**: mọi `tests/e2e/*.spec.mjs` import `test` từ `tests/e2e/support/test.mjs` — fixture này trả lời `config.json` bằng một backend giả, nên không test nào chạm được máy chủ thật (`tests/e2e-isolation.test.mjs` kiểm tra). Có quét axe ở mọi trang (360px và 1440px, sáng và tối: `a11y-sweep.spec.mjs`) và kiểm tra ở mọi trang: không cuộn ngang ở 360/390/430/768px và ở cỡ chữ Rất lớn, mọi nút đủ 44 × 44 px để chạm (`layout-overflow.spec.mjs`). Trong môi trường không ra được Internet, lỗi tải `fonts.googleapis.com` là bình thường.

## Triển khai

- **Web (Vercel)**: `npx vercel --prod` từ thư mục gốc. `.vercelignore` là danh sách cho phép: chỉ những gì app tải lúc chạy mới được đưa lên (`tests/vercelignore.test.mjs`). Header bảo mật và CSP nằm trong `vercel.json` (`tests/vercel-headers.test.mjs`).
- **Supabase**: thứ tự migration, Edge Functions, secret và rollback ở [docs/OPERATIONS.md](docs/OPERATIONS.md).

## Giấy phép dữ liệu và ghi công

- **Nét chữ kanji**: [KanjiVG](https://kanjivg.tagaini.net), Copyright (C) Ulrich Apel, giấy phép **CC BY-SA 3.0**. `data/kanji-strokes.json` trích nguyên văn đường nét; `data/kanji-similar.json` dựng từ đó; cả hai mang khối `license` trong file. App ghi công ở tờ luyện viết, bảng luyện viết, thẻ chi tiết Hán tự và trang luyện Hán tự.
- **Âm Hán Việt**: `data/kanji-hanviet.json` chỉ dùng trường `kVietnamese` của Unihan (Unicode Character Database) để đối chiếu; một âm được giữ khi hai lượt AI khớp nhau hoặc một lượt khớp Unihan, chữ còn tranh chấp được kiểm tay theo từ điển Thiều Chửu (khối `sources` / `provenance` trong file).
- **Nội dung sách, ảnh trang và audio**: trích từ bộ 日本語総まとめ N2 do người dùng sở hữu, để tự học; PDF/MP3 nguồn không nằm trong repo.

## Đặc tả có thẩm quyền

Theo thứ tự ưu tiên: mã nguồn + test tự động, `docs/EXTRACT_SPEC.md`, `docs/DESIGN_TYPO.md`, rồi `docs/OPERATIONS.md`.
