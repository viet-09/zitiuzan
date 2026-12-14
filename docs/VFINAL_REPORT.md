# 日本語総まとめ N2 — Báo cáo VFinal

Ngày kiểm tra: 14/12/2026 (JST). Nhánh `vfinal`, cache PWA `n2-journal-v45`.

- Nhánh `vfinal` đã push lên GitHub nhưng chưa merge vào `main`, nên trang production chưa đổi.
- Ngày 14/12/2026 đã deploy 3 Edge Function có hạn mức AI: `mint-live-token` v35, `exam-review-explain` v27, `lesson-review-quiz` v12.

## 0. Quyết định phát hành

**Chưa phát hành production.** Mã nguồn đã sẵn sàng để thử trên staging. Phần còn chặn đều nằm ngoài phạm vi có thể tự làm trong repo:

1. Thu hồi và thay khóa Gemini từng bị lộ trong lịch sử git công khai (mục 6, C1). Việc này chủ tài khoản phải làm trên Google AI Studio.
2. Deploy `exam-review` và `gemini-proxy`. Hai hàm này vẫn chạy bản 25/8, chưa có bản sửa bảo mật tháng 10:
   - `exam-review` trả khóa đáp án của mọi câu cho bất kỳ ai nộp một bài;
   - `gemini-proxy` chỉ giới hạn lượt gọi trong bộ nhớ.

   3 hàm có hạn mức AI đã được deploy.
3. Thử trên staging bằng tài khoản test: Google OAuth thật, hai tài khoản trên một máy, hai thiết bị, gia sư AI và luyện nói trực tuyến, thi thử.
4. Có tập đáp án 別冊 của sách Ngữ pháp để xác minh 160 câu 7日目 còn lại.

## 1. Thay đổi so với RC v44

| Hạng mục | v44 | VFinal |
|---|---|---|
| Đáp án lấy từ sách in | 1.899 câu, trong đó 478 đáp án do AI suy luận và 122 câu không chấm được (hai nhóm có thể giao nhau) | 1.811/1.971 câu có khóa in trong sách và số trang PDF; 0 đáp án AI; 160 câu chưa có khóa (thiếu 別冊) |
| Dạng câu hỏi | Chỉ chọn một | Thêm 並べ替え (sắp xếp), chọn nhiều đáp án, câu viết (hiện đáp án, không tự chấm), ○/× kèm câu sửa in trong sách |
| Bài đọc | 16 bài lệch ngày, 7 câu bị cách ly | Dựng lại theo thứ tự sách; 0 lệch ngày, 0 câu chỉ có lựa chọn số |
| Học hằng ngày | Nút chỉ mở một bài | Một nút chạy cả phiên: khởi động → ôn đến hạn (lỗi sai trước) → thẻ nhớ → bài mới → tổng kết |
| Người mới | Dashboard đầy số 0 | Kiểm tra đầu vào 12 câu; ẩn chỉ số chưa đo; kỹ năng chưa có dữ liệu ghi "Chưa có câu trả lời" |
| Desktop | Header khoảng 230px, cùng bố cục với mobile | Header 115px, thanh mục lục bên trái từ 1100px, hai cột (phiên học, năng lực) |
| Mobile | Cáo đứng đè thanh điều hướng và nội dung | Cáo nép ở mép trái phía trên thanh điều hướng; chạm vào thì Cáo ra cùng bảng nhiệm vụ; ẩn ở trang gia sư/luyện nói |
| Gia sư AI | Nhận JSON thô, cắt ở 10.000 ký tự | Câu hỏi, lựa chọn, câu đã chọn, đáp án và nguồn diễn đạt bằng tiếng Việt; ngữ cảnh 16.000 ký tự; có bộ đánh giá tái lập |
| Bảo mật | — | Cô lập dữ liệu giữa các tài khoản trên cùng máy; hạn mức AI cho 3 hàm còn thiếu; thông báo hết phiên rõ ràng |
| Kiểm thử | 212 unit, 19 E2E | 245 unit, 20 E2E, kiểm tra cú pháp 91 tệp JS, đối chiếu bằng chứng nguồn |

## 2. Xác minh giáo trình

**Phương pháp.** Mọi khóa đáp án được đọc từ bản scan sách Somatome N2 (5 tập, bản của người học, không đưa vào repo). Bằng chứng nằm ở `data/book/verification/`: 1.985 mục, mỗi mục ghi số trang PDF và đáp án in. `scripts/apply-source-verification.mjs` áp bằng chứng vào dữ liệu. `tests/source-verification.test.mjs` báo lỗi nếu có khóa không còn khớp trang nguồn. Quy tắc chi tiết ở `data/book/verification/README.md`, trong đó có quy tắc không thêm khóa nào không in trong sách.

| Kỹ năng | Bài | Câu | Khóa từ sách | Chưa có khóa | Dạng đặc biệt |
|---|---:|---:|---:|---:|---:|
| Hán tự | 56 | 574 | 574 | 0 | 0 |
| Từ vựng | 56 | 581 | 581 | 0 | 0 |
| Ngữ pháp | 56 | 526 | 366 | 160 | 72 |
| Đọc hiểu | 42 | 138 | 138 | 0 | 34 |
| Nghe hiểu | 23 | 152 | 152 | 0 | 3 |
| **Tổng** | **233** | **1.971** | **1.811** | **160** | **109** |

- Số câu tăng từ 1.899 lên 1.971 vì hai lý do. Câu có nhiều chỗ trống được tách thành một câu cho mỗi chỗ trống, như sách in. Các câu nghe bị thiếu được bổ sung từ sách. ID 233 bài giữ nguyên.
- `npm run audit:content` hiện gắn cờ 160 bản ghi (v44: 643). Đó đúng là 160 câu 7日目 実戦 của sách Ngữ pháp. Sách ghi 答えは別冊, và tập 別冊 không có trong bản scan. Các câu này giữ nhãn `unverified`: ứng dụng chỉ hiện đáp án lưu sẵn như gợi ý tham khảo, và không tính vào chỉ số năng lực.
- **Bảo toàn tiến độ.** `js/review-migrations.js` ánh xạ 432 khóa ôn tập. Lệnh này chạy khi khởi động và sau mỗi lần kéo dữ liệu từ cloud.
  - 136 bản ghi chuyển sang câu đã sửa. Nếu bản ghi được chấm theo khóa cũ sai, nó được đặt lại thành "đến hạn ngay".
  - 296 bản ghi được giữ trong lịch sử nhưng loại khỏi chỉ số, trừ khi đã khớp phiên bản mới.
  - Không người học nào giữ tiến độ có được nhờ một khóa sai.
- **Âm thanh.** 147/147 tệp phản hồi HTTP 200: 116 track bài nghe và 31 đề thi.
- **Phần chưa xác minh trong đợt này:**
  - Phần giải nghĩa: nghĩa tiếng Anh lấy nguyên văn từ sách; tiếng Việt do AI tạo khi bấm, đã gắn nhãn và chưa được giáo viên duyệt.
  - Furigana của toàn bộ văn bản.
  - Đồng bộ thời gian giữa audio và transcript.
  - Khóa đáp án của 31 đề thi thử. 22 đề (2010-07 → 2021-07) có nguồn đáp án trên máy, trong thư mục `N2/`: 2 tệp .doc, 19 PDF scan không có lớp chữ và 4 ảnh chụp. Cần đọc khoảng 250 trang scan, chưa làm trong đợt này. 9 đề (2021-12 → 2025-12) không có nguồn đáp án trên máy.

## 3. Phiên học, lộ trình và lịch ôn

- **Bắt đầu phiên học:** một luồng liên tục, gồm các bước sau.
  - Khởi động bằng mục đã biết.
  - Ôn mục đến hạn, lỗi sai trước.
  - Thẻ nhớ đến hạn.
  - Bài đọc/nghe có mục đến hạn.
  - Bài mới theo kế hoạch: nội dung, luyện tập có khóa từ sách, thẻ nhớ.
  - Tổng kết: đã học gì, cần sửa gì, ngày mai ôn gì.

  Các bước chỉ lấy từ dữ liệu thật của người học và giáo trình, không thêm cho đủ.
- **Kiểm tra đầu vào** gồm 12 câu có khóa in trong sách, lấy từ tuần 2/4/6/8 của Hán tự, Từ vựng và Ngữ pháp. Kết quả chỉ dời điểm bắt đầu của kế hoạch; bài được bỏ qua không bao giờ bị đánh dấu là đã học.
- **Lịch ôn:**
  - Đúng thì khoảng cách nhân 2,2, tối đa 60 ngày.
  - Sai thì quay lại ôn.
  - Trả lời đúng khi chưa đến hạn không kéo dài khoảng cách.
  - Hạn ôn tính theo ngày địa phương.

  Đây là thuật toán khoảng cách đơn giản, **không phải FSRS**, và chưa được hiệu chỉnh bằng dữ liệu học thật.
- **Giới hạn đã biết:**
  - Chỉ câu chọn một có khóa in trong sách được đưa vào lịch ôn. 109 câu sắp xếp/chọn nhiều/viết được luyện trong bài nhưng chưa có lịch ôn riêng.
  - Kết quả kiểm tra đầu vào lưu trên thiết bị, chưa đồng bộ giữa thiết bị.
  - Kiểm tra đầu vào chỉ ước lượng thô cho 3 kỹ năng; Đọc và Nghe chưa được đánh giá.

## 4. Giao diện

Giữ nguyên bản sắc: nền giấy kem, chữ đen/đỏ, phong cách sổ học tiếng Nhật, Cáo pixel.

- **Desktop (≥1100px):**
  - Header gọn, khoảng 115px (v44: khoảng 230px).
  - Thanh 目次 · Mục lục cố định bên trái.
  - Dashboard hai cột: thẻ phiên học, kiểm tra đầu vào và kế hoạch bên trái; năng lực và ngày thi bên phải.
  - Đáy nút "Bắt đầu phiên học" ở y=323px trên màn 1440×900.
  - Bảng theo dõi bài thi không còn đè câu hỏi hay header. Đã đo ở 1100, 1200, 1280, 1500 và 1920px; E2E kiểm tra ở 1200px.
- **Tablet (768px):** một cột, không tràn ngang.
- **Mobile (390px):**
  - Tiêu đề một dòng, header 97px; nút bắt đầu nằm trong màn hình đầu.
  - Cáo nép 40% ra ngoài mép trái phía trên thanh điều hướng và không đi dạo đè nội dung. Chạm vào thì Cáo ra cùng bảng nhiệm vụ; đóng thì quay lại mép.
  - Trang gia sư/luyện nói ẩn Cáo để không che ô nhập; thanh công cụ gia sư nằm trên một hàng.
  - Nút hồ sơ dùng chung kiểu nút của ứng dụng.
- **Sửa thêm:**
  - Tiêu đề bài trong bảng nhiệm vụ của Cáo trước đây hiện mã furigana thô; nay hiển thị đúng.
  - Hàng thống kê toàn số 0 được ẩn với người mới.
  - Hết phiên đăng nhập (HTTP 401) hiện thông báo tiếng Việt rõ ràng ở gia sư, thi thử và luyện nói.

| Đo cục bộ (3 lần, Chrome) | 1440×900 | 768×1024 | 390×844 |
|---|---|---|---|
| Từ điều hướng đến tiêu đề dashboard | 546–820 ms | 601–645 ms | 594–795 ms |
| Chiều cao header | 115px | 115px | 97px |
| Tràn ngang / lỗi trang | 0 / 0 | 0 / 0 | 0 / 0 |

Đây là số đo trên máy cục bộ (khoảng 2,3 MB tải về), không phải Core Web Vitals production.

Ảnh trước/sau trong `vfinal-qa/` được chụp với người học mới, không có dữ liệu tài khoản thật:
- v44: `v44-dashboard-1440.png`, `v44-dashboard-390.png`;
- VFinal: `vfinal-dashboard-1440.png`, `vfinal-dashboard-390.png`, `vfinal-exam-1200.png`, `vfinal-tutor-390.png`.

## 5. Gia sư AI

- **Prompt:**
  - Câu cần giải thích được diễn đạt bằng tiếng Việt: đề, các lựa chọn, câu người học chọn, đáp án và nguồn ("đáp án in trong sách" hoặc "gợi ý tham khảo — sách không in đáp án").
  - Nhãn nội bộ (`book-key`, `unverified`…) không còn lọt vào câu trả lời.
  - Câu chưa xác minh buộc phải nói rõ là gợi ý tham khảo.
  - Ngữ cảnh bài tăng từ 10.000 lên 16.000 ký tự. Trước đây bài l5d1 bị cắt mất 19 câu cuối; nay mọi bài vừa giới hạn, có test kiểm tra.
- **Bộ đánh giá:**
  - `data/ai-eval/tutor-cases.json` gồm 11 tình huống: 5 kỹ năng, 4 dạng câu, câu chưa xác minh, câu cuối của bài dài nhất, và trò chuyện tự do.
  - `tests/tutor-eval.test.mjs` kiểm tra offline trong `npm test`.
  - `node scripts/eval-tutor.mjs [--model …]` gọi Gemini thật; khóa đọc trong tiến trình, không in ra.
- **Kết quả** (`data/ai-eval/last-run.json`, model `gemini-3.5-flash-lite`, model dự phòng cuối trong chuỗi production):
  - 11/11 đạt; độ trễ trung vị 2,0 giây.
  - 24.159 token vào và 4.802 token ra cho 11 lượt, tức khoảng 2.200 token vào và 440 token ra mỗi lượt.
  - Các vòng chạy trước phát hiện và đã sửa: lặp lại nhãn nội bộ, ngoặc furigana lồng nhau, chép lại JSON thô.
- **Giới hạn:**
  - Chấm điểm bằng quy tắc: có tiếng Việt, có tiếng Nhật, nêu đúng đáp án, rào đón khi chưa xác minh, không tự nhận "đáp án chính thức", ngoặc furigana cân bằng. Cách chấm này không thay được giáo viên đánh giá chất lượng sư phạm.
  - Chưa chạy với model mặc định `gemini-3.7-flash`, để tránh tiêu hạn mức miễn phí dùng chung trong ngày.
  - Chưa thử đường Edge Function với phiên đăng nhập thật, và chưa thử luyện nói (Live API).

## 6. Bảo mật và kỹ thuật

**Đã sửa (cục bộ):**

| Vấn đề | Cách sửa |
|---|---|
| Dữ liệu người học trước có thể chuyển sang tài khoản sau trên cùng máy, kể cả qua lần chuyển hướng đăng nhập Google (H1) | `claimUserScopedStorage` ghi chủ sở hữu dữ liệu; tài khoản khác đăng nhập thì dữ liệu cũ bị xóa (`js/account-storage.js`, `js/app.js`) |
| 3 hàm gọi Gemini không trừ hạn mức ngày (H2) | `exam-review-explain`, `lesson-review-quiz`, `mint-live-token` trừ lượt qua `consume_ai_calls` trước khi gọi Gemini và từ chối khi lỗi. Đã deploy 14/12/2026; mỗi hàm khởi động đúng và trả 401 khi không có phiên đăng nhập |
| Service worker không lưu được module tải lúc chạy, nên mở lại khi offline bị hỏng | Clone response trước khi trả về; cache lên 67 mục; E2E mở lại offline trên iPhone đạt |
| Máy chủ dev từ chối kết nối khi tải nhiều module cùng lúc | Backlog 128, HTTP/1.1 |
| Không có kiểm tra cú pháp cho module chỉ chạy trên trình duyệt | `npm run check:syntax` (91 tệp), nằm trong `npm run check` |

**Kết quả review bảo mật (đọc mã, không chạm production):**

- **Đạt:** RLS và policy, hàm SECURITY DEFINER, xác thực ở Edge Function.
- **Nghiêm trọng (C1):** khóa Gemini từng nằm trong lịch sử git của repo công khai (commit `ff33826` thêm vào, `748ac46` xóa đi).
  - Phải thu hồi và thay khóa. Viết lại lịch sử chỉ là tùy chọn, vì các bản fork và cache vẫn giữ bản cũ.
- **Trung bình, chưa sửa, cần chủ dự án quyết định:**
  - M1: nộp một bài thi là lộ toàn bộ đáp án đề.
  - M2: bộ câu hỏi ôn AI dùng chung có thể bị đầu độc qua `existing_prompts` do client gửi.
  - M3: bảng xếp hạng hiển thị `user_id` và họ tên Google, không có tùy chọn ẩn.
  - M4: dữ liệu sách và audio có bản quyền đang công khai, cùng các tệp bằng chứng chép khóa đáp án từ sách.
- **Thấp:**
  - Khóa Gemini gửi trong query `?key=` nên có thể vào log.
  - Một số cột văn bản không giới hạn độ dài.
  - INSERT `user_profiles` cho phép đặt các trường do server quản lý.
  - Sổ hạn mức trong `gemini-proxy` cho qua khi lỗi.
  - `.vercel/project.json` và `.claude/settings.json` được commit.
- **Cấu hình production:** `LESSON_CORPUS_BASE_URL` chưa được đặt. Bộ câu ôn AI mới vì vậy chỉ trả cho người yêu cầu, không lưu vào bảng dùng chung; các bộ đã lưu trước đó vẫn dùng được.
- **Rủi ro còn lại đã chấp nhận:**
  - Máy cài bản cũ chưa có chủ sở hữu, nên tài khoản đầu tiên đăng nhập sau cập nhật nhận dữ liệu cục bộ. Xóa đi thì mọi người dùng sẽ mất lịch sử gia sư chỉ lưu cục bộ.
  - Sau chuyển hướng OAuth, dữ liệu cũ có thể hiện thoáng qua trước khi bị xóa.
  - Hàng đợi offline chưa gửi của tài khoản trước bị bỏ khi tài khoản khác đăng nhập, vì không thể gửi thiếu phiên của tài khoản đó.

## 7. Kết quả kiểm thử

| Kiểm tra | Kết quả |
|---|---|
| `npm test` | 245/245 |
| `npm run check:syntax` | 91/91 tệp |
| `npm run validate:data` | PASS: 20 JSON, 233 bài, 1.971 câu, 0 cảnh báo |
| `npm run check:version` | PASS: v45 |
| Playwright `--workers=1` | 20/20 (chạy cục bộ, sau mọi thay đổi) |
| Audit giáo trình | 160 cờ, đều là câu thiếu 別冊 |
| Audio | 147/147 HTTP 200 |
| Đánh giá gia sư AI | 11/11 (`gemini-3.5-flash-lite`) |
| Review độc lập bản diff | 2 lỗi HIGH về bố cục (Cáo bị thanh mục lục che, bảng theo dõi thi đè câu hỏi) và 2 lỗi LOW đã sửa, có E2E; 2 điểm MEDIUM ghi nhận ở mục 6 |

## 8. Cổng chất lượng

| Cổng | Kết quả | Bằng chứng / lý do |
|---|---|---|
| Khóa đáp án theo sách, có nguồn | PASS cho 1.811 câu | Bằng chứng trang PDF và test đối chiếu |
| 160 câu Ngữ pháp 7日目 | BLOCKED | Thiếu tập 別冊 |
| Khóa đáp án 22 đề có nguồn trên máy (2010-07 → 2021-07) | FAIL (chưa đối chiếu) | Nguồn là bản scan; chưa đọc trong đợt này |
| Khóa đáp án 9 đề 2021-12 → 2025-12 | BLOCKED | Không có nguồn đáp án trên máy |
| Luồng học chính (bài, ôn, phiên học, kiểm tra đầu vào, thi thử, gia sư) | PASS cục bộ | 20 E2E |
| Lịch ôn và chỉ số năng lực | PASS về hành vi | Unit test; chỉ dùng bằng chứng từ khóa in trong sách; không phải FSRS; hiệu quả học chưa đo |
| Giao diện desktop/mobile | PASS cục bộ | Ảnh 1440/1200/768/390, E2E hình học |
| Gia sư AI và fallback | PASS trên bộ đánh giá | 11/11 với model dự phòng |
| AI trên production (model mặc định, Edge Function, luyện nói) | BLOCKED | Cần phiên đăng nhập thật và hạn mức |
| Xác thực, cô lập dữ liệu phía client | PASS | Unit test chuyển tài khoản |
| RLS production, verify_jwt, cấu hình auth | BLOCKED | Mới đọc `schema.sql`; chưa so với production |
| Hai tài khoản / hai thiết bị thật | BLOCKED | Cần staging và tài khoản test |
| Đồng bộ và khôi phục offline | PASS cục bộ | E2E mở lại offline, test hàng đợi |
| Chấm điểm JLPT (điểm thô, điểm chuẩn hóa, ngưỡng N2) | PASS về logic | Unit test |
| Bí mật / khóa API | FAIL | Khóa cũ trong lịch sử git chưa được thu hồi (người dùng xác nhận) |
| Hạn mức AI trên production, 3 hàm | PASS | Đã deploy và khởi động đúng; chưa thử với phiên đăng nhập thật |
| Hạn mức AI trên production, `gemini-proxy` | FAIL | Bản 25/8 chưa dùng sổ hạn mức |
| Bản sửa bảo mật tháng 10 trên production | FAIL | `exam-review` (lộ khóa đáp án) và `gemini-proxy` chưa deploy |
| Hiệu năng | PASS cục bộ / BLOCKED staging | Core Web Vitals cần staging |
| Truy cập (a11y) | PASS ở phần đã kiểm tra | axe trên dashboard mobile; chưa audit toàn bộ |
| Chống hồi quy | PASS | 245 unit, 20 E2E, kiểm tra cú pháp, version, dữ liệu |
| Migration và bảo toàn dữ liệu | PASS (test) / BLOCKED (dữ liệu thật) | Unit test ánh xạ 432 khóa |

## 9. Vận hành

- Kiểm tra trước khi commit: `npm run check`, `npm run audit:content`, `npx playwright test --workers=1`.
- Đánh giá gia sư: `node scripts/eval-tutor.mjs` (mặc định flash-lite, khoảng 11 lượt gọi).
- Chạy cục bộ: `python scripts/dev-server.py 4173`, rồi mở http://127.0.0.1:4173.
- Thay nội dung hoặc mã phía client thì tăng version bằng `node scripts/bump-version.mjs <n>`.
- Deploy theo [OPERATIONS.md](OPERATIONS.md) sau khi hoàn tất các điều kiện ở mục 0.
