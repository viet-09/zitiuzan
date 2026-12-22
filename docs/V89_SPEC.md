# v89 — Dễ đọc và dễ chạm hơn trên điện thoại

## Vấn đề (đo ngày 2026-12-23, 39 màn hình, rộng 360 px)

- Chữ furigana chỉ cao 6–8 px.
- App không có chỗ chỉnh cỡ chữ. Bản cài trên iPhone không có menu cỡ chữ của trình duyệt, và 108 cỡ chữ ghi cứng bằng px nên cỡ chữ mặc định của trình duyệt cũng không tác động tới chúng.
- 37 loại nút, link nhỏ hơn 44 px, dù mọi spec trước đều ghi tối thiểu 44 px: chưa có test nào quét cả app.
- Từ v67 một bộ chọn CSS bị dính chữ nên hai nút trên đầu trang ở điện thoại rộng hơn thiết kế.
- Con cáo ở mép trái đè lên chữ đầu dòng khoảng 5 px.
- "Câu đã lưu" ghi ngày kiểu 2099-01-01.
- Giáo trình cắt tên bài còn 5–6 chữ; trong bài học, từ tiếng Anh dài bị bẻ giữa chừng ("statio/n").
- Trong Cài đặt, các mục gập lại trông như dòng chữ thường, không có dấu hiệu bấm được.
- Thống kê: dữ liệu máy khác về tới thì trình đọc màn hình mất chỗ đang đọc.

## Cách làm

- **Cỡ chữ** trong Cài đặt: Vừa, Lớn (112,5%), Rất lớn (125%). Lưu theo máy như giao diện sáng/tối, áp dụng trước khi trang hiện ra. Mọi chữ tính theo `rem`. Đầu trang, thanh dưới, biểu tượng trong nút tròn và chữ trong biểu đồ giữ nguyên, vì khung của chúng không nở theo.
- **Furigana** bằng nửa chữ gốc và không nhỏ hơn 8 px.
- **Mọi nút đủ 44 × 44 px.** Chỗ chật thì nút vẽ nhỏ như cũ nhưng vùng chạm đủ 44 px. Link nằm trong câu văn được miễn, theo WCAG 2.5.8.
- **Thanh giờ thi trên điện thoại** luôn dính trên màn hình nên nút vẫn vẽ cao 32 px, vùng chạm 44 px. Ô số câu tăng từ 36 lên 44 px.
- **Tên bài** xuống dòng cho đủ, không cắt.
- **Test quét:** lượt quét tràn ngang có sẵn kiểm thêm cỡ nút ở 360 px, và chạy thêm một lượt ở cỡ chữ Rất lớn.

## Ngoài phạm vi

- Ô số câu của phòng thi trên máy tính bảng và máy tính (36 px): bảng ở lề phải sẽ dài quá màn hình.
- Cỡ chữ riêng cho tiếng Nhật, giãn dòng, phông chữ khác.
- Trang nhảy khi phông chữ tiếng Nhật tải xong lần đầu: cần đo trên iPhone và Android thật.

## Tiêu chí nhận

- Chọn Rất lớn rồi mở lại app: chữ vẫn lớn ngay từ khung hình đầu.
- Ở 360 px, cỡ Rất lớn, không màn hình nào tràn ngang.
- Không còn nút nào dưới 44 px trong các màn hình được quét.
