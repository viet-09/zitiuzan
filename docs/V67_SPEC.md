# v67 — Kiểm chứng thực địa (phần làm được) và đo lường học tập tối thiểu

Trạng thái: đang triển khai trên branch `codex/v67-v76-upgrades`. **Chưa có thiết bị thật/tài khoản thật trong môi trường này**; mọi kịch bản thiết bị thật ở `docs/DEVICE_VERIFICATION.md` đều ghi **Chưa test thiết bị thật**. Không bịa số LCP/INP/CLS, retention hay độ phủ production.

## Mục tiêu / người dùng

Người học đã đăng nhập, đang học trên PC + điện thoại: (1) có ma trận kiểm chứng thiết bị thật viết sẵn để chạy khi có máy; (2) thấy chẩn đoán học tập minh bạch từ dữ liệu của chính mình để các bản sau (v68–v72) quyết định bằng số đo; (3) vá ba rủi ro tương thích phát hiện qua audit code, có test hồi quy.

## Phạm vi

1. **Ma trận thiết bị thật** (`docs/DEVICE_VERIFICATION.md`): iPhone Safari + PWA standalone, Android Chrome + PWA, PC; kịch bản cài PWA, OAuth standalone, cập nhật SW, offline→đồng bộ, audio tải/phát/xóa (CORS/quota/eviction), TTS tiếng Nhật, micro, bàn phím ảo, chuyển tài khoản, resume sau khi OS giết app. Mỗi ô: bước, kỳ vọng, bằng chứng cần ghi, trạng thái thật (hiện tất cả *Chưa test*).
2. **Đo lường local/tổng hợp tối thiểu** (`js/learning-diagnostics.js`, khóa account-scoped `n2_learning_diagnostics_v1`):
   - Dữ liệu hiện có không đủ: review record chỉ giữ lần trả lời gần nhất (attempts/correct/lapses/interval/due), activity log chỉ đếm câu/ngày theo kỹ năng. Không suy được true retention theo khoảng ôn, lỗi lặp lại hay hoàn thành phiên từ lịch sử cũ → chỉ tích lũy từ v67, nói rõ trên UI.
   - Sự kiện ghi tại điểm trả lời (`REVIEW_RECORDED_EVENT` kèm bản ghi trước đó `previous` để tính khoảng đã hẹn; consumer cũ bỏ qua trường mới): chỉ tổng hợp, **không lưu key/câu hỏi/đáp án/user/device**, không gửi server, không analytics bên thứ ba.
   - *True retention*: chỉ lượt ôn chín — bản ghi trước là retention evidence, `intervalDays ≥ 1`, trả lời vào/sau ngày đến hạn (theo ngày lịch máy), không phải lần đầu/same-day re-drill. Gom theo khoảng đã hẹn (1, 2–3, 4–7, 8–14, 15–30, 31+ ngày) và theo kỹ năng; luôn hiện mẫu số `n`, không kết luận khi `n` nhỏ.
   - *Lỗi lặp lại*: trong các câu sai mà mục đã từng được trả lời trước đó, tỉ lệ mục đã từng sai trước (`lapses > 0` trước lượt này).
   - *Hoàn thành phiên*: phiên học chính bắt đầu/kết thúc (`study-session` start/finish); clinic/cram dùng cùng bộ đếm từ v68/v69. Phiên đang dở tính là đã bắt đầu, chưa hoàn thành.
   - Ảnh chụp sổ lỗi (đang sửa/đã thuộc/câu khó) suy từ notebook hiện có lúc hiển thị, không lưu thêm.
3. **Hiển thị + export**: mục “Chẩn đoán học tập” ở Thống kê (`#/stats`): số đo + định nghĩa + giới hạn (“chỉ trên máy này, từ v67”), nút tải JSON ẩn danh (chỉ tổng hợp + định nghĩa + ngày tạo; không key/câu/user/device). Xóa khi đăng xuất/chuyển tài khoản như dữ liệu account-scoped; preview chỉ ở bộ nhớ tab.
4. **Vá tương thích (audit code, có test)**:
   - TTS: giọng tiếng Nhật nạp muộn hơn 3 giây (một số engine không bắn `voiceschanged`) trước đây kẹt ở “không có giọng” tới khi bấm kiểm tra lại trong Cài đặt → kiểm tra lại một lần muộn (10 giây).
   - Offline optional shell: `scheduleOptionalShell` (tải nền thi thử/gia sư/luyện nói khi mạng tốt, tôn trọng save-data) tồn tại nhưng không ai gọi → nối vào `installAppHealth`.
   - Bàn phím ảo: `--app-viewport-height` dùng `innerHeight` và chỉ nghe `resize` cửa sổ; iOS Safari đổi `visualViewport` khi bàn phím mở → đo theo visual viewport, nghe thêm sự kiện của nó, sàn chiều cao thấp hơn khi bàn phím chiếm màn hình để chat không tràn.

## Ngoài phạm vi

- Truy vấn production (độ phủ explanation, phân bố câu sai thật) và số đo thực địa: cần quyền/thiết bị thật, ghi là chưa làm trong ma trận/backlog.
- Đổi luồng OAuth, FSRS/readiness/streak, migration/Edge Function, thu thập lên server.
- Tính năng học mới (clinic v68, cram v69).

## Luồng PC/điện thoại, a11y, hiệu năng

- Thống kê: bảng/list text (không chỉ màu), nút tải ≥44px, không tràn ngang 360/390/768/1440, sáng/tối theo token hiện có, focus giữ nguyên (nút tải không vẽ lại trang).
- Ghi tổng hợp O(1) mỗi câu trả lời, một khóa localStorage nhỏ (vài trăm byte); module nằm trong core shell để mở offline; không request mới. Ngân sách JS/CSS/shell hiện hành không nới: bù byte bằng hợp nhất `escapeHtml` trùng lặp vào `js/html.js`, xóa CSS/hàm chết đã xác minh không còn dùng, và xuất `data/lessons.json` dạng compact từ generator (54.621 → 27.744 byte; nội dung không đổi).

## Dữ liệu / tương thích / rollback

- Khóa mới optional; app cũ bỏ qua. `previous` trong event là trường cộng thêm. Rollback revert commit v67: mất số đo local đã tích lũy (chấp nhận được, ghi rõ), dữ liệu học/FSRS/notebook không đổi.

## Test plan / nghiệm thu

- Test đỏ trước: module chẩn đoán chưa tồn tại; TTS nạp muộn; viewport bàn phím; khóa account-scoped; UI/export.
- Unit: định nghĩa true retention (loại early/same-day/lần đầu/non-evidence), bucket, lỗi lặp, phiên, normalize dữ liệu hỏng, export không chứa định danh, TTS muộn, viewport.
- E2E fake backend: Thống kê hiện chẩn đoán + tải JSON ở 360/390/768/1440, không tràn ngang; trả lời một câu đến hạn trong phiên/notebook làm tăng mẫu số.
- `npm run check` sau bản; coverage/e2e liên quan; screenshot nếu môi trường hỗ trợ.
- Nghiệm thu khi: ma trận đầy đủ và trung thực “chưa test”, số đo đúng định nghĩa + mẫu số, export ẩn danh, ba vá có test, không downgrade.
