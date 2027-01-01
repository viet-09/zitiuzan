# v104 — Đáp án vừa rồi trong tổng kết phiên học

Nguồn: daily upgrade 2027-01-01, GitHub issue #25. Production v103, main
`9de18e4`, không open issue/PR trước run. Feedback không đọc được trong run
này (workspace thiếu `.env.local` cho `npm run feedback`, connector Supabase
chỉ quản lý Edge Function); mốc đã biết feedback #8 fixed ở v103,
feedback-watch riêng vẫn theo dõi.

## Hiện trạng

- Tổng kết phiên (`summaryMarkup` trong `js/session-page.js`) chỉ liệt kê
  tối đa 6 lỗi sai gần nhất trong khi `results.mistakes` lưu tối đa 20, và
  không nói phần bị cắt — người học tưởng phiên chỉ có 6 lỗi.
- Đáp án đúng trong phiên không xem lại được ở đâu: muốn kiểm tra một câu
  vừa trả lời đúng (đọc/nghĩa có đúng như mình nghĩ không) là không có
  đường nào ngoài mở lại bài.
- Ứng viên khác đã chấm: mở rộng cặp dễ nhầm (cần bằng chứng lỗi thật,
  chưa truy cập được); đa dạng dạng bài ôn (rủi ro nhiễu tín hiệu FSRS);
  giải thích soạn sẵn cho đề thật (khối lượng lớn); FSRS-6 (cổng v72 chưa
  đủ dữ liệu).

## Tham khảo thị trường

WaniKani Blog chính thức, "Viewing Your Last Answers During Reviews"
(2026-08-24, truy cập 2027-01-01): tab Last Answers thay Last 10, xem mọi
đáp án đúng và sai đã trả lời trong phiên ôn. Chỉ học ý tưởng xem lại đáp
án vừa rồi, không sao chép giao diện/nội dung/thương hiệu. Chi tiết ở
`docs/MARKET_REFERENCES.md`.

## Phạm vi

1. **`results.answers`** trong `js/study-session.js`: `addResult` ghi thêm
   `{prompt, correctAnswer, correct}` cho mỗi câu hỏi/thẻ nhớ có prompt,
   giữ tối đa 30 mục gần nhất. Counts (`answered/correct/cards/remembered`),
   `mistakes` (cap 20) và `lessons` giữ nguyên hành vi. Kết quả phiên cũ
   lưu trước v104 (không có `answers`) vẫn dùng được: mặc định mảng rỗng.
   Thẻ nhớ trong phiên truyền prompt/đáp án vào `addResult` như câu hỏi.
2. **Tổng kết phiên** (`js/session-page.js`):
   - Mục gấp/mở `<details class="session-last-answers">` với tiêu đề
     "Đáp án vừa rồi (N)", liệt kê mới nhất trước: chữ "Đúng"/"Chưa đúng"
     (không chỉ màu), dòng đầu của prompt và đáp án đúng. Chỉ hiện khi có
     ít nhất một đáp án.
   - Khi tổng số câu+thẻ đã trả lời vượt số đáp án đang giữ (30), ghi rõ
     chỉ hiện 30 đáp án gần nhất.
   - "Lỗi sai cần nhớ" ghi tổng số lỗi trong tiêu đề; khi lỗi nhiều hơn 6,
     ghi rõ đang hiện 6 lỗi gần nhất, phần còn lại ở Sổ lỗi sai.
3. `docs/MARKET_REFERENCES.md` thêm cập nhật 2027-01-01,
   `docs/BACKLOG.md` thêm v104, bump version bằng
   `scripts/bump-version.mjs`, chuông báo bản mới thêm ghi chú v104.

## Ngoài phạm vi / quy tắc giữ nguyên

- Không đổi FSRS, chấm điểm, sổ lỗi sai, thứ tự/thành phần phiên, schema,
  đồng bộ, quota AI, quy tắc giải thích. `answers` chỉ nằm trong trạng
  thái phiên trên máy như `mistakes` hiện nay, không đồng bộ, không xuất
  dữ liệu.
- Không thêm nút/cài đặt; không guilt/FOMO; copy trung tính.

## Hiệu năng / tương thích / rollback

- Thêm tối đa 30 mục nhỏ vào JSON phiên trên máy; không fetch mới. CSS chỉ
  thêm một rule cho summary của details (min-height 44px). Không nới ngân
  sách shell/CSS/first-screen; nếu vượt, rút gọn code/comment.
- Accessibility: `<details>/<summary>` gốc, chạm được >=44px, trạng thái
  đúng/sai bằng chữ, không tràn ngang ở 360px (`overflow-wrap` sẵn có của
  danh sách tổng kết).
- Rollback: revert commit v104 rồi bump version; phiên đang dở có thêm
  trường `answers` vẫn mở được ở bản cũ (trường lạ bị bỏ qua).

## Test viết trước / nghiệm thu

- `tests/last-answers-v104.test.mjs` đỏ trước: `addResult` ghi answers
  đúng thứ tự/cap 30/không đổi counts+mistakes; kết quả cũ thiếu `answers`
  không vỡ; session-page render `session-last-answers`, copy phần bị cắt
  của lỗi sai và đáp án; thẻ nhớ truyền prompt/đáp án.
- `npm run check` xanh (gồm validate + version), coverage; e2e liên quan
  nếu có Chromium local (không có thì CI chạy).
- PR -> CI xanh -> merge -> xóa branch -> production phục vụ v104
  (`n2-journal-v104`, assets `?v=104`) -> đóng issue #25 kèm bằng chứng.
- Chưa kiểm chứng được: thiết bị thật, đăng nhập thật trên production,
  feedback mới (thiếu `.env.local` trong run này).
