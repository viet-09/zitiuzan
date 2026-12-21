# v64 — Thi thử ít ma sát, không đổi luật thi

Trạng thái: đã code; chờ CI/e2e và kiểm tra trực quan.

## Mục tiêu

Người học đánh dấu câu phân vân, nhìn navigator là biết câu chưa làm/đã đánh dấu, kiểm tra trước khi nộp và xem lại đúng nhóm câu cần sửa. Thi thật giống đề thật hơn ở furigana.

## Phạm vi

1. **Đánh dấu câu**
   - Mỗi câu có nút “Đánh dấu để xem lại” / “Bỏ đánh dấu”, `aria-pressed`, vùng chạm tối thiểu 44px.
   - Flag lưu trong snapshot bài thi theo tài khoản, khôi phục sau reload; snapshot cũ không có flag vẫn đọc được.
   - Flag không phải đáp án, không gửi lên máy chủ chấm điểm, không ảnh hưởng sitting sạch.
2. **Navigator**
   - Ô câu phân biệt đã làm/chưa làm/đã đánh dấu bằng class, ký hiệu và `title`/nhãn truy cập; không chỉ dựa màu.
   - Tóm tắt số chưa làm và đã đánh dấu; nút nhảy tới câu chưa làm/đánh dấu đầu tiên còn nhìn thấy.
3. **Kiểm tra trước khi nộp/chuyển phần**
   - Lần bấm đầu khi còn câu chưa làm hoặc đã đánh dấu chỉ cảnh báo số lượng; lần bấm thứ hai mới đi tiếp như cơ chế hiện có.
   - Hết giờ tự nộp giữ nguyên, không bị flag chặn.
4. **Furigana**
   - Thi thật ẩn furigana trong đề bất kể cài đặt học tập; Luyện tôn trọng cài đặt hiện có. Không đổi cài đặt toàn cục của người học.
5. **Xem lại kết quả**
   - Bộ lọc: Tất cả câu sai · Đã đánh dấu · Sai và đã đánh dấu.
   - Câu đã đánh dấu hiện ký hiệu; nếu đúng nhưng đã đánh dấu vẫn xem được trong bộ lọc đánh dấu khi dữ liệu kết quả có câu đó.
   - Giữ giải thích v61 và CTA gia sư.

## Ngoài phạm vi

- Không đổi chấm điểm, thời gian, sitting, nghe một lần, bí mật đáp án, readiness.
- Không đồng bộ flag lên máy chủ; flag chỉ thuộc bài thi trên máy.
- Không thêm AI tự động.

## UX/a11y/hiệu năng

- PC và điện thoại dùng cùng navigator; ô câu không tràn ngang, nhãn rõ cho trình đọc màn hình.
- Nút flag không che đáp án/audio; bàn phím tới được.
- Không request mới; snapshot chỉ thêm tối đa 400 khóa ngắn.

## Dữ liệu/tương thích/rollback

- Trường `flags` optional, được làm sạch/giới hạn; snapshot cũ và bản cũ bỏ qua trường lạ.
- Rollback revert v64; flag local bị bỏ qua, đáp án/sitting không đổi.

## Test plan và acceptance criteria

- Test đỏ trước: snapshot flag, toggle/navigator/pre-submit, furigana Thi thật, lọc kết quả.
- Unit/coverage/e2e toàn bộ, đặc biệt exam session/sittings/tracker/results.
- Kiểm tra trực quan 360/390/768/1440px, sáng/tối, bàn phím/cảm ứng.
- Chấp nhận khi flag khôi phục đúng tài khoản, cảnh báo trước nộp đúng số, tự nộp hết giờ không đổi, lọc kết quả không lộ đáp án câu trống.
