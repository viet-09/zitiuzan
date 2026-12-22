# v90 — Soát lại toàn bộ thay đổi từ v77

## Vấn đề (hai lượt soát độc lập ngày 2026-12-23, từng lỗi đã kiểm chứng lại trên mã)

**Dữ liệu người học**

- Nhập một file xuất cũ thì mục trong file thay hẳn mục trên máy. Dấu trang, câu đã lưu và tự đánh giá nhại theo không có trong file bị coi là đã xoá, nên lần đồng bộ sau xoá chúng trên mọi máy.
- "Hoàn tác lần nhập" chép lại cả bản cũ: những gì lưu sau lần nhập cũng bị xoá trên mọi máy.
- Máy có đồng hồ sai (thường là 9 giờ, khi hai hệ điều hành trên một máy đọc giờ phần cứng khác nhau): máy chạy sớm thì câu trả lời của nó thắng mọi câu trả lời sau cho cùng thẻ, trên mọi máy, tới khi giờ ấy đến; máy chạy chậm thì câu trả lời mới của nó thua câu cũ hơn.
- Bộ nhớ trình duyệt đầy: hàng đợi gửi bản đang lưu, dù bản đang chờ gửi mới hơn.
- Nghe chép trên một máy chưa đồng bộ, điểm thấp hơn: điểm cao nhất của tài khoản mất hẳn.
- Thi thật nộp sau hơn 12 giờ rồi gửi lại vì mất mạng: lưu thành hai lần thi.

**Phòng thi**

- Câu đã đánh dấu mà làm đúng bị ghi là sai khi xem lại.
- Đồng hồ của bài luyện chạy tiếp khi người học đã sang trang khác. Thi thật thì quên chỗ đang nghe.
- Mạng chậm mà chạm đề hai lần: đề tải về lần sau xoá các câu vừa trả lời. Rời trang khi đề đang tải: bài thi vẫn bắt đầu ngầm.
- Trước khi nộp, app không nhắc câu chưa làm hay câu đánh dấu nằm ở phần khác.

**Bài học**

- Chạm hai từ, hoặc hai chữ Hán, liên tiếp khi phần tra còn đang tải: khung có lúc hiện cái chạm trước. Chrome không bảo đảm thứ tự của hai lần `import()` cùng một file đang tải (đo: ngược 123/300 lần). Có từ v87.

**Điện thoại**

- iPhone phóng to trang khi chạm vào ô có chữ dưới 16 px (8 loại ô chọn, ô ngày, ô tìm) và không thu lại.
- Ở 360 px, ô mẫu Sáng và Tối trong Cài đặt tràn sát viền.

## Cách làm

- **Nhập** gộp từng mục: mục có ở cả hai nơi giữ bản mới hơn; điểm nghe chép giữ điểm cao hơn; nhật ký hoạt động gộp theo ngày, mỗi ngày giữ bản học nhiều hơn; cài đặt và số thống kê lấy theo file.
- **Hoàn tác** chỉ trả lại mục còn đúng như lần nhập đã ghi. Mục đã dùng hay thêm sau đó giữ nguyên. Bản sao lưu tạo trước v90 không phân biệt được hai loại này nên không còn nút hoàn tác. Sau khi hoàn tác có nút Tải lại trang.
- **Đồng hồ sai** (migration `20261223150000_review_clock.sql`): mọi bản app đều gửi kèm giờ của máy (`updated_at`), nên máy chủ biết đồng hồ ấy lệch bao nhiêu và tính lại giờ của câu trả lời cùng hạn ôn, khi lệch quá 5 phút. Đồng hồ đã được chỉnh đúng trước khi gửi thì câu trả lời mang giờ tương lai tính là trả lời lúc máy chủ nhận. Máy đó nhận lại bản đã sửa ở lần đồng bộ sau. Ngày 2026-12-23 trên production không có câu trả lời nào mang giờ tương lai, nên không phải sửa dữ liệu cũ.
- **Hàng đợi** gửi bản mới hơn trong hai bản. **Nghe chép:** máy đang giữ điểm cao hơn gửi lại điểm đó khi được mở.
- **Bài Thi thật lưu thành bài luyện** giữ mã phiên của nó, nên gửi lại thì nhận lại lần chấm cũ (`exam-review`).
- **Phòng thi:** rời trang thì đồng hồ luyện dừng và chỗ đang nghe được lưu; đề đang tải thì bỏ qua lần chạm sau; phần cuối đếm câu chưa làm và câu đánh dấu của mọi phần.
- **Mở bằng cách chạm:** trong các lần chạm còn chờ tải, chỉ lần cuối được mở (`ifStillHere` trong `js/router.js`).
- **Ô nhập trên điện thoại** có chữ từ 16 px. Lượt quét ở 360 px kiểm thêm điều này.

## Biết mà chưa sửa

- Một tab cũ (v84, v85) mở cạnh tab mới có thể làm rơi thay đổi đang chờ gửi. Hết khi tab cũ tải lại.
- Bỏ dấu "Đã học" lúc mất mạng, trong khi máy khác vừa học lại bài đó: lượt bỏ dấu tới sau vẫn thắng. Hiếm gặp, muốn sửa phải đổi hàm trên máy chủ.
- Máy có đồng hồ sai mà gửi lại một thẻ nó vừa nhận từ máy chủ (chỉ khi đáp án trong sách được sửa): giờ của thẻ bị tính lại nhầm. Máy chạy sớm thì bản sửa không lưu được lên máy chủ, nhưng máy nào cũng tự sửa đáp án khi nhận thẻ.
- "Bài đã học" nhập từ file bị bỏ ở lần đồng bộ sau, vì danh sách trên máy chủ là bản gốc (có từ v75).

## Tiêu chí nhận

- Nhập file cũ, học tiếp, rồi hoàn tác: không có lệnh xoá nào ngoài những mục lần nhập mang vào.
- Máy lệch 9 giờ, sớm hay chậm, trả lời một thẻ lúc mất mạng, máy khác cũng trả lời: câu trả lời sau thắng trên cả hai máy.
- Đánh dấu một câu, làm đúng, nộp bài: phần xem lại ghi "Bạn trả lời đúng".
- Ở 360 px không còn ô nhập nào có chữ dưới 16 px.
