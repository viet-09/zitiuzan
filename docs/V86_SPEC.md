# v86 — Đồng bộ trọn vẹn, và các điểm nhỏ còn lại từ lần audit

## Vấn đề

Lần audit v77 để lại tám điểm nhỏ. Xem lại từng điểm trên mã hiện tại:

| # | Điểm | Người học thấy gì | Quyết định |
|---|---|---|---|
| 1 | Sổ lỗi sai giữ 3.000 câu trên máy nhưng chỉ 400 câu mới nhất đi theo tài khoản | Máy thứ hai thiếu lỗi cũ, không báo gì | Sửa |
| 2 | Hạn mức ôn mỗi ngày tính riêng từng máy | Ôn 50 thẻ trên điện thoại, mở máy tính lại được giao đủ hạn mức | Sửa |
| 3 | Nộp bài luyện, mất phản hồi, nộp lại | Lịch sử có hai lần làm cho một bài | Sửa |
| 4 | AI giải thích xong nhưng lần gọi soạn bài củng cố bị lỗi hay bị cắt | Không bao giờ có bài củng cố, không có nút xin lại | Sửa |
| 5 | `study_sessions` thiếu chỉ mục theo người và thời gian | Chưa thấy gì (418 dòng); chậm dần khi đông | Sửa |
| 6 | CI chạy bộ test đơn vị hai lần; test trình duyệt mất 12–18 phút | Không | Sửa, và chia test trình duyệt làm ba máy |
| 7 | Repo tự xuất bản một bản web ở `viet-09.github.io/zitiuzan`; AI và chấm thi không chạy ở đó | Ai vào nhầm thì gặp lỗi | Bản đó tự chuyển sang trang chính; ghi vào tài liệu |
| 8 | Hai người cùng mở "Ôn AI" của một bài chưa có bộ câu hỏi trong cùng một phút | Không; tốn thêm một lượt AI | Giữ nguyên: chặn thì người thứ hai phải chờ |
| 9 | Mở thẳng một bài đã học khi dữ liệu tài khoản chưa về (tìm ra khi chạy test của v85; lỗi có từ trước) | Nút vẫn ghi "Đánh dấu đã học"; bấm vào thì bài bị bỏ đánh dấu | Sửa |

## Cách làm

1. **Sổ lỗi sai:** chuyển khỏi tài liệu 64 KB sang bảng một dòng một mục của v85 (`rows: true`), nên cả 3.000 câu đi theo tài khoản. Lần đầu chạy v86, mỗi máy gửi trọn sổ của nó một lần; máy chủ giữ bản mới hơn của từng câu. Migration chuyển phần đang nằm trong tài liệu sang bảng rồi bỏ nó khỏi tài liệu; `merge_study_state()` bỏ qua khoá này, nên máy còn chạy v85 không ghi lại vào đó (sổ trên máy ấy vẫn nguyên và lên tài khoản khi nó cập nhật).
2. **Hạn mức ôn:** khi câu trả lời từ máy khác thay bản cũ trên máy này, giữ lại hạn cũ (`prevDueAt`). `planReviewLoad` đã đếm bằng trường đó.
3. **Nộp hai lần:** bài luyện cũng có mã của mình, tạo khi bắt đầu và giữ qua tải lại trang. `exam-review` trả về bản đã lưu khi mã đó đã nộp.
4. **Bài củng cố:** đã giải thích xong mà chưa có bài củng cố thì hiện nút xin riêng; `exam-review-explain` chỉ gọi lần AI thứ hai. Lần này lỗi thì báo lỗi.
5. **Chỉ mục** `(user_id, started_at)`.
6. **CI:** `test:coverage` là lần chạy test đơn vị duy nhất, rồi `check:static`; test trình duyệt thành ba job song song.
7. **Trang GitHub:** `js/boot.js` chuyển đúng tên miền đó sang `zitiuzan.vercel.app`, giữ phần `#/…`.
8. **Nút "Đánh dấu đã học":** trang bài học vẽ lại dấu đã học và dấu sao khi dữ liệu tài khoản về. Bấm nút thì làm đúng điều nút đang ghi: bài đã được đánh dấu ở nơi khác thì giữ nguyên, không lật ngược.

## Tương thích

- Web v86 với cơ sở dữ liệu v85: chạy bình thường (hàm `merge_study_items` nhận mọi loại).
- Web v85 với cơ sở dữ liệu v86: Sổ lỗi sai ở lại từng máy cho tới khi cập nhật; không mất gì.
- `exam-review` cũ với web mới: bỏ qua mã của bài luyện, như trước. Web cũ với hàm mới: không gửi mã, như trước.

## Ngoài phạm vi

- Đồng bộ các dòng "Câu này nghe khó" (`marks`): chỉ có trên máy đã đánh dấu.
- Tắt GitHub Pages: đó là cài đặt của repo, chủ repo quyết.

## Tiêu chí nhận

- 1.500 lỗi sai trên điện thoại sang máy tính đủ 1.500.
- Ôn 20 thẻ trên máy này thì máy kia còn lại hạn mức trừ 20.
- Nộp cùng một bài luyện hai lần: một lần làm trong lịch sử.
- Mở thẳng một bài đã học: nút đổi thành "✓ Đã học" khi dữ liệu về; bấm "Đánh dấu đã học" không bao giờ bỏ dấu.
- Xin lại bài củng cố chỉ tốn một lượt gọi AI và không đổi lời giải đã có.
