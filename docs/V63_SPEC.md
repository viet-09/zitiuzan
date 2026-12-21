# v63 — Một bước học tiếp theo, nói rõ vì sao

Trạng thái: đã code; chờ CI/e2e và kiểm tra trực quan.

## Mục tiêu

Người học đã đăng nhập mở trang Hôm nay là biết ngay việc quan trọng nhất, vì sao việc đó được chọn và tải ôn sắp tới, mà không bị guilt/FOMO. Thú cưng nói cùng một lý do với learning engine. Bài dài cho biết đang ở phần nào và còn bao nhiêu câu.

## Phạm vi

1. **Hướng dẫn hôm nay thuần dữ liệu**
   - Hàm thuần tổng hợp: mục đến hạn, lỗi lặp lại, kỹ năng yếu nhất có bằng chứng, dự báo ngày mai và 7 ngày.
   - Ưu tiên: ôn đến hạn/lỗi lặp lại trước bài mới; nếu tải ngày mai cao, khuyên phiên ngắn/ôn trước khi thêm bài mới; nếu nhẹ, nói có thể học bài mới.
   - Không đổi thuật toán chọn phiên, FSRS, giới hạn ngày hay readiness; chỉ giải thích quyết định hiện có.
2. **Dashboard Today**
   - Luôn hiện “Vì sao bước này?” ngay cả khi đã có các bước phiên học.
   - Hiện một dòng dự báo: hôm nay, ngày mai, 7 ngày; không thêm biểu đồ nặng ở màn hình đầu.
   - Giữ một CTA chính, đường vào toàn bộ giáo trình và các lựa chọn thay thế hiện có.
3. **Pet coach**
   - Lý do nhiệm vụ dùng cùng số liệu: đến hạn, lỗi lặp lại/kỹ năng yếu hoặc dự báo.
   - Không che CTA/bottom nav thêm; không thêm thông báo gây tội lỗi.
4. **Bài dài**
   - Mục lục cục bộ hiện phần đang xem bằng `aria-current`, tiến độ câu kèm phần trăm/còn lại.
   - Thanh mục lục dính nhẹ dưới masthead trên PC/điện thoại nhưng không che nội dung/CTA; tôn trọng reduced motion và cuộn ngang khi hẹp.

## Ngoài phạm vi

- Không đổi thứ tự bài, session builder, FSRS, streak, thành tích hay dữ liệu đồng bộ.
- Không thêm AI, thông báo đẩy hay cơ chế phạt nghỉ.
- Không redesign dashboard/pet.

## UX, a11y, hiệu năng

- Text ngắn, tiếng Việt có dấu; số liệu có nhãn, không chỉ màu.
- `aria-current` cho mục đang xem; progress có nhãn đầy đủ.
- Tính dự báo từ dữ liệu đã có trong bộ nhớ; không request mới, không thư viện mới.
- Kiểm tra 360/390/768/1440px, sáng/tối, bàn phím/cảm ứng, màn hình thấp.

## Dữ liệu, tương thích, rollback

- Không migration/khóa dữ liệu mới. Hàm thuần chịu dữ liệu thiếu/hỏng bằng giá trị 0/trung tính.
- Rollback: revert commit v63.

## Test plan và acceptance criteria

- Test đỏ trước: guidance ưu tiên/dự báo/lỗi lặp lại; dashboard luôn có lý do+dự báo; pet dùng lý do cụ thể; lesson nav có aria-current/progress còn lại.
- Unit/coverage/e2e toàn bộ; kiểm tra trực quan các bề rộng.
- Chấp nhận khi một CTA chính vẫn rõ, lý do khớp dữ liệu, dự báo không hứa quá mức, giáo trình đầy đủ vẫn mở được.
