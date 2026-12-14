# 日本語総まとめ N2 — Báo cáo nâng cấp VFinal

Ngày kiểm tra: 14/12/2026 (JST). Trạng thái: bản nâng cấp tích hợp đã qua các kiểm tra cục bộ. Chưa xác nhận đủ điều kiện phát hành production vì còn các giới hạn về đối chiếu nguồn và dịch vụ trực tuyến.

## 1. Kết quả rà soát và thay đổi

- Trước đây ứng dụng có 233 bài, bài luyện, gia sư AI, hội thoại, thi thử, mascot và đồng bộ Supabase. Trang tổng quan vẫn dành nhiều diện tích cho thống kê/giáo trình; lịch ôn thiên về lỗi sai, kể cả dữ liệu có nguồn chưa rõ; việc hoàn thành bài dễ bị hiểu thành khả năng ghi nhớ.
- Giữ kiến trúc HTML/CSS/JavaScript, Supabase, PWA và tài nguyên sẵn có. Không thay framework, không thêm dependency, không sửa schema hoặc đổi ID bài/câu. Tách điều hướng thành Hôm nay, Giáo trình, Ôn tập, Thi thử, Gia sư AI; hội thoại vẫn truy cập từ Gia sư, bảng xếp hạng từ hồ sơ.
- Màn hình Hôm nay ưu tiên hành động học tiếp theo, kế hoạch 15/30/60/90 phút, kỹ năng ưu tiên, dữ liệu đã kiểm tra, số mục đến hạn, mức bao phủ kỹ năng và độ tin cậy. Tách duyệt giáo trình ra trang riêng. Giữ bookmark, tìm kiếm, furigana, đọc sách, luyện viết, giao diện PWA và hồ sơ.
- Bổ sung mô hình thẻ ghi nhớ từ dữ liệu đang có, gồm chữ Hán, cách đọc, từ vựng và mẫu ngữ pháp. ID ổn định theo bài và nội dung; nguồn giải nghĩa tiếng Việt được tái sử dụng. Tự đánh giá sau khi lật thẻ cập nhật lịch ôn nhưng không được tính là bằng chứng khả năng thi. Đọc/nghe được ôn tại bài gốc để giữ ngữ cảnh.
- Câu đúng lần đầu có lịch ôn. Trả lời đúng quá sớm không đẩy dài khoảng cách; sai đưa về ôn lại. Chỉ đáp án theo dữ liệu sách được dùng cho chỉ số luyện thi. Đáp án AI và câu chưa xác minh được gắn nhãn, câu có dữ liệu cũ chưa rõ nguồn được giữ trong lịch sử ôn cũ. Có thể vào bài gốc làm lại và tạo bằng chứng mới. Mascot dùng cùng lộ trình và tiêu chí ghi nhớ; không dùng streak để suy ra thành thạo.
- Gia sư nhận ngữ cảnh đúng câu, lựa chọn và nguồn đáp án. Bài ôn AI được tạo theo yêu cầu thay vì phát sinh cuộc gọi khi mở bài; tái sử dụng lớp cache và chuỗi fallback hiện có. Không đánh đồng nội dung sinh bởi AI với đáp án đã xác minh. Giữ các chức năng hội thoại và giải nghĩa sẵn có.
- Lưu điểm thi thử dạng phần trăm thập phân hợp lệ. Giải thích điểm thô khác điểm chuẩn hóa JLPT; N2 yêu cầu tổng 90/180 và từng phần 19/60. Phần thi từ vựng/ngữ pháp chung chỉ là chỉ báo ghép, được gắn nhãn trong dashboard. Xu hướng không có đủ hai khoảng thời gian hiển thị chưa đủ mẫu. Các chỉ số không phải xác suất đỗ đã hiệu chỉnh.
- Đồng bộ review dùng phân trang 500 bản ghi, cache tối đa 6.000 review. Hàng đợi không xóa các mutation mới xuất hiện trong lúc flush; đăng xuất có chủ ý sẽ cảnh báo nếu còn mutation chưa đồng bộ. Không thay đổi chính sách RLS hoặc cấu hình production.

## 2. Rà soát giáo trình

`npm run validate:data` kiểm tra cấu trúc 20 JSON, 233 bài, 1.899 câu, 0 cảnh báo. Thêm `npm run audit:content` để phát hiện các nhóm cần kiểm tra nguồn. Có thể dùng `npm run audit:content -- --json` để lấy vị trí từng câu và bài cần xử lý.

| Kỹ năng | Bài | Câu | Chưa có đáp án dạng chọn một hợp lệ | Đáp án AI | Chỉ có lựa chọn số thứ tự | Lệch ngày tiêu đề | Thẻ ghi nhớ |
|---|---:|---:|---:|---:|---:|---:|---:|
| Hán tự | 56 | 567 | 1 | 252 | 0 | 0 | 2.789 |
| Từ vựng | 56 | 541 | 1 | 193 | 0 | 0 | 1.436 |
| Ngữ pháp | 56 | 566 | 0 | 33 | 0 | 0 | 185 |
| Đọc hiểu | 42 | 88 | 32 | 0 | 17 | 16 | 0 |
| Nghe hiểu | 23 | 137 | 88 | 0 | 42 | 0 | 0 |
| Tổng | 233 | 1.899 | 122 | 478 | 59 | 16 | 4.410 |

Không tìm thấy lựa chọn trùng nguyên văn hoặc ảnh nội bộ thiếu trong phạm vi audit. Metadata nghe báo 0 track thiếu; chưa kiểm tra tải toàn bộ tệp âm thanh từ host bên ngoài. 643 bản ghi có cờ cần rà soát, các cờ có thể trùng nhau. Các lựa chọn đánh số của câu nghe có thể hợp lệ khi nghe audio; chúng không bị loại chỉ vì định dạng. Đã cách ly 7 câu đọc có khóa đáp án nhưng lựa chọn là dãy số thay vì nội dung đáp án, để không tạo bằng chứng sai.

Năm tập nguồn là PDF dạng ảnh và các trang lấy mẫu không có lớp chữ dùng được. Đối chiếu trực quan một số trang đọc phát hiện vấn đề liên kết trang/ngày (PDF 52, các chỉ số trang 16, 18, 24, 30, 38, 40). Ví dụ trang in 17 là thông tin tuyển dụng, trang in 19 là thông tin căn hộ; nội dung và thứ tự ở các JSON r1d* cần được đối chiếu lại. r1d2 có năm phát biểu liên quan một bài chọn nhiều nhưng đã bị tách thành các câu có khóa riêng. Không tự sửa hoặc đánh lại ID khi chưa xác minh đáp án và liên kết đầy đủ. Không thể chứng nhận đã đối chiếu thủ công từng nội dung của 233 bài với PDF chỉ dựa vào kiểm tra cấu trúc và mẫu trực quan.

## 3. Kiểm chứng trước và sau

| Hạng mục | Trước | Sau |
|---|---|---|
| Unit tests | 207/207 | 212/212 |
| Playwright | 14/16 trong lần thử ban đầu (2 timeout) | 19/19, chạy tuần tự |
| Dữ liệu cấu trúc | 233 bài, 1.899 câu | Giữ nguyên số lượng; bổ sung audit ngữ nghĩa |
| Lịch ôn | Chủ yếu ghi lỗi | Ghi cả câu đúng và thẻ, phân biệt nguồn |
| Mobile | Tiêu đề/thống kê làm hành động tiếp theo nằm dưới màn hình đầu | Tiêu đề thu gọn, hành động chính trong màn hình đầu tại 390 px |
| Cache PWA | v43 | v44 |

Đo trên local HTTP bằng Chrome/Playwright, ba viewport mới, tính từ bắt đầu điều hướng đến lúc tiêu đề dashboard xuất hiện. Kết quả lần cuối: 625 ms (1440×900), 618 ms (768×1024), 604 ms (390×844); khoảng 2,29 MB transfer từ Resource Timing tại thời điểm đo; document width đúng viewport; không có pageerror. Đây là mẫu cục bộ, không phải số đo Core Web Vitals production và không đủ để kết luận tăng tốc so với baseline. Có kiểm tra axe mức serious/critical trên dashboard mobile. Ảnh minh chứng dưới thư mục `vfinal-qa/` được lấy từ test giao diện không có dữ liệu tài khoản thật.

## 4. Cổng chất lượng và giới hạn

| Cổng | Kết quả |
|---|---|
| Unit, validation cấu trúc, version PWA | PASS |
| Cú pháp JavaScript đã thay đổi và git diff --check | PASS |
| Playwright 19 luồng, gồm ôn thẻ, mini-test, giáo trình, lịch sử cũ, mascot, PWA, mobile/desktop, kiểm tra a11y đại diện | PASS cục bộ |
| npm audit toàn bộ dependency | 0 lỗ hổng được báo |
| Build, lint, typecheck | Không có các script tương ứng trong dự án JavaScript tĩnh. Không tuyên bố PASS những cổng không tồn tại |
| Đối chiếu ngữ nghĩa toàn bộ nguồn PDF | CHƯA ĐẠT xác minh toàn bộ; có danh sách cờ tái lập |
| Google OAuth thực, Supabase trên nhiều thiết bị, Gemini/voice và dịch vụ bên ngoài | CHƯA XÁC MINH production; test UI kiểm tra cổng bắt buộc, component checks gỡ cổng trong browser test riêng |
| Đo hiệu quả học sau 30/60/90 ngày | CHƯA CÓ dữ liệu nghiên cứu thực |
| Bảo toàn tuyệt đối dữ liệu trong mọi tình huống | Không chứng nhận: giới hạn localStorage, mất phiên cưỡng bức, đồng bộ đồng thời nhiều thiết bị vẫn cần thử với backend thật |

Không có thay đổi đến dữ liệu sách gốc, schema production, deployment, commit hoặc push. Cơ chế review nguồn cũ giữ bản ghi nhưng loại khỏi chỉ số đánh giá; khi làm lại bằng đáp án theo dữ liệu sách, lịch đánh giá được xây lại. Cần kiểm tra quy trình nguồn và dữ liệu người dùng thật trước khi phát hành.

## 5. Vận hành và bảo trì

Chạy `npm run check`, `npm run audit:content`, `npm run test:e2e -- --workers=1`, `npm audit`. Chạy web cục bộ bằng `python -m http.server 4173 --bind 127.0.0.1`, mở http://127.0.0.1:4173. Sau khi xác minh đầy đủ nguồn/production, làm theo [OPERATIONS.md](OPERATIONS.md), kiểm tra staging bằng tài khoản test và hai thiết bị; xác nhận việc ôn, thi, gia sư, voice, audio và đồng bộ. Cache v44 đã được đồng bộ, khi thay đổi tiếp dùng script bump-version. Không deploy trước khi quyết định chấp nhận các giới hạn trên.

Ưu tiên tiếp theo: đối chiếu nhóm 16 bài đọc lệch tiêu đề và 122 câu chưa có khóa hợp lệ với nguồn được cấp quyền; xác thực 478 đáp án AI trước khi đổi nguồn. Không đổi ID cũ nếu chưa có kế hoạch ánh xạ tiến độ. Dùng kiểm tra có bằng chứng ở từng lần cập nhật nội dung.
