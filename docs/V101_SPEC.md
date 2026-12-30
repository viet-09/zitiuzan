# v101 — Ôn ưu tiên hôm nay

Nguồn: daily upgrade 2026-12-30, GitHub issue #19. Production v100, main
`4791db9`, không open issue/PR trước run, không feedback mới (mốc #7).

## Hiện trạng

- Trang Hôm nay hiện tổng số mục đến hạn và một dòng dự báo
  (`buildTodayGuidance`), Thống kê có dự báo 7 ngày theo kế hoạch. Nhưng
  người học đã đăng nhập không biết, trong phần phiên hôm nay thật sự sẽ
  giao (`planReviewLoad().offered`, đã gồm giới hạn ôn mỗi ngày và chia
  tồn), bao nhiêu mục còn yếu/mới nên ôn trước, và bao nhiêu mục đã được
  chia sang ngày sau. Sau kỳ nghỉ, con số tổng đến hạn đọc như một bức
  tường dù kế hoạch đã chia nhỏ.
- Ứng viên khác đã chấm: giải thích soạn sẵn cho đề thật (khối lượng và
  rủi ro đúng/sai, không an toàn trong một ngày); FSRS-6 (cổng hiệu chỉnh
  v72 chưa đủ dữ liệu); mở rộng cặp dễ nhầm (tăng dần, để sau); đa dạng
  dạng bài ôn kiểu LingoDeer Booster (rủi ro nhiễu tín hiệu FSRS, cần spec
  riêng); đáp án phiên này kiểu WaniKani Last Answers (giá trị nhỏ hơn,
  cần lưu thêm trạng thái phiên).

## Tham khảo thị trường

WaniKani (chính thức, 2025-10-31, truy cập 2026-12-30): Priority Reviews
Indicator tách mục Apprentice — còn yếu/mới, dễ quên nếu trễ hẹn — khỏi
tổng hàng đợi, để người học quyết định ôn ngay hay để tối; không có mục
ưu tiên thì để sau vẫn ổn. Chỉ học ý tưởng: tách phần nên ôn trước khỏi
tổng số, copy trung tính không gây áp lực. Chi tiết ở
`docs/MARKET_REFERENCES.md`.

## Phạm vi

1. **Hàm thuần `priorityReviewSummary(reviews, { now, settings })`** trong
   `js/review-load.js`, dựa trên `planReviewLoad` sẵn có:
   - `due`: tổng mục đến hạn theo kế hoạch; `today`: số mục phiên hôm nay
     sẽ giao (`offered`); `deferred`: số mục chia sang ngày sau;
     `daysToClear`, `spread`, `perDay` lấy nguyên từ kế hoạch.
   - `priority`: mục trong `offered` còn yếu/mới theo cùng ngưỡng củng cố
     của `reviewMastery` (lần gần nhất sai, hoặc đúng dưới 3 lần, hoặc
     khoảng cách ôn dưới 3 ngày; `reviewMastery` tự nó trả `due` cho mọi
     mục đến hạn nên không dùng trực tiếp). Chỉ đếm trong phần hôm nay
     sẽ giao, để con số luôn hành động được ngay; không hứa hẹn về phần đã
     chia sang ngày sau.
   - `recentMistakes`: mục trong `offered` sai trong
     `RECENT_MISTAKE_DAYS` ngày gần nhất (cùng luật kế hoạch đã dùng).
   - Dữ liệu hỏng/rỗng trả số 0, không ném lỗi.
2. **Dòng "Ôn ưu tiên hôm nay"** trong khối phiên học hôm nay ở trang Hôm
   nay (`js/dashboard.js`, `data-priority-reviews`), ngay dưới dòng dự báo:
   - Có mục ưu tiên: "Ôn ưu tiên hôm nay: X mục còn yếu/mới trong Y mục
     phiên sẽ giao" (+ "gồm Z lỗi gần đây" khi Z > 0).
   - Không có mục ưu tiên nhưng có mục hôm nay: nói rõ không có mục ưu
     tiên, phần đến hạn để tối vẫn ổn.
   - Có phần chia sang ngày sau: thêm câu trung tính "W mục còn lại đã
     chia sang các ngày sau (khoảng N ngày)" khi đang chia tồn, hoặc "để
     sang ngày mai" khi chỉ vượt giới hạn ngày. Không chữ guilt/FOMO,
     không đếm ngược.
   - Không có mục đến hạn: không hiện dòng này.
3. `docs/MARKET_REFERENCES.md` thêm cập nhật 2026-12-30,
   `docs/BACKLOG.md` thêm v101, bump version bằng
   `scripts/bump-version.mjs`, chuông báo bản mới thêm ghi chú v101.

## Ngoài phạm vi / quy tắc giữ nguyên

- Không đổi lịch FSRS, giới hạn ôn mỗi ngày, cách chia tồn, thứ tự hay
  thành phần phiên học, schema, đồng bộ, quota AI, giải thích đáp án.
- Không thêm nút lọc phiên riêng: phiên hôm nay đã giao đúng phần
  `offered`; dòng này chỉ giúp quyết định thời điểm ôn.
- Không hiện số ước tính ghi nhớ mới, không so sánh người học.

## Hiệu năng / tương thích / rollback

- `js/review-load.js` đã nằm trong đồ thị màn hình đầu qua
  `plannedForecast`; hàm mới chỉ đếm trên danh sách `offered` đã tính, không
  thêm fetch, không vào CSS mới (dùng lớp `today-forecast` sẵn có). Không
  nới ngân sách shell/CSS/first-screen; nếu vượt, rút gọn code/comment.
- Không lưu dữ liệu mới; rollback là revert commit v101 rồi bump version.
- Accessibility: đoạn văn thường như dòng dự báo hiện có; không thêm nút,
  không đổi focus, không tràn ngang ở 360px (chữ tự xuống dòng).

## Test viết trước / nghiệm thu

- `tests/priority-reviews-v101.test.mjs` đỏ trước: ưu tiên chỉ đếm mục
  `learning` trong `offered` (mục đã củng cố/nhớ lâu và mục bị chia sang
  ngày sau không tính), lỗi gần đây theo cửa sổ 2 ngày, deferred/
  daysToClear khi tồn lớn, rỗng/dữ liệu hỏng trả 0; dashboard import và
  render `data-priority-reviews` với copy trung tính, ẩn khi không đến hạn.
- `npm run check` xanh (gồm validate + version), coverage, e2e liên quan
  nếu có Chromium local (không có thì CI chạy).
- PR → CI xanh → merge → xóa branch → production phục vụ v101
  (`n2-journal-v101`, assets `?v=101`) → đóng issue #19 kèm bằng chứng.
- Chưa kiểm chứng được: thiết bị thật, đăng nhập thật trên production,
  người học có đổi thời điểm ôn nhờ dòng này không (ghi rõ trong báo cáo).
