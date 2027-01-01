# Kiểm chứng thiết bị thật — ma trận v67

> **Trạng thái hiện tại (2027-01-01, gồm chuẩn bị v110): chưa test thiết bị thật.** Môi trường triển khai v67 không có iPhone/Android/PC của người học hay tài khoản thật. Mọi ô dưới đây là **Chưa test thiết bị thật** cho tới khi có người chạy và ghi bằng chứng. Chromium headless + backend giả trong CI **không** thay thế ma trận này. Không điền số LCP/INP/CLS, retention hay độ phủ production khi chưa đo.

## Cách chạy và ghi bằng chứng

- Thiết bị tối thiểu: 1 iPhone (Safari + PWA standalone), 1 Android tầm trung (Chrome + PWA), 1 PC (Chrome/Edge). Ghi: mẫu máy, OS, trình duyệt + phiên bản, bản app (`vNN` trong chẩn đoán/Cài đặt), mạng (Wi-Fi/4G/5G), ngày giờ, người test.
- Tài khoản: tài khoản học thật của người test (không dùng dữ liệu người khác); ghi trạng thái dữ liệu trước (số mục đến hạn, sổ lỗi) để đối chiếu sau.
- Mỗi kịch bản ghi một trong: **Đạt / Hỏng (kèm bước tái hiện + ảnh/video) / Chưa test được (lý do)**. Không để trống khi tuyên bố v67 thực địa xong.
- Lỗi chặn học (không đăng nhập được, mất tiến độ, không học offline được) phải có issue/commit vá + test hồi quy nếu tái hiện được trong test, hoặc quyết định rõ của chủ dự án.
- Hiệu năng thực địa: đo LCP/INP/CLS + thời gian tới tương tác đầu cho dashboard, phiên học, bài học, thi thử trên mạng di động thật; ghi công cụ đo và số thô vào backlog. Chưa đo thì ghi “chưa đo”.

## Ma trận kịch bản × thiết bị

Trạng thái mọi ô hiện tại: **Chưa test thiết bị thật**.

| # | Kịch bản (bước chính → kỳ vọng) | iPhone Safari | iPhone PWA standalone | Android Chrome | Android PWA | PC |
|---|---|---|---|---|---|---|
| 1 | Cài PWA (Thêm vào Màn hình chính / Install) → mở toàn màn hình, icon đúng, safe-area không che nav | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 2 | Đăng nhập Google từ standalone → quay lại app vẫn đăng nhập, tiến độ đúng tài khoản (rủi ro đã biết: OAuth có thể mở Safari, phiên không giữ — xem `docs/IOS_INSTALL.md`) | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 3 | Cập nhật service worker bản cũ → bản mới: banner cập nhật hiện, bấm Tải lại mới đổi bản, không reload giữa bài/thi, dữ liệu còn nguyên | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 4 | Học/ôn offline (bật chế độ máy bay sau khi đã mở bài) → trả lời, hoàn thành bài; có mạng lại → đồng bộ, máy kia thấy đúng, không nhân đôi | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 5 | Tải audio bài nghe → phát offline, hiện dung lượng/trạng thái, xóa được; kiểm tra CORS, quota và eviction khi máy thiếu dung lượng (trạng thái phải kiểm tra lại cache thật, không tin cờ cũ) | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 6 | TTS tiếng Nhật: nút 🔊 hiện khi có giọng, đọc đúng tốc độ đã chọn; máy không có giọng → nút ẩn + Cài đặt giải thích + “Kiểm tra lại” hoạt động sau khi thêm giọng | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 7 | Micro (luyện nói/shadowing/gia sư voice): xin quyền khi bấm, ghi âm/phát lại, từ chối quyền thì báo rõ, không ghi nền | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 8 | Bàn phím ảo ở câu nhập liệu/chat: ô nhập và nút gửi không bị che, không cuộn ngang, đóng bàn phím layout về như cũ | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 9 | Chuyển tài khoản trên cùng máy: đăng xuất → dữ liệu người trước không hiện cho người sau; hàng đợi chưa đồng bộ xử lý đúng quy tắc hiện hành | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 10 | Resume sau khi OS giết app: đang học bài/phiên/thi thử → mở lại đúng chỗ, câu đã trả lời còn, đồng hồ thi đúng luật | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 11 | Hai thiết bị cùng tài khoản: học trên điện thoại → PC thấy FSRS/sổ lỗi/activity/resume mới; sửa đồng thời hai máy không mất dữ liệu | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 12 | Hiệu năng thực địa: LCP/INP/CLS dashboard/phiên/bài/thi trên mạng di động; cuộn bài dài, mở tra cứu, chuyển câu | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 13 | Cỡ chữ Rất lớn trong Cài đặt, cộng cỡ chữ lớn của hệ điều hành (v89) → không tràn ngang, mọi nút chạm được; chạm ô chọn, ô ngày thi, ô tìm giáo trình (v90) → trang không phóng to | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 14 | Chuông → gửi một góp ý (v79) → `npm run feedback` đọc được, trả lời xong thì người gửi thấy câu trả lời dưới chuông | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 15 | Thống kê v110: phần kỹ thuật gấp/mở được, nhãn tỉ lệ đúng/chỉ số sẵn sàng không tràn ở cỡ chữ Rất lớn | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 16 | Offline v110: mất mạng khi chưa từng mở app → trang ngoại tuyến, ping thành công mới tải lại; app đã mở thì không tự reload khi mạng chập chờn | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 17 | Nghe v110: một nút tải cả bài (tiến độ, lỗi một track, nghe offline sau đó); highlight lời thoại ước lượng không giật/tràn | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 18 | Đọc tính giờ v110 + giải thích kanji/từ vựng không lặp nghĩa: nút đủ 44px, bàn phím ảo không che, nút báo câu/gia sư còn dùng được | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 19 | Góp ý v110: gửi tới trần 20/24 giờ (chỉ khi migration đã áp) → thông báo trần, chữ đã gõ còn nguyên | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |

## Việc production chỉ đọc (chưa làm ở v67 này)

- Độ phủ `explanation/referenceNote` trong `exam_content` theo phần thi.
- Phân bố câu sai theo kỹ năng/mondai từ dữ liệu đã có (tổng hợp, không dữ liệu cá nhân mới).
- Cả hai cần quy trình `docs/OPERATIONS.md` + quyền truy cập; môi trường này không truy cập dữ liệu production. Ghi số vào backlog khi có, kèm ngày và truy vấn.

## Nhật ký chạy ma trận

| Ngày | Thiết bị/OS/trình duyệt | Bản app | Kịch bản | Kết quả | Bằng chứng / lỗi |
|---|---|---|---|---|---|
| — | — | v67 (chưa deploy) | — | Chưa test thiết bị thật | Môi trường triển khai không có thiết bị/tài khoản thật |
| 2027-01-01 | — | v110 chuẩn bị local (chưa phát hành) | 15–19 | Chưa test thiết bị thật | Chỉ test tự động/Chromium giả lập; không tuyên bố máy thật |
