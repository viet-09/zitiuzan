# v81 — Câu sai trong đề thi được hỏi lại bằng 4 lựa chọn

## Vì sao

Từ v57, câu sai của đề thi thử thành thẻ nhớ: lật mặt sau rồi tự chấm "Đã nhớ / Chưa nhớ". v80 (Luyện theo dạng) tạo nhiều thẻ như vậy hơn hẳn. Tự chấm thì dễ dãi, và không giống lúc thi. Câu hỏi và bốn lựa chọn vốn đã nằm sẵn trong chữ của thẻ, nên app có thể hỏi lại đúng như trong đề.

## Phạm vi

1. Câu 文字・語彙 và 文法 của đề thi được hỏi bằng các lựa chọn gốc ở mọi nơi hỏi lại: Ôn tập, Phiên học, Sổ lỗi sai (cả phiên sửa lỗi và luyện thêm). Dòng trên cùng ghi đề nào. Trả lời sai thì hiện giải thích nếu thẻ có.
2. Câu 読解 và 文章の文法 vẫn là thẻ, vì không có đoạn văn thì không trả lời được. Thẻ bị cắt cụt hoặc hai mặt không khớp nhau cũng vậy.

## Dữ liệu

- **Thẻ lưu trên máy và trên máy chủ không đổi.** App đọc chữ trên thẻ thành câu hỏi (`examCardQuestion`), trả lời xong chỉ ghi lịch ôn. Máy còn chạy bản cũ đọc thẻ như trước; quay lại bản cũ không cần chuyển đổi gì.
- Thẻ được tạo lại từ đề (làm sai lần nữa) thì thay nội dung, nên đáp án sửa trên máy chủ sẽ tới được thẻ.

## Ngoài phạm vi

Đưa đoạn văn vào thẻ đọc hiểu; trộn thứ tự lựa chọn (giữ đúng như đề).

## Nghiệm thu

- Đơn vị: đọc thẻ thành câu hỏi, những thẻ không đọc được, bốn nơi hỏi lại, thẻ lưu không đổi sau khi trả lời.
- E2E: Hôm nay → Ôn tập; Sổ lỗi sai; Phiên học.
- Rollback: revert commit v81 rồi `node scripts/bump-version.mjs`.
