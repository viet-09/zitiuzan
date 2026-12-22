# v69 — Cram tách SRS: luyện thêm không đổi lịch

Trạng thái: triển khai trên `codex/v67-v76-upgrades` sau v68 (`418ca25`). Ưu tiên người học đã đăng nhập đang học PC + điện thoại; không migration/Edge Function.

## Vấn đề

Người học muốn luyện thêm trước kiểm tra/tự tin hơn, nhưng mọi vòng luyện hiện tại đều ghi FSRS/notebook/activity: luyện dồn trong ngày làm méo lịch, streak sổ lỗi và số đo. Cần một phiên ngắn tách hẳn SRS, nói rõ hợp đồng đó.

## Nguồn và độ dài

Thẻ “Luyện thêm (cram)” trong Sổ lỗi sai, route `#/mistakes/cram` mở tới thẻ chọn nguồn. Nguồn (chỉ mục drillable đã có record học):

- **Mục cứng đầu** (candidate clinic v68, kể cả đang hạ nhịp/tạm gác — cram là chủ động chọn).
- **Sổ lỗi đang sửa**.
- **Kỹ năng** (Hán tự/Từ vựng/Ngữ pháp/Đọc hiểu/Nghe hiểu): mọi mục đã học của kỹ năng, kể cả đã đúng/đã thuộc.
- **Bài học**: mọi mục đã học của một bài.
- **Tuần**: suy từ `lessonId` dạng `g/v/k/r/l + tuần + d + ngày` (ví dụ Ngữ pháp tuần 3).

Không có nguồn “câu đã đánh dấu khi thi”: flag v64 chỉ nằm trong snapshot phiên thi, không bền vững để lấy lại mà không tải nội dung thi/server — ghi rõ giới hạn. Độ dài 5 hoặc 10 câu. Thứ tự xác định (không random): sai nhiều trước, gần đây trước, `key` tăng — resume/test ổn định. Câu sai quay lại cuối phiên đúng một lần; retry sai nữa không append tiếp.

## Hợp đồng cứng (test khóa)

- **Không** gọi `learningState.recordReview`: không ghi FSRS, không đổi due date/lịch, không đổi notebook streak/“Đã thuộc”, không activity/streak ngày, không pet memory, không readiness input.
- Tổng hợp nhẹ duy nhất được ghi, nói rõ trên UI: chẩn đoán v67 local — phiên cram started/completed và tổng số câu cram đúng/tổng (không lưu key/câu). Thoát giữa chừng: dữ liệu học nguyên vẹn; câu đã trả lời có thể đã vào tổng hợp ẩn danh đó.
- Form question (đọc/nghe/điền) chấm tại chỗ qua `handleQuizAction` như hiện tại nhưng nhánh cram tuyệt đối không ghi review; card tự chấm nhớ/chưa nhớ cũng không ghi.
- Sau câu sai hiện explanation v61 như clinic/drill. Kết quả phiên nhắc lại: “Phiên này không đổi lịch ôn, sổ lỗi hay chuỗi ngày.”
- PC: phím 1–9 chọn đáp án choice, Enter tiếp tục (nút tiếp tục được focus; handler bàn phím cho vòng luyện sổ lỗi — hint hiện tại đã hứa điều này nhưng handler chỉ chạy ở route bài học). Điện thoại: nút/option ≥44px, không tràn ngang 360/390/768/1440.

## Dữ liệu / rollback

Không khóa lưu trữ mới (chỉ tổng hợp chẩn đoán v67 đã có). Rollback revert v69: mất tính năng cram, dữ liệu học không đổi.

## Test plan / nghiệm thu

- Test đỏ trước: module `js/cram.js` chưa tồn tại.
- Unit: chọn nguồn clinic/notebook/kỹ năng/bài/tuần + trần 5/10 + thứ tự xác định + loại không drillable; hợp đồng không ghi (snapshot reviews/notebook/activity trước-sau qua nhánh cram trong notebook-page, không gọi recordReview); câu sai append cuối một lần; route `#/mistakes/cram`.
- E2E fake backend 360/390/768/1440: chọn nguồn + độ dài, trả lời sai thấy explanation và câu quay lại cuối, thoát giữa chừng không đổi `n2_reviews_v1`/notebook/activity (chỉ diagnostics aggregate đổi), bàn phím 1–9/Enter trên desktop, không tràn ngang, nút ≥44px.
- `npm run check` cuối cụm, coverage, e2e liên quan, screenshot nếu hỗ trợ. Ngân sách không nới.
