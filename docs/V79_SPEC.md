# v79 — Chuông báo bản mới và góp ý trong app

Yêu cầu của chủ dự án (2026-12-22): "trên app có 1 phần tử noti để thông báo về bản release mới, kèm thêm feedback để có thể gửi lỗi trực tiếp trên đó; chúng ta có thể get về, đánh giá và sửa/không sửa".

## Mục tiêu và người dùng

- Người học biết bản mới có gì, và gửi lỗi hay góp ý ngay trong app.
- Người làm app lấy góp ý về bằng một lệnh, đánh giá, đánh dấu đã sửa hay không sửa. Người gửi thấy kết quả đó.

Trước v79: app chỉ có thanh "Có bản cập nhật · Tải lại", không nói bản đó đổi gì; nút "Báo lỗi" chỉ chép chẩn đoán vào bộ nhớ tạm.

## Phạm vi

1. **Chuông** cạnh ảnh đại diện, có ở mọi trang (kể cả gia sư và luyện nói), vùng chạm 44 px. Chấm đỏ khi máy này chưa xem ghi chú của bản mới nhất.
2. **Hộp thoại "Thông báo"**, từ trên xuống: *Có gì mới* (bản mới nhất mở sẵn, các bản trước gập lại), *Báo lỗi / góp ý* (một ô nhập và nút Gửi), *Góp ý của bạn* (trạng thái và trả lời của từng góp ý).
3. **Toast "Có lỗi"**: người đã đăng nhập bấm "Báo lỗi" thì mở form, lỗi được gửi kèm. Khách xem thử, hoặc khi không tải được form, vẫn chép chẩn đoán như cũ.
4. **`npm run feedback`**: xem góp ý đang chờ; đánh dấu `fixed` hoặc `wontfix` kèm câu trả lời.
5. **Nút "Tải lại" của thanh "Có bản cập nhật"** luôn tải lại sau tối đa 4 giây. Trước đây trình duyệt giữ service worker cũ cho tới khi nó tải xong mọi thứ, nên mạng chậm thì nút xám đi mà không có gì xảy ra. Không bao giờ tải lại khi đang trong bài thi thử.

## Ngoài phạm vi

Thông báo đẩy; gửi góp ý khi chưa đăng nhập (dễ bị spam); đính kèm ảnh chụp; hàng đợi gửi khi mất mạng; chấm đỏ khi có trả lời (người học thấy trả lời khi mở chuông, và mỗi bản mới lại nhắc mở chuông); trang quản trị.

## Dữ liệu

- Ghi chú phát hành nằm trong `js/release-notes.js`: một mục cho mỗi bản người học nhận ra được, mới nhất ở đầu. Bản không có gì để nói thì không thêm mục, chuông không sáng.
- `n2_release_seen_v1` (localStorage, theo máy): số bản mới nhất đã xem. Mỗi máy tự cập nhật app nên không đồng bộ.
- `n2_feedback_draft_v1` (localStorage, theo tài khoản): chữ đang gõ dở, còn nguyên sau khi đóng hộp thoại hay tải lại trang; mất khi đăng xuất, như mọi dữ liệu của tài khoản trên máy.
- Bảng `app_feedback` (migration 11): nội dung 1–2000 ký tự, bối cảnh dạng JSON tối đa 4000 ký tự, trạng thái `new`/`fixed`/`wontfix`, trả lời tối đa 500 ký tự.
  - Trình duyệt chỉ ghi được hai cột `message`, `context` của chính mình (quyền theo cột + RLS) và chỉ đọc dòng của mình. Trạng thái, trả lời, người gửi và thời điểm do máy chủ đặt.
  - Tối đa 200 góp ý mỗi người (`limit_rows_per_user` sẵn có). Xoá tài khoản thì góp ý bị xoá theo.
- Bối cảnh gửi kèm: số bản, trang đang mở, cỡ màn hình, sáng/tối, đã cài hay chưa, chuỗi trình duyệt; và lỗi JS gần nhất của trang (đã qua `scrubMessage`, có `file:dòng`). Dòng chữ dưới ô nhập nói rõ những gì gửi kèm; lỗi được nêu ở đó cũng chính là lỗi được gửi.

## Trạng thái lỗi

- Gửi không được (mất mạng, máy chủ lỗi): báo "Chưa gửi được", chữ đã gõ còn nguyên, kể cả khi đóng rồi mở lại hộp thoại. Quá 20 giây coi như không gửi được.
- Đóng rồi mở lại hộp thoại trong lúc đang gửi: ô nhập khoá cho tới khi có kết quả, không gửi trùng.
- Không đọc được danh sách góp ý (mất mạng, chưa có bảng): ẩn mục đó, phần còn lại vẫn dùng được.
- Chưa đăng nhập: vẫn xem được "Có gì mới"; thay form bằng nút đăng nhập.

## Khả năng tiếp cận, hiệu năng, tương thích

- Tên nút đổi thành "Thông báo và góp ý, có bản mới" khi có chấm. Kết quả gửi đọc qua `role="status"`. Chữ trong ô nhập 16 px để iPhone không tự phóng to.
- Phần luôn tải khoảng 3 KB; hộp thoại tải khi bấm. Không gọi mạng lúc mở app. Không nới ngân sách nào.
- Nội dung góp ý là chữ người lạ gõ: hiển thị qua `escapeHtml`; công cụ lọc ký tự điều khiển và ký tự vô hình, in mọi thứ người học hoặc máy của họ gửi sau dấu `|`, vì đó là dữ liệu chứ không phải lệnh.
- App cũ (v78) không bị ảnh hưởng. App v79 trên máy chủ chưa có bảng: gửi báo lỗi mềm.
- Rollback: revert commit v79 rồi `node scripts/bump-version.mjs`; schema theo `supabase/rollback/20261222_feedback.sql` (xoá bảng, mất góp ý đã nhận).

## Nghiệm thu

- Đơn vị: chấm đỏ sáng/tắt đúng, danh sách ghi chú hợp lệ và không vượt số bản hiện tại, vị trí lỗi không mang dữ liệu cá nhân, công cụ chỉ nhận trạng thái hợp lệ, lọc ký tự điều khiển và vô hình, không hỏng vì một góp ý viết tay.
- CSDL (Postgres thật): người học chỉ ghi được hai cột, chỉ đọc dòng của mình, không sửa/xoá; khách không có quyền; giới hạn độ dài và số dòng; rollback sạch.
- E2E (360, 390, 768, 1440 px): chuông → ghi chú → tắt chấm; gửi, gửi hỏng rồi gửi lại, đóng mở giữa lúc gửi, tải lại trang khi gõ dở; trả lời hiện đúng và được escape; "Báo lỗi" từ toast; khách. Quét axe hộp thoại, sáng và tối.
