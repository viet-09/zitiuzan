# V85 — Câu đã lưu và Nhại theo đi cùng tài khoản

## Vì sao

Học viên lưu câu trên điện thoại lúc đọc, rồi muốn ôn trên máy tính. Tới v84, câu đã lưu (v74) và tự đánh giá Nhại theo (v73) nằm lại trên máy đã tạo ra chúng; đổi máy hoặc xoá dữ liệu trình duyệt là mất.

## Vì sao cần một bảng mới

Trạng thái học khác nằm trong một tài liệu 64 KB cho mỗi học viên (`user_study_state`), và cả tài liệu đi về sau mỗi lần đổi. Đo trên dữ liệu thật: một câu đã lưu khoảng 350 byte, 500 câu khoảng 175 KB; Nhại theo tối đa 1.006 câu thoại của 102 track. Không vừa, và gửi lại tất cả sau mỗi lần bấm là phí.

`public.user_study_items`: mỗi mục một dòng (`kind`, `item`, `t`, `v`, `stamp`). Trình duyệt không đọc hay ghi thẳng bảng này; đường duy nhất là `merge_study_items(p_changes, p_since)`:

- Gộp như tài liệu cũ: bản có `t` mới hơn thắng, `t` không vượt giờ máy chủ, xoá là `v` = null.
- Trả về **chỉ những dòng đổi từ lần đồng bộ trước** (`p_since`), kèm những dòng máy này gửi nhưng thua một bản mới hơn. Các máy của một học viên xếp hàng (advisory lock) và mỗi lần gộp có `stamp` lớn hơn lần trước, nên không máy nào bỏ sót dòng nào.
- Giới hạn: 96 KB mỗi yêu cầu, 4.000 byte mỗi mục, 6.000 dòng mỗi học viên (dấu xoá cũ nhất đi trước).

## Trong app

- Hai mục mới dùng lại toàn bộ cơ chế có sẵn của `js/study-state-sync.js`: tìm thay đổi, hàng chờ khi mất mạng, cảnh báo lúc đăng xuất, kiểm tra đúng chủ dữ liệu. Chỉ khác đường gửi (`rows: true`).
- **Câu đã lưu:** thêm, ôn, xoá, hoàn tác đều sang máy kia. Hai máy cùng ôn một thẻ lúc mất mạng thì lần ôn sau cùng thắng. Mỗi máy lưu tối đa 500 thẻ như cũ; gộp hai máy có thể hơn 500 và không thẻ nào bị bỏ, chỉ không lưu thêm được cho tới khi xoá bớt.
- **Nhại theo:** đi theo từng câu, nên hai máy tập hai đoạn khác nhau của một track không đè nhau. Phiên đang dở và số phiên ở lại từng máy.
- Bảng "Câu đã lưu" đang mở tự vẽ lại khi có thẻ từ máy khác, trừ khi đang ôn hoặc đang bấm trong đó.
- Cơ sở dữ liệu chưa có migration này thì hai mục vẫn ở trên máy như v84, và thử lại sau 10 phút.

## Không làm

Bản ghi âm (luôn ở lại trên máy), số lần nhầm từng cặp chữ và chẩn đoán học tập (đếm theo máy, gộp lại sẽ thành đếm trùng), câu luyện do AI tạo.
