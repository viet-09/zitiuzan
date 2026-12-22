# v68 — Leech clinic: phiên sửa mục cứng đầu

Trạng thái: triển khai trên `codex/v67-v76-upgrades` sau v67 (`b9f5e7a`). Ưu tiên người học đã đăng nhập đang học PC + điện thoại; không preview/người mới, không migration/Edge Function, không đổi FSRS toàn cục.

## Vấn đề

Sổ lỗi sai hiện chỉ gắn nhãn “Câu khó” khi sai ≥8 lần và giữ tối đa 2 mục như vậy trong vòng luyện thường. Người học không có một phiên ngắn, chủ động, giải thích vì sao một mục cứ quay lại, cũng không có lựa chọn hạ nhịp/tạm gác có hạn cho mục gây nản — trong khi lặp lại nguyên xi ít hiệu quả.

## Định nghĩa clinic candidate (xác định, từ dữ liệu hiện có)

Từ entry sổ lỗi (`buildNotebook`) đang **active** (chưa “Đã thuộc”) và **drillable** (`drill` khác rỗng):

- `wrongTimes ≥ 4`, hoặc
- `wrongTimes ≥ 3`, `streak = 0`, lần gần nhất sai và trong 30 ngày.

Nhãn “Câu khó” hiện tại (`wrongTimes ≥ 8`) giữ nguyên. Mỗi mục vào clinic kèm lý do đọc được, ví dụ “Sai 5 lần · lần gần nhất vẫn sai” hoặc “Sai 3 lần · lần gần nhất vẫn sai trong tháng này”. Mục active nhưng không drillable (đọc/nghe cần bài gốc, câu nghe khó) không vào phiên; thẻ clinic báo số mục như vậy và hướng mở bài gốc. Sắp xếp xác định: `wrongTimes` giảm, `streak` tăng, `lastAt` giảm, `key` tăng. Tối đa **5 mục/phiên**; câu sai hỏi lại một lần sau vài câu (cơ chế requeue hiện có), tổng lượt trình bày có trần (5 + tối đa 5 lượt hỏi lại, không hàng đợi vô hạn).

## Luồng phiên (`#/mistakes/clinic`)

1. Người học chủ động bấm từ thẻ clinic trong Sổ lỗi sai (hoặc gợi ý pet khi không có ôn đến hạn). Không tự chen trước ôn đến hạn, không guilt/FOMO.
2. Trả lời trước như vòng luyện thường (choice/form/card, bàn phím 1–9 + Enter qua nút tiếp tục được focus, touch target ≥44px, không tràn ngang). Câu trả lời ghi như notebook drill hiện tại qua FSRS/notebook/activity/sync — đây là bằng chứng học thật.
3. Sau khi trả lời: verdict + đáp án + lựa chọn từng chọn sai + explanation v61 (tái dùng `renderAnswerExplanation`/`explainedRecord`), lý do vào clinic, và ba lựa chọn cho mục đó:
   - **Giữ lịch** (mặc định): xóa kế hoạch clinic của mục.
   - **Hạ nhịp**: hoãn gợi ý/đưa lại vào clinic 7 ngày.
   - **Tạm gác**: loại khỏi clinic/gợi ý 14 ngày.
   Cả hai **không đổi due date/FSRS chính** — đổi `dueAt` thủ công không an toàn với sync merge theo `lastReviewedAt` (bản remote có thể ghi đè, dispatch giả làm đếm lại activity/notebook). UI nói rõ: “Lịch ôn chính không đổi; chỉ gợi ý clinic tạm dừng.” Mọi lựa chọn đảo ngược được (bỏ tạm gác trong thẻ clinic/kết quả phiên).
4. Không tuyên bố “tốt nghiệp” chỉ vì xong clinic: kết quả phiên nói mục chỉ rời sổ khi đúng 3 lần liên tiếp như hiện tại; câu vừa thuộc vẫn theo luật cũ.
5. Thoát giữa chừng không mất câu đã trả lời (đã ghi ngay khi trả lời). Phiên ghi chẩn đoán v67 `clinic` started/completed (tổng hợp local).

## Kế hoạch clinic (dữ liệu)

- Khóa local account-scoped `n2_leech_clinic_v1`: `{ v:1, items: { [key]: { until, mode: 'slow'|'shelve' } }, hideUntil }`. Chỉ trên máy này (candidate vẫn suy được từ notebook/reviews đã sync trên máy khác; kế hoạch hạ nhịp/tạm gác/ẩn gợi ý chưa đồng bộ PC↔điện thoại — ghi rõ giới hạn). Đăng xuất/chuyển tài khoản xóa như dữ liệu account-scoped; preview ở bộ nhớ tab. Mục hết hạn tự quay lại candidate; entry normalize bỏ dữ liệu hỏng, trần số mục.
- Rollback revert v68: mất kế hoạch clinic local; FSRS/notebook/dữ liệu học không đổi.

## Gợi ý dashboard/pet

- Dashboard tính số candidate thật (sau khi trừ mục đang hạ nhịp/tạm gác) và truyền vào pet context. Pet coach: ôn đến hạn trước; nếu không có ôn đến hạn và có candidate và gợi ý chưa bị ẩn → quest “Sửa mục cứng đầu” tới `#/mistakes/clinic`, copy bình tĩnh, không guilt. Ẩn gợi ý 14 ngày từ thẻ clinic trong Sổ lỗi sai, bỏ ẩn được ngay tại đó.

## Ngoài phạm vi

- Suspend/hạ nhịp FSRS thật, đổi thuật toán lịch, authored explanation mới (v70), cram (v69), đồng bộ kế hoạch clinic qua server.

## Test plan / nghiệm thu

- Test đỏ trước: module `js/leech-clinic.js` chưa tồn tại.
- Unit: định nghĩa candidate + lý do + trần 5 + loại learned/không drillable; plan slow/shelve/hide hết hạn + undo + normalize; hành động clinic không đổi `dueAt`/FSRS ngoài câu trả lời thường; pet ưu tiên due review trước clinic, ẩn gợi ý thì không gợi ý; route `#/mistakes/clinic`; khóa account-scoped.
- E2E fake backend 360/390/768/1440: thẻ clinic + lý do, vào phiên, trả lời sai thấy explanation + lựa chọn tạm gác, kết quả phiên, bỏ tạm gác; không tràn ngang, nút ≥44px.
- `npm run check`, coverage/e2e liên quan, screenshot nếu hỗ trợ. Ngân sách JS/CSS/shell không nới.
