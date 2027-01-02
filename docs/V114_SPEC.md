# v114 — chuỗi ngày học theo múi giờ người học

Trạng thái: **làm trên nhánh `codex/v114-streak-time-zone`, base v113**. Chưa push, chưa chạy
migration trên production: chờ chủ dự án đồng ý. SQL chưa chạy trên Postgres thật ở máy này;
test CSDL (`tests/streak-zone.db.test.mjs`) chạy trong CI khi nhánh được push.

Nguồn: mục B1 của bản rà soát v111. Người dùng: học viên đã đăng nhập, ngoài Nhật Bản.

## Vấn đề

Máy chủ đếm chuỗi theo ngày Asia/Tokyo. Ở Việt Nam ngày đó bắt đầu lúc 22:00, nên học lúc 21:00
tối nay rồi 22:30 tối mai là hai ngày Tokyo cách nhau một ngày: chuỗi mất (hoặc tốn một ngày
nghỉ) dù tối nào cũng học. v106 chỉ thêm câu giải thích.

## Hành vi

1. Mỗi tài khoản có một múi giờ cho chuỗi: `user_profiles.streak_time_zone`, mặc định
   `Asia/Tokyo`. App gửi múi giờ của máy mỗi lần hỏi chuỗi (`get_streak_status_in_zone`).
2. Máy chủ chỉ nhận tên mà Postgres biết và khác giờ với múi giờ đang dùng (`Asia/Saigon` và
   `Asia/Ho_Chi_Minh` là một), đổi tối đa một lần trong 7 ngày; lần đầu nhận ngay. Trình duyệt
   không ghi được cột này. Nhờ vậy hai máy khác múi giờ không kéo mốc ngày qua lại mỗi lần mở
   app. Đổi lại, sau một chuyến đi ngắn mốc ngày có thể theo nơi đến thêm tối đa 7 ngày.
3. Đổi múi giờ không làm mất chuỗi:
   - Sang phía tây (ngày lùi lại một): câu trả lời và thời gian học từ nửa đêm chuyển sang ngày
     hiện tại mới, ngày ấy không được cộng lần hai.
   - Sang phía đông (ngày nhảy thêm một): ngày bị cắt ngắn coi như đã giữ, không tốn ngày nghỉ.
     Số ngày đang gom cho ngày nghỉ kế tiếp có thể đếm lại từ đầu. Bài vừa học xong có thể tính
     cho cả hai ngày: thêm tối đa một ngày mỗi lần đổi, không bao giờ nhiều hơn số ngày trên lịch.
4. Theo múi giờ mới: câu trả lời trong ngày, thời gian học, bài hoàn thành, ngày nghỉ, mục tiêu
   ngày, chuỗi còn hiệu lực trên bảng xếp hạng.
5. Vẫn theo ngày Tokyo: hạn mức AI, lượt xem đáp án, trần hoàn thành bài trong ngày, số phút
   "hôm nay" trên bảng xếp hạng.
6. Dòng "ngày mới bắt đầu lúc …" trên thẻ chuỗi và hồ sơ chỉ hiện khi múi giờ của tài khoản lệch
   với giờ máy, và khi đã biết múi giờ đó.

## Ngoài phạm vi

Không tính lại chuỗi đã mất trước v114. Không có ô chọn múi giờ trong Cài đặt.

## Tương thích và thứ tự phát hành

- Migration trước hay app trước đều được. App v114 trên CSDL cũ: hàm mới không có thì hỏi hàm
  cũ ngay trong lượt đó, chuỗi như v113. App cũ trên CSDL mới: `get_streak_status()` giữ nguyên
  tên, tham số, các cột. Khi một máy v114 đã gửi múi giờ thì hàm này cũng tính theo múi giờ đó, nên
  tab v113 còn mở có thể ghi dư một ngày lúc tối muộn (kèm "ước tính, chưa đồng bộ") tới nửa đêm;
  chuỗi lưu trên máy chủ vẫn đúng.
- Rollback `supabase/rollback/20270102_streak_time_zone.sql`: đưa mọi tài khoản về ngày Tokyo bằng
  đúng bước đổi múi giờ ở mục 3 rồi mới bỏ cột, nên giữ chuỗi, ngày nghỉ, câu trả lời dù chạy lúc nào.
- Nếu sau này Postgres bỏ một tên múi giờ đã lưu thì tài khoản đó tính theo ngày Tokyo như trước v114,
  không ai khác bị ảnh hưởng; `verify-schema` báo `unknown_zones` để sửa.

## Nghiệm thu

- CSDL: hai buổi tối 21:00 và 22:30 ở Việt Nam được 2 ngày (múi giờ Tokyo: 1); đổi múi giờ hai
  chiều giữ chuỗi; tên lạ, tên khác của cùng một giờ và lần đổi thứ hai bị bỏ qua; một tên đã lưu mà
  Postgres không biết không làm hỏng câu trả lời hay bảng xếp hạng; trình duyệt và `anon` không ghi,
  không gọi được hàm nội bộ; rollback giữ chuỗi và ngày nghỉ, rồi chạy lại được.
- App: 22:30 ở Việt Nam vẫn là "hôm nay"; Chrome gọi múi giờ Việt Nam là `Asia/Saigon`, cùng giờ
  với `Asia/Ho_Chi_Minh` nên không hiện dòng mốc ngày; CSDL cũ hiện 22:00 như trước.
- Production (chỉ đọc, 2027-01-02): Postgres 17.12 biết cả 14 tên đã thử, gồm `Asia/Saigon`.
