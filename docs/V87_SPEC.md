# v87 — Chạm một từ trong câu để tra ngay

## Vấn đề

Trong bài đọc và câu ví dụ, cả dòng là một nút "dịch câu bằng AI". Gặp một từ lạ, người học phải dịch cả câu (tốn lượt AI, cần mạng, cần đăng nhập) hoặc tự gõ từ đó vào ô tra cứu. Lời thoại bài nghe đã cho bấm từng từ, nhưng chỉ hiện cách đọc, không có nghĩa.

Người dùng trình đọc màn hình còn không nghe được nội dung câu: nhãn "Dịch câu này sang tiếng Việt" che mất chữ tiếng Nhật.

## Đo trước khi làm

- 42 bài đọc có 5.533 từ có Hán tự, từ nào cũng có furigana, nên biết từ bắt đầu và kết thúc ở đâu.
- 28% số từ đó có mục riêng trong phần Hán tự và Từ vựng của sách, kể cả khi đã chia (読んだ, 減って). Phần còn lại chủ yếu là từ N5–N4 (円, 人, 読む).
- Chỉ 8 trên 508 từ katakana trong bài đọc có trong sách.

## Cách làm

- **Chạm vào một từ có Hán tự** trong bất kỳ câu tiếng Nhật nào của trang bài học: một khung nhỏ hiện ngay trên từ (để không che phần sắp đọc), gồm dạng từ điển, cách đọc, nghĩa trong sách và âm Hán Việt. Không gọi AI.
- Trong khung có: Tra trong sách, Lưu từ này (kèm câu chứa nó), Giải thích (AI), Dịch câu này (AI).
- **Chạm chỗ khác trong câu:** dịch cả câu như cũ. Khung đang mở thì lần chạm đó chỉ đóng khung, không tốn lượt AI.
- **Từ sách không dạy:** nói rõ là sách không có, hiện âm Hán Việt và nghĩa của từng chữ (nếu sách có dạy chữ đó), và để sẵn nút hỏi AI.
- **Bàn phím và trình đọc màn hình:** Enter trên câu mở khung dịch như cũ; dưới bản dịch có danh sách "Từ trong câu có trong sách" kèm nghĩa. Câu tiếng Nhật giờ được đọc lên.
- **Lời thoại bài nghe** dùng chung phần tra này, nên bấm từ cũng thấy nghĩa.

### Tìm mục từ

Furigana chỉ đánh dấu phần chữ Hán (`{入|い}れた`). Mục từ đúng là mục mà cả mặt chữ lẫn cách đọc đều khớp với câu kể từ đó, trừ đuôi bị chia. Chọn mục dài nhất. Từ ghép được xét lùi tối đa hai cụm (`{取|と}り{扱|あつか}い` chạm vào 扱). Một vế của động từ ghép mà sách không có (取り囲む, 繰り返す) thì coi là không có: nghĩa sai tệ hơn không có nghĩa.

## Ngoài phạm vi

- Từ katakana và từ chỉ có kana: sách gần như không có mục cho chúng, và không có furigana để biết ranh giới.
- Tra từ trong đề thi thật: đề không có furigana.
- Từ điển ngoài sách.

## Trạng thái lỗi

- Chưa tải được dữ liệu sách (mất mạng, chưa từng mở): khung vẫn hiện cách đọc và nói chưa tải được, chạm lại để thử.

## Tiêu chí nhận

- Chạm 至 trong 「死に至った」 thấy cách đọc いた, không gọi mạng ngoài dữ liệu sách.
- Chạm 避 trong 「簡単に避けられる」 thấy 避ける・さける và nghĩa.
- Không có thêm nút hay chữ nào trong câu; bài đọc nhìn như cũ.
- Khung không bị thanh dưới của điện thoại che, không tràn ngang ở 360 px.
