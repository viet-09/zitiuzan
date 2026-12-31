# v102 — Dự báo ôn 14 ngày

Nguồn: daily upgrade 2026-12-31, GitHub issue #21. Production v101, main
`afac273`, không open issue/PR trước run. Feedback không đọc được trong run
này (workspace không có `.env.local` cho `npm run feedback`); mốc đã biết
#7 fixed, feedback-watch riêng vẫn theo dõi.

## Hiện trạng

- Thống kê dự báo ôn 7 ngày (`plannedForecast` mặc định 7, biểu đồ 7 cột),
  trang Hôm nay có dòng dự báo + ôn ưu tiên (v101). Nhưng quyết định thêm
  bài mới hôm nay cần nhìn xa hơn: mục mới học hôm nay quay lại dồn ở
  ngày 8–14, đúng khoảng người học không thấy ở đâu cả.
- Ứng viên khác đã chấm: mở rộng cặp dễ nhầm (cần bằng chứng lỗi thật,
  chưa truy cập được); đa dạng dạng bài ôn kiểu LingoDeer Booster (rủi ro
  nhiễu tín hiệu FSRS); giải thích soạn sẵn cho đề thật (khối lượng/rủi ro
  đúng-sai); FSRS-6 (cổng v72 chưa đủ dữ liệu); Last Answers kiểu WaniKani
  (tổng kết phiên đã liệt kê lỗi sai, giá trị nhỏ hơn).

## Tham khảo thị trường

Bunpro Community (chính thức, 2026-12-27/28, truy cập 2026-12-31): người
học nói rõ họ dùng dự báo ôn 2 tuần để quyết định thêm bài mới hay chỉ ôn;
mất lookahead 2 tuần trong UI mới là điểm bị tiếc nhất. Chỉ học ý tưởng:
nhìn tuần sau để chỉnh nhịp bài mới, copy trung tính. Chi tiết ở
`docs/MARKET_REFERENCES.md`.

## Phạm vi

1. **Hàm thuần `forecastOutlook(reviews, { now, settings })`** trong
   `js/review-load.js`, dựa trên `plannedForecast(..., days: 14)` sẵn có:
   - `forecast`: 14 ngày theo kế hoạch (giới hạn/ngày và chia tồn như cũ).
   - `week1Total` / `week2Total`: tổng mục ngày 1–7 và ngày 8–14.
   - `peakWeek2`: ngày nhiều mục nhất trong tuần sau (`{day, count}`),
     `null` khi tuần sau không có mục nào.
   - `capDaysWeek2`: số ngày trong tuần sau chạm giới hạn ôn mỗi ngày —
     tín hiệu tải đã bão hòa, thêm bài mới hôm nay sẽ dồn vào đó.
   - Dữ liệu hỏng/rỗng trả số 0/`null`, không ném lỗi.
2. **Dòng tuần sau ở Thống kê** (`js/stats-page.js`,
   `data-stats-forecast-week2`), dưới tóm tắt dự báo hiện có; biểu đồ giữ
   7 cột đầu để đọc rõ trên điện thoại, tiêu đề giữ nguyên:
   - Có mục tuần sau: "Tuần sau nữa (8–14 ngày tới): X mục theo kế hoạch,
     nhiều nhất là <thứ> <ngày> với Y mục."
   - Có ngày chạm giới hạn: thêm câu trung tính "Có Z ngày chạm giới hạn
     N mục mỗi ngày — nếu muốn nhẹ nhịp, cân nhắc giảm bài mới vài hôm;
     lịch ôn của từng mục không đổi." Không tự đổi cài đặt, không
     guilt/FOMO/đếm ngược.
   - Tuần sau trống nhưng tuần này có mục: nói rõ chưa có mục nào.
   - Cả hai tuần trống: không hiện dòng này (tóm tắt cũ đã nói đủ).
3. `docs/MARKET_REFERENCES.md` thêm cập nhật 2026-12-31,
   `docs/BACKLOG.md` thêm v102, bump version bằng
   `scripts/bump-version.mjs`, chuông báo bản mới thêm ghi chú v102.

## Ngoài phạm vi / quy tắc giữ nguyên

- Không đổi lịch FSRS, giới hạn ôn mỗi ngày, chia tồn, thứ tự/thành phần
  phiên học, bài mới mỗi ngày, schema, đồng bộ, quota AI, giải thích.
- Không thêm nút/cài đặt mới; dòng này chỉ giúp quyết định nhịp bài mới.
- Không hứa hẹn độ chính xác: dự báo theo kế hoạch hiện tại, học thêm/sai
  thêm sẽ đổi số (copy dùng "theo kế hoạch" như dòng hiện có).

## Hiệu năng / tương thích / rollback

- `plannedForecast` đã chạy ở Thống kê; thêm 7 ngày chỉ là vòng lặp trên
  cùng danh sách, không fetch mới, không CSS mới (dùng lớp
  `stats-section__summary` sẵn có). Không nới ngân sách shell/CSS/
  first-screen; nếu vượt, rút gọn code/comment.
- Không lưu dữ liệu mới; rollback là revert commit v102 rồi bump version.
- Accessibility: đoạn văn thường như tóm tắt hiện có; không thêm nút,
  không đổi focus, không tràn ngang ở 360px.

## Test viết trước / nghiệm thu

- `tests/forecast-14d-v102.test.mjs` đỏ trước: week1/week2/peak/capDays
  đúng với mục đến hạn rải 14 ngày và giới hạn ngày; rỗng/hỏng trả 0;
  stats-page dùng `forecastOutlook` và render `data-stats-forecast-week2`
  với copy trung tính.
- `npm run check` xanh (gồm validate + version), coverage, e2e liên quan
  nếu có Chromium local (không có thì CI chạy).
- PR → CI xanh → merge → xóa branch → production phục vụ v102
  (`n2-journal-v102`, assets `?v=102`) → đóng issue #21 kèm bằng chứng.
- Chưa kiểm chứng được: thiết bị thật, đăng nhập thật trên production,
  người học có chỉnh nhịp bài mới nhờ dòng này không, feedback mới
  (thiếu `.env.local` trong run này).
