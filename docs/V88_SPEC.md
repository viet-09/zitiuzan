# v88 — Tiến bộ theo từng dạng câu

## Vấn đề

- Trang Luyện theo dạng ghi mỗi dạng một tỉ lệ đúng tính từ trước tới nay ("4 bộ · đúng 55%"). Người học tiến bộ thật thì con số đó vẫn gần như đứng yên, nên không thấy mình lên hay xuống.
- Kết quả thi thử theo từng dạng chỉ nằm ở trang kết quả của lần thi đó. Trang Luyện theo dạng và bước "Đề thật" của phiên học không biết tới nó, nên vẫn mời luyện từ dạng đầu tiên dù bài thi đã cho thấy dạng khác yếu hơn.
- 14 thẻ ngang hàng nhau, không nói nên bắt đầu từ đâu.

## Cách làm

- **Một nguồn kết quả cho mỗi dạng** (`js/type-progress.js`): các bộ đã làm ở Luyện theo dạng và các lần thi thử, xếp theo thời gian. Lấy khoảng 10 câu mới nhất, và khoảng 10 câu ngay trước đó để so.
- **Trang Luyện theo dạng:** mỗi thẻ ghi "Đúng 8/10 câu mới nhất · trước đó 5/10" kèm một vạch 0–100% với hai chấm (trước đó, mới nhất). Trên cùng có một nút dẫn tới dạng nên luyện tiếp và lý do. Có kết quả nghe từ thi thử thì thêm nhóm 聴解, dẫn sang bài nghe của sách.
- **Hết một bộ:** nói luôn dạng này đang ở đâu so với trước.
- **Thống kê:** một dòng ở phần Thi thử cho biết dạng chắc nhất, dạng yếu nhất, và link sang trang trên.
- **Phiên học:** bước "Đề thật" chọn dạng theo cùng nguồn này, nên một lần thi thử cũng được tính.

Quy tắc chọn dạng giữ như v84: dạng chưa làm trước, theo thứ tự đề; rồi tới dạng yếu nhất ở các câu mới nhất, mỗi ngày chờ cộng năm điểm.

## Dữ liệu

- Bộ nhớ tạm của lịch sử thi thử (`n2_exam_history_cache_v1`) thêm `types`: số câu đúng và số câu đã trả lời của mỗi dạng. Không lưu đề, câu trả lời hay đáp án. Câu bỏ trống không tính, vì nó nói về thời gian chứ không nói về dạng câu. Mục cũ được thay khi tải lại lịch sử từ máy chủ.
- Không đổi máy chủ, cơ sở dữ liệu hay dữ liệu đồng bộ.

## Ngoài phạm vi

- Kết luận "tiến bộ" hay "tụt": chỉ đưa số, vì 10 câu dao động nhiều.
- Biểu đồ theo ngày cho từng dạng.
- So từng dạng giữa hai lần thi ở trang kết quả thi.

## Tiêu chí nhận

- 5/10 rồi 8/10 hiện đúng hai con số đó, không phải 65%.
- Vừa thi thử xong, dạng yếu nhất của bài thi được mời luyện.
- Bộ nhớ tạm hỏng hoặc bị sửa tay không làm trang lỗi.
- Đọc được không cần màu; 360 px không tràn ngang.
