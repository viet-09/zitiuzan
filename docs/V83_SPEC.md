# V83 — Nhịp làm bài theo từng 問題

## Vì sao

Phần viết của N2 có 105 phút cho 14 問題. Nhiều người làm đúng kiến thức nhưng hết giờ ở 読解. Trang kết quả mới chỉ cho biết tổng thời gian của ba phần, nên người học không biết mình mất giờ ở đâu.

## Người học thấy gì

- Ở bảng "Theo dạng câu hỏi" của trang kết quả, mỗi 問題 phần viết có thêm một dòng: `0:42/câu · nên 0:30`, thêm chữ `chậm` khi vượt đáng kể.
- Trên bảng có một câu tóm tắt: chỗ mất thêm nhiều giờ nhất, hoặc "Bạn giữ được nhịp".
- Dạng nào chậm cũng có link "Luyện dạng này", dù làm đúng nhiều.

## Cách tính

- Thời gian từ lần chọn đáp án trước tới lần chọn này thuộc về 問題 của câu vừa chọn. Đổi phần thi thì đếm lại từ đầu, nên lúc soát lại bài không bị tính cho dạng kế tiếp.
- Chia cho số câu đã trả lời (câu bỏ trống không tính), so với nhịp nên giữ. Bảng nhịp là bảng đang dùng ở Luyện theo dạng, chỉ còn một bản trong `js/exam-question.js`.
- `chậm`: vượt ít nhất 20 % và mất thêm ít nhất 1 phút.
- Chỉ đo ở "Thi thật". Ở "Luyện", người học dừng lại đọc đáp án nên số đo không phải nhịp thi.
- 聴解 chạy theo băng: không đo.

## Lưu ở đâu

- Vẫn cột `exam_attempts.section_ms` (jsonb, tối đa 512 byte), thêm khoá `m1`…`m14`. Khoá ngắn vì khoá dài kiểu `vocab_grammar:問題1` làm bản ghi vượt 512 byte và hỏng cả lần nộp bài. Không đổi cấu trúc cơ sở dữ liệu.
- `cleanSectionMs` trong `exam-score.js` (web và máy chủ giống hệt nhau) nhận thêm các khoá này. Bản riêng trong `exam-session.js` bỏ đi.
- Chỉ deploy lại `exam-review`. Máy chủ cũ bỏ qua khoá lạ, web cũ không gửi khoá mới: thứ tự deploy nào cũng chạy.

## Không làm

Đồng hồ nhắc nhịp ngay trong phòng thi (đề thật không có), biểu đồ nhịp qua nhiều lần thi, nhịp phần nghe.
