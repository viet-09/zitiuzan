# v75 — Import/export dữ liệu học của chính người học

> Từ v90 nhập là gộp từng mục, và hoàn tác chỉ gỡ những gì lần nhập đã ghi (`docs/V90_SPEC.md`). Mục 4 dưới đây tả cách cũ.

Trạng thái: triển khai trên `codex/v67-v76-upgrades` sau v74. Không migration/Edge Function, không dữ liệu production.

## Phạm vi và hợp đồng dữ liệu

1. Cài đặt → “Dữ liệu của bạn” (`js/data-transfer.js`, optional shell). Export JSON một cú bấm: `{ app: "zitiuzan", schema: 1, exportedAt, data }` gồm tiến độ, cài đặt, streak, FSRS (`n2_reviews_v1`), sổ lỗi, lượt thi (cache điểm — vốn không chứa prompt/đáp án), hoạt động, bookmark, nghe chép, chẩn đoán, clinic, cặp dễ nhầm, tự đánh giá shadowing, câu đã lưu, tùy chọn học. Kèm Markdown tóm tắt đọc được và CSV câu đã lưu (escape đúng). Tải file bằng Blob, dùng được PC + điện thoại.
2. **Không export:** corpus sách/đề thi, phiên thi đang làm, hàng đợi đồng bộ, session/token/secret, hội thoại gia sư, bản ghi âm, cache máy khác. Bản ghi FSRS thuộc đề thi (`exam:`) bị tước prompt/lựa chọn/đáp án/giải thích trước khi ra file — chỉ giữ lịch và số lần. Bản ghi học của chính người dùng giữ câu họ đã gặp/đã lưu vì khôi phục cần nó; đó là dữ liệu của họ, không phải xuất bản giáo trình.
3. Import chỉ định dạng này: kiểm tra `app`/`schema` (schema 1; file cũ không có `schema` nhưng có `data` đúng khóa được nhận như schema 0; schema mới hơn bị từ chối rõ ràng), giới hạn kích thước file và chỉ nhận khóa trong allowlist, bỏ qua khóa lạ, giá trị phải là JSON hợp lệ đúng kiểu cơ bản. **Xem trước** từng mục (số lượng trong file so với máy này) trước khi áp; không áp gì khi chỉ chọn file.
4. Áp dụng: sao lưu trạng thái hiện tại vào `n2_import_backup_v1` (account-scoped) trước, rồi khôi phục từng mục có trong file; riêng câu đã lưu **gộp theo identity xác định v74** (thẻ trùng giữ bản có nhiều lượt ôn hơn) để chuyển máy không mất thẻ hai bên. Hoàn tác khôi phục đúng bản sao lưu. Sau áp/hoàn tác, mời tải lại trang để mọi store đọc lại.
5. Trung thực về đồng bộ: import là khôi phục **trên máy này**; dữ liệu có đồng bộ server vẫn theo quy tắc merge hiện hành ở lần đồng bộ sau, app không hứa ghi đè máy chủ và không phát minh quy tắc merge thứ hai cho FSRS.

## Ngoài phạm vi

Nhập Anki/Quizlet, chia sẻ giữa tài khoản, export bản ghi âm/hội thoại, đồng bộ thẻ mined qua server.

## Lỗi, a11y, hiệu năng

File hỏng/không phải JSON/sai app/quá lớn → thông báo chữ rõ, dữ liệu hiện tại không đổi. Storage chặn khi ghi → báo lỗi, bản sao lưu còn đó. Nút ≥44px, input file có nhãn, trạng thái `role="status"`, không tràn 360/390/768/1440.

## Rollback

Revert v75: mất UI import/export và khóa backup; file đã export vẫn là JSON đọc được.

## Test plan / nghiệm thu

- Đỏ trước: module chưa tồn tại. Unit: vòng tròn export → kho sạch → import → khớp từng mục; tước nội dung đề thi; không khóa secret/session/queue; file hỏng/sai app/schema mới/quá lớn/khóa lạ; file cũ schema 0; preview đếm đúng; backup + hoàn tác; gộp mined không trùng; CSV/Markdown escape và nội dung.
- E2E fake backend 4 viewport: Cài đặt hiện mục dữ liệu, export JSON tải được và đúng schema, import file hỏng báo lỗi không đổi dữ liệu, import file thật có preview → áp → hoàn tác. `npm run check`, ngân sách không nới.
