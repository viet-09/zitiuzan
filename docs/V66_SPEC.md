# v66 — Chất lượng nội dung và tìm kiếm

Trạng thái: đã code; chờ CI/e2e và kiểm tra trực quan.

## Mục tiêu

Tìm kiếm tiếng Việt–Nhật ít trả kết quả “gần đúng” gây hiểu lầm, kết quả tra cứu cho biết liên hệ với việc học của chính người học, và chất lượng gloss/furigana/markup được đo bằng báo cáo lặp lại được.

## Phạm vi

1. **Xếp hạng tìm trong giáo trình**
   - Mỗi từ truy vấn chấm theo biên từ: khớp nguyên từ > đầu từ > chứa trong từ.
   - Từ ngắn (≤2 ký tự Latin) không khớp chỉ vì nằm giữa một từ khác.
   - Tiêu đề vẫn nặng hơn nội dung; mọi từ có nghĩa vẫn phải khớp.
   - Copy đổi từ “kết quả gần nhất” thành “kết quả phù hợp nhất”.
2. **Ngữ cảnh học trong tra cứu nhanh**
   - Kết quả hiện nhãn khi bài chứa mục đến hạn hoặc mục từng sai của người học.
   - Không đổi thứ hạng chỉ vì nhãn; không lộ dữ liệu tài khoản khác.
3. **Báo cáo chất lượng nội dung**
   - `scripts/audit-book-content.mjs` đếm thêm: furigana markup hỏng, gloss tiếng Anh còn ký tự CJK, gloss Việt trống/chưa dịch trong các file gloss, tùy chọn trùng.
   - Báo cáo JSON giữ tương thích trường cũ, thêm trường mới.
   - Chỉ sửa dữ liệu khi lỗi rõ và không đổi đáp án/card identity; nếu báo cáo không có lỗi an toàn để sửa, ghi số liệu thay vì sửa mò.

## Ngoài phạm vi

- Không viết lại toàn bộ gloss, không đổi đáp án, thứ tự bài, khóa thẻ FSRS.
- Không thêm tìm kiếm ngữ nghĩa/AI.
- Không tải thêm corpus khi mở tra cứu ngoài cơ chế hiện có.

## UX/a11y/hiệu năng

- Nhãn ngữ cảnh là text, không chỉ màu; kết quả bàn phím giữ nguyên.
- Chấm điểm tuyến tính trên chỉ mục đã có, không request mới.
- Kiểm tra 360/390/768/1440px, sáng/tối.

## Dữ liệu/tương thích/rollback

- Không migration. Audit chỉ đọc dữ liệu.
- Rollback revert v66; dữ liệu học không đổi.

## Test plan và acceptance criteria

- Test đỏ trước: token boundary/từ ngắn, copy, nhãn ngữ cảnh, audit fields.
- Unit/coverage/e2e toàn bộ, đặc biệt lesson-search/search-index/content sweep.
- Chạy audit và ghi số liệu vào backlog.
- Chấp nhận khi truy vấn Nhật/romaji/Hán Việt/nghĩa Việt hiện hữu vẫn tìm đúng, kết quả substring yếu bị hạ/loại, báo cáo lặp lại được.
