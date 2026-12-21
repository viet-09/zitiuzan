# v62 — Nhẹ và ổn định hơn trên điện thoại

Trạng thái: đã code; chờ CI/e2e và kiểm tra trực quan.

## Mục tiêu

Người học đã đăng nhập mở app nhanh và ít tốn dữ liệu hơn trên điện thoại, nhưng vẫn học cốt lõi được ngoại tuyến sau một lần vào mạng. Tìm trong giáo trình không tải toàn bộ nội dung sách chỉ vì người học chạm vào ô tìm kiếm.

## Phạm vi

1. **Precache hai tầng**
   - Tầng cốt lõi cài ngay: HTML/CSS/boot, dashboard, phiên học, ôn tập, bài học, sổ lỗi, hồ sơ/thống kê, dữ liệu danh mục bài, Supabase client và thú cưng mặc định.
   - Tầng mở rộng (thi thử, gia sư, luyện nói, live, bảng xếp hạng, drill chuyên sâu, atlas thỏ) không chặn cài đặt và không tự tải trên mạng tiết kiệm dữ liệu/mạng rất chậm. Khi mạng phù hợp và app rảnh, trang yêu cầu service worker tải nền; nếu người học mở trực tiếp, module vẫn tải theo nhu cầu và được runtime-cache như hiện tại.
   - `APP_SHELL` vẫn là hợp của hai tầng để kiểm tra toàn bộ module graph không bị bỏ sót.
2. **Tìm kiếm theo ý định**
   - Focus ô tìm kiếm chỉ ghi trạng thái, không gọi `ensureAllBookContent()`.
   - Kết quả theo tiêu đề hiện ngay. Chỉ khi truy vấn có ít nhất 2 ký tự có nghĩa mới tải toàn bộ nội dung trong nền, rồi chạy lại truy vấn hiện tại.
   - Không xóa chữ đang gõ, không đổi thứ hạng/kết quả cuối cùng.
3. **Ngân sách nén**
   - Thêm ngân sách gzip cho JS màn hình đầu, CSS và tầng precache cốt lõi; không nới ngân sách chưa nén hiện có.
4. **Trạng thái ngoại tuyến trung thực**
   - Cài đặt/ứng dụng cho biết phần cốt lõi đã sẵn sàng và phần mở rộng sẽ tải khi mạng tốt hoặc khi mở lần đầu. Không hứa toàn bộ app ngoại tuyến trước khi tầng mở rộng thật sự có trong cache.

## Ngoài phạm vi

- Không đổi FSRS, điểm thi, đồng bộ, dữ liệu học, route hay nội dung bài.
- Không thêm thư viện/build step.
- Không kiểm chứng OAuth iOS standalone trên thiết bị thật trong môi trường này; ghi rõ là chưa kiểm chứng, không thay đổi luồng đăng nhập chỉ dựa trên mô phỏng.
- Không tự tải audio/nội dung sách lớn qua mạng di động.

## UX PC/điện thoại, a11y, hiệu năng

- PC giữ nguyên giao diện; điện thoại giảm byte cài đặt ban đầu.
- Ô tìm kiếm giữ focus, bàn phím ảo và kết quả không nhảy mất chữ.
- Trạng thái ngoại tuyến là text thường, đọc được bằng trình đọc màn hình, không chỉ màu/icon.
- Tầng cốt lõi phải nhỏ hơn toàn bộ shell hiện tại một cách đo được; ngân sách gzip khóa mức mới.

## Dữ liệu, tương thích, rollback

- Không migration, không đổi khóa dữ liệu/cache học tập. Cache version bump v62; cache ảnh/dữ liệu cũ được giữ như hiện tại.
- Module mở rộng đã runtime-cache ở bản cũ vẫn dùng được; nếu chưa có và đang ngoại tuyến, lỗi route hiện hữu được giữ, phần cốt lõi vẫn mở.
- Rollback: revert commit v62; cache v61/v63 sẽ cài lại theo cơ chế cập nhật hiện hữu.

## Test plan và acceptance criteria

- Test đỏ trước: focus không tải corpus; truy vấn đủ dài mới tải; install chỉ precache core; message tải optional; ngân sách gzip/core; copy trạng thái ngoại tuyến.
- Toàn bộ unit/coverage/e2e hiện hữu; đặc biệt service worker, quality budgets, curriculum search, offline.
- Kiểm tra trực quan 360/390/768/1440px, sáng/tối, focus tìm kiếm và trạng thái cài đặt.
- Chấp nhận khi: core shell giảm đo được, focus không tải 2,3 MB corpus, kết quả tìm kiếm cuối không đổi, offline cốt lõi còn, không nới ngân sách.
