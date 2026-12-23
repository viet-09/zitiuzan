# v94 — Bấm vào thẻ nhớ để lật đáp án

Nguồn: feedback trong app #3 (2026-12-23, từ v92, trang `#/mistakes`), GitHub issue #5.
Chủ dự án yêu cầu sửa ngay, release bản mới, rồi đánh dấu feedback đã sửa và trả lời trong app.

> đối với thẻ nhớ: thay vì bấm hiện đáp án, click vào thẻ để lật đáp án

## Vấn đề đã kiểm chứng trên v93

Thẻ nhớ ở ba bề mặt đều bắt người học rời mắt và tay khỏi thẻ để bấm một nút riêng
mới thấy đáp án:

1. **Sổ lỗi sai** (`#/mistakes/drill`, `js/notebook-page.js`): thẻ `drill === 'card'`
   hiện nút “Hiện đáp án” (`data-nb-reveal`) dưới thẻ.
2. **Phiên học** (`js/session-page.js`): bước `cards` hiện nút “Hiện đáp án”
   (`data-session-reveal`) dưới thẻ.
3. **Bài học** (`js/lesson.js`): mục “Thẻ ghi nhớ” hiện nút “Xem đáp án”
   (`data-action="recall-reveal"`) dưới câu hỏi, và câu hỏi chưa nằm trong một thẻ
   nhìn thấy được.

Đây là cùng một mẫu tương tác; đổi một nơi mà giữ nguyên hai nơi còn lại sẽ bắt
người học học lại cách dùng ở từng màn hình.

## Mục tiêu

- Bấm/chạm thẳng vào thẻ nhớ để lật xem đáp án; bấm lại (trước khi tự chấm) để
  lật úp lại. Không còn nút “Hiện đáp án”/“Xem đáp án” riêng cho thẻ nhớ.
- Áp dụng nhất quán cho cả ba bề mặt trên. Ưu tiên người đã đăng nhập/đang học
  trên PC và điện thoại.
- Không đổi cách chấm, FSRS, sổ lỗi, tiến độ, dữ liệu cũ, offline/sync, ngân sách
  dung lượng hay accessibility. Lật thẻ không ghi bất kỳ record nào.

## Ngoài phạm vi

- Không đổi các nút hiện đáp án không phải thẻ nhớ: “Hiện đáp án của sách” của câu
  hỏi trong bài (`quiz-reveal`), “Xem đáp án” khi luyện đề (`exam-check`), “Xem đoạn”
  nghe chép, “Hiện ngữ cảnh” của câu đã lưu.
- Không thêm animation lật 3D, cử chỉ vuốt, hay phím tắt toàn cục mới.
- Không migration, không đổi Edge Function, không đổi dữ liệu đã lưu.

## Hành vi

### Thẻ lật được

- Toàn bộ thẻ là vùng bấm: `role="button"`, `tabindex="0"`, `aria-pressed` phản ánh
  đáp án đang hiện (`true`) hay đang úp (`false`). Không đặt `aria-label` ghi đè:
  tên accessible của thẻ là câu hỏi + dòng gợi ý (cộng đáp án khi đã lật), để
  trình đọc màn hình đọc được nội dung thẻ khi focus.
- Trong thẻ có dòng gợi ý nhìn thấy được: “Bấm vào thẻ để lật đáp án” khi đang úp,
  “Bấm vào thẻ để lật úp lại” khi đáp án đang hiện. Con trỏ `pointer`, trạng thái
  hover/focus nhìn thấy rõ (`:focus-visible` outline như các nút khác), vùng chạm
  là cả thẻ (≥ 44px ở mọi chiều).
- Bấm/chạm vào bất cứ đâu trên thẻ (kể cả chữ câu hỏi/đáp án) lật thẻ. Click vào
  nút, link hay ô nhập bên trong thẻ (nếu có) không lật thẻ — các nút tự chấm
  (Chưa nhớ/Đã nhớ/Dễ) nằm ngoài thẻ và giữ nguyên vị trí, nhãn, thứ tự.
- Bàn phím: thẻ nhận focus theo thứ tự Tab tự nhiên; Enter hoặc Space lật thẻ
  (Space không cuộn trang). Phím số 1–9 chấm thẻ như cũ sau khi lật.
- Sau khi lật hiện đáp án, focus chuyển tới nút tự chấm đầu tiên như hành vi cũ
  (bài học) hoặc theo cơ chế repaint hiện có của từng bề mặt; sau khi lật úp lại,
  focus ở lại trên thẻ. Sau khi chấm xong một thẻ, thẻ tiếp theo nhận focus như cũ
  thay cho nút “Hiện đáp án” đã bỏ.
- Đã chấm rồi (Sổ lỗi sai hiện verdict) thì thẻ không lật được nữa: bỏ
  `role`/`tabindex`/gợi ý, đáp án giữ nguyên trên màn hình.

### Trạng thái và dữ liệu

- Trạng thái lật vẫn là biến tạm của từng bề mặt (`drill.revealed`, `revealed`,
  `recallRevealed`) như v93; lật úp lại chỉ đổi biến này, không ghi review, không
  đổi FSRS/streak/sổ lỗi, không đồng bộ gì thêm.
- Tự chấm chỉ khả thi khi đáp án đang hiện (nút chấm chỉ hiện lúc đó) như v93;
  kết quả chấm, lịch ôn và record giữ nguyên từng trường.

### PC và điện thoại

- 360/390/768/1440px, sáng/tối: thẻ không tràn ngang, gợi ý không che đáp án,
  nút chấm vẫn đủ 44px và bấm được khi bàn phím ảo đóng/mở (luồng không có ô nhập).
- `prefers-reduced-motion`: không có animation mới nên không cần xử lý thêm.

## Kiểm thử (test trước code)

- Unit (`tests/feedback-v94.test.mjs`): ba bề mặt không còn nút hiện đáp án riêng
  cho thẻ nhớ; thẻ có `role="button"`/`tabindex`/`aria-pressed`/gợi ý; handler lật
  bỏ qua click vào nút/link bên trong; Enter/Space lật thẻ; lật thẻ không gọi
  `recordReview`.
- E2E: Sổ lỗi sai (bấm thẻ → đáp án + nút chấm; bấm lại → úp; Enter/Space; chấm
  bằng phím số như cũ), phiên học (bấm thẻ → chấm Đã nhớ), bài học (bấm thẻ →
  đáp án; lật úp; Đã nhớ/Dễ lên lịch như cũ) ở viewport điện thoại và PC.
- Cập nhật các e2e cũ đang bấm nút hiện đáp án của thẻ nhớ sang bấm vào thẻ;
  không xóa test, không nới ngân sách chất lượng.
- `npm run check`, coverage, e2e liên quan và CI xanh trước khi merge.

## Release và rollback

- Bump v94 bằng `node scripts/bump-version.mjs`, thêm release note và mục backlog.
- PR merge khi CI xanh, xóa branch đã merge, kiểm chứng production phục vụ
  `n2-journal-v94`, rồi mới đánh feedback #3 `fixed`, trả lời trong app và đóng
  GitHub issue #5 kèm bằng chứng.
- Rollback: revert commit v94 rồi bump version. Không migration, không mất dữ liệu học.
