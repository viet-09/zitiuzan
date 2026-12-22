# v72 — Readiness/SRS calibration: cổng dữ liệu cứng + minh bạch, không đổi thuật toán

Trạng thái: triển khai trên `codex/v67-v76-upgrades` sau v71 (`ab54475`). Ưu tiên người học đã đăng nhập PC + điện thoại; không migration/Edge Function, không dữ liệu production.

## Sự thật xuất phát

- Diagnostics v67 còn mới, chỉ local trên một máy, mẫu số bắt đầu từ 0; **cổng dữ liệu cứng chưa đạt** với bất kỳ người học thật nào lúc này. Vì vậy v72 **không đổi** FSRS (`js/fsrs.js`), readiness (`js/readiness.js`), `passLikelihood` hay bất kỳ hằng số lịch ôn nào. Hiệu chỉnh thuật toán trên mẫu nhỏ là cách chắc chắn làm lịch ôn tệ đi.
- v72 làm phần được phép: định nghĩa cổng cứng trong spec/code/test, báo cáo calibration **mô tả** với mẫu số và khoảng tin cậy thận trọng, và UI nói thẳng còn thiếu bao nhiêu dữ liệu. Kể cả khi cổng đạt, v72 vẫn không tự đổi lịch — đổi thuật toán cần một bản riêng có rà soát bằng chứng.

## Cổng cứng (khóa bằng test, không hạ cổng)

| Tiêu chí | Ngưỡng | Lý do |
| --- | --- | --- |
| Lượt ôn chín (true retention, định nghĩa v67) | ≥ 300 | Khoảng tin cậy Wilson 95% quanh 90% hẹp khoảng ±3,5 điểm |
| Lượt ôn khoảng dài (15–30 và 31+ ngày) | ≥ 60 | Hiệu chỉnh phải nhìn thấy đuôi dài, không chỉ khoảng ngắn |
| Thời gian đo (từ `sinceDay` v67) | ≥ 45 ngày | Tránh một đợt học dồn làm lệch mẫu |
| Thi thật sạch | ≥ 3 | `mode: 'real'`, ước tính đầy đủ ba phần (`estimate.complete`), trong 180 ngày; luyện tập/tạm dừng không tính |

## Phạm vi

1. `js/calibration.js` thuần: `CALIBRATION_GATE`, khoảng tin cậy Wilson 95%, đếm Thi thật sạch từ lịch sử đã cache, `calibrationReport` trả từng tiêu chí (có/cần/đạt), true retention tổng + theo khoảng hẹn kèm khoảng tin cậy khi mẫu khoảng ≥ 20 (nhỏ hơn thì chỉ mẫu số, không vẽ độ chính xác giả), đối chiếu mô tả với mục tiêu nhớ mặc định 90% của FSRS — chỉ nói khoảng tin cậy có chứa mục tiêu hay không, không khuyến nghị đổi cài đặt, không hứa điểm.
2. UI Thống kê, trong mục Chẩn đoán học tập sẵn có (không nav mới): khối "Hiệu chỉnh lịch ôn" — chưa đạt cổng thì nói "Chưa đủ dữ liệu để hiệu chỉnh" + từng tiêu chí còn thiếu; luôn hiện true retention với mẫu số + khoảng tin cậy khi có mẫu; nói rõ lịch ôn và readiness không tự thay đổi, dữ liệu chỉ trên máy này.
3. Export chẩn đoán ẩn danh v67 giữ nguyên hợp đồng (không thêm định danh).

## Ngoài phạm vi

- Đổi trọng số FSRS, mục tiêu nhớ, band readiness, `passLikelihood`; thu thập dữ liệu lên server; so sánh giữa người học; hứa điểm/xác suất đậu mới.

## Luồng PC/điện thoại, a11y, hiệu năng

- Danh sách chữ thuần trong mục chẩn đoán sẵn có, không tràn ngang 360/390/768/1440, không chỉ dùng màu (đạt/thiếu viết bằng chữ + số). Tính toán O(bucket + lịch sử thi cache), không request mới. Code bù byte trong ngân sách hiện hành.

## Dữ liệu / rollback

- Không khóa lưu trữ mới, không ghi dữ liệu. Rollback revert commit v72: mất khối minh bạch, mọi số v67 và lịch ôn nguyên vẹn.

## Test plan / nghiệm thu

- Test đỏ trước: `js/calibration.js` chưa tồn tại.
- Unit: ngưỡng cổng đúng bảng trên; mẫu rỗng/nhỏ không đạt và nêu đúng phần thiếu; mẫu đủ bốn tiêu chí mới đạt; Thi luyện tập/không đầy đủ/quá 180 ngày không tính sạch; Wilson đúng tính chất (chứa tỉ lệ, hẹp dần khi n tăng, kẹp 0–100); khoảng hẹn n < 20 không có khoảng tin cậy; báo cáo không chứa khuyến nghị đổi lịch hay lời hứa điểm (kiểm tra trường dữ liệu).
- E2E fake backend 360/390/768/1440: seed diagnostics mẫu nhỏ → Thống kê hiện "Chưa đủ dữ liệu để hiệu chỉnh", phần còn thiếu, khoảng tin cậy; không tràn ngang.
- `npm run check`, coverage cuối cụm, e2e liên quan.
- Nghiệm thu: FSRS/readiness không đổi một hằng số (diff kiểm chứng), UI trung thực ở mẫu nhỏ.
