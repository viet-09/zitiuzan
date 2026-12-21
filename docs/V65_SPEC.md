# v65 — Nghe và phát âm bền hơn

Trạng thái: đã code; chờ CI/e2e và kiểm tra trực quan.

## Mục tiêu

Người học chủ động tải audio của bài nghe để dùng ngoại tuyến, biết rõ dung lượng/trạng thái và xóa được. Khi thiết bị thiếu giọng tiếng Nhật, app nói rõ và cho kiểm tra lại, không giả vờ giọng khác là đúng.

## Phạm vi

1. **Tải audio theo bài, do người học bấm**
   - Mỗi track bài nghe có nút tải ngoại tuyến; không tự tải khi mở bài, không tải hàng loạt.
   - Chỉ chấp nhận URL audio GitHub Release của dự án; lưu vào Cache Storage riêng `n2-audio-v1`, service worker giữ cache này qua cập nhật.
   - Hiện trạng thái: chưa tải / đang tải / đã tải kèm dung lượng / lỗi; có nút xóa bản tải.
   - Khi đã tải, trình phát dùng bản cache (blob URL) kể cả ngoại tuyến; xóa thì quay về URL mạng.
   - Lỗi quota/mạng/CORS phải báo trung thực và không làm hỏng phát trực tuyến.
2. **Nguồn audio rõ ràng**
   - Panel luyện nghe ghi “Audio CD của sách” cho track bài học; TTS vẫn ghi giọng máy thiết bị như hiện tại.
3. **TTS fallback trung thực**
   - Cài đặt Phát âm có nút “Kiểm tra lại giọng tiếng Nhật”.
   - Không dùng giọng không phải tiếng Nhật để đọc thay; hướng dẫn thêm giọng giữ nguyên.
   - Không thêm dịch vụ TTS trả phí/API key; không cache giọng máy vì Web Speech không cho xuất audio đáng tin cậy.

## Ngoài phạm vi

- Không tải audio thi thử ngoại tuyến trong bản này để không chạm luật nghe một lần/sitting.
- Không tự tải qua mạng di động, không đồng bộ bản tải giữa máy/tài khoản.
- Không đổi dictation/transcript/shadowing/chấm điểm.

## UX/a11y/hiệu năng

- Nút tải/xóa/kiểm tra giọng tối thiểu 44px, trạng thái `role=status`, không chỉ màu.
- Dung lượng định dạng MB/KB tiếng Việt; cảnh báo nên dùng Wi-Fi nếu file lớn chưa biết trước.
- Blob URL được thu hồi khi xóa/thay nguồn; không giữ nhiều bản sao trong RAM.

## Dữ liệu/tương thích/rollback

- Cache audio tách khỏi dữ liệu học; đăng xuất không tự xóa audio công khai của bài, người học xóa thủ công.
- Trình duyệt không có Cache Storage: nút báo không hỗ trợ, phát trực tuyến vẫn nguyên.
- Rollback revert v65; cache `n2-audio-v1` có thể còn nhưng không được dùng, xóa thủ công qua dữ liệu trang.

## Test plan và acceptance criteria

- Test đỏ trước: module cache tải/trạng thái/xóa/validate URL/format dung lượng; panel có nút/trạng thái/nguồn; SW giữ cache; settings kiểm tra lại giọng.
- Unit/coverage/e2e toàn bộ; kiểm tra trực quan 360/390/768/1440px, sáng/tối.
- Chấp nhận khi chỉ tải sau cú bấm, phát cache sau reload/ngoại tuyến trong e2e fixture, xóa quay về mạng, lỗi không chặn học.
- Chưa kiểm chứng: CORS/quota/eviction trên iOS/Android thật và dung lượng từng file production.
