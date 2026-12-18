# 日本語総まとめ N2 — Báo cáo VFinal

## Kết luận ngày 15/12/2026 (JST)

**Đủ điều kiện tích hợp mã trên main. Chưa đủ căn cứ duyệt toàn bộ hệ thống cho production.** Giữ v45. Mốc đối chiếu là [1c0b3dc](https://github.com/viet-09/zitiuzan/commit/1c0b3dc4249b050b075651b359adeadf2327cdad). Git, website, Edge Function và kho đề là bốn trạng thái riêng. Push mã không áp dụng bản sửa khóa đề riêng hoặc triển khai Edge Function.

### Người học quay lại

Kiểm tra trên [ứng dụng thật](https://zitiuzan.vercel.app) với phiên đã đăng nhập cho thấy tiến độ bài học và lịch sử thi vẫn còn, nhưng các lượt ôn cũ bị lưu trữ riêng. Kế hoạch có thể bỏ qua Đọc và Nghe. Một lượt thi cũ có 42 câu bỏ trống từng được tính đúng. Đây là quan sát trên mẫu đã kiểm tra, không phải thống kê toàn bộ người dùng.

| Dữ liệu rà soát ở chế độ chỉ đọc | Cách xử lý |
|---|---|
| 45/71 bản ghi khớp | Đối chiếu bài, câu hỏi, lựa chọn theo thứ tự, đáp án in, lần trả lời cuối, bộ đếm và thời điểm. Dùng để tính lịch ôn và độ chính xác trên máy. |
| 5/71 bản ghi đổi khóa | Đưa vào lịch làm lại, chưa ghi nhận lượt đúng hay sai. |
| 21/71 bản ghi thiếu căn cứ | Giữ trong lịch sử. Không tự cấp kiến thức đã đạt. |

Quá trình nhận diện chạy khi đọc dữ liệu. Chỉ khi người học trả lời lại mới lưu kết quả mới cho mục khôi phục. Không chấm lại bài thi đã nộp. Bộ thử [lịch sử](../tests/historical-learning.test.mjs) và [phiên học](../tests/e2e/returning.spec.mjs) dùng dữ liệu giả để tái hiện. Không đưa hồ sơ thật vào Git. Các tổng số trên đòi hỏi quyền đọc bản dữ liệu gốc để đếm lại.

- Độ chính xác lấy câu trả lời gần nhất trên từng mục đã xác minh và câu thi đã trả lời. Phần ngôn ngữ gộp được thống kê riêng. Thẻ tự đánh giá vẫn đến hạn ôn nhưng không làm tăng số mục đã kiểm tra. Bỏ lượt thi có điểm sai do câu bỏ trống khỏi xu hướng. Giữ điểm gốc và hiển thị cảnh báo.
- Đọc và Nghe ít mẫu được ưu tiên trong kế hoạch và phiên học, có xét ưu tiên thủ công và thời lượng. Mở lại bài có đoạn đọc, âm thanh, sắp xếp và chọn nhiều. Độ tin cậy là quy tắc thực hành dựa trên độ phủ, chưa hiệu chuẩn theo điểm JLPT.
- Gia sư nhận tình trạng thiếu mẫu và lỗi đã ghi nhận. Tránh gợi ý sai khi thiếu đáp án và xử lý chú âm bị cắt. Đồng bộ chậm không được khởi động lại bài đang làm. Đề trùng mã bị chặn trước khi làm, lỗi tải lại vẫn giữ thời hạn và lựa chọn đã lưu.

### Phạm vi đã kiểm tra

| Phép kiểm tra | Kết quả và giới hạn |
|---|---|
| `npm run check` và `npm audit` | 285 kiểm thử đạt, không bỏ qua. 97/97 tệp qua kiểm tra cú pháp. 233 bài, 1.974 câu, 0 cảnh báo cấu trúc. npm không báo lỗ hổng phụ thuộc (không đổi phụ thuộc từ lần chạy audit trước). |
| `npm run audit:content` | 1.811 câu có nguồn khóa sách. 160 câu Ngữ pháp 7日目 thiếu tập 別冊 đúng ấn bản. Phản hồi trung tính và không cộng vào năng lực. |
| [Rà đề thi và SHA-256](EXAM_SOURCE_AUDIT.md) | 2.225/3.199 câu đã đối chiếu. 94 chỉ số đáp án đã sửa trong 12 bản riêng. Còn 974 câu chưa đối chiếu, một mâu thuẫn nguồn, bốn đề thiếu lựa chọn và 16 câu có lựa chọn trùng. SQL chạy thành công trên bản sao PostgreSQL, thử chạy lại và hoàn tác khi dữ liệu khác. Chưa ghi vào Supabase. |
| `npm run test:e2e` | Chrome cục bộ một worker đạt 23/23. Chạy lại với CI=1 và Chromium Headless Shell 1234 trên Windows, ba worker đạt 23/23. Có bài học, viết tay, ôn, phiên học, thi, gia sư, giao diện thoại, trợ năng và mở lại ngoại tuyến sau khi đã tải. SDK Supabase thật với phản hồi mô phỏng cho tài khoản quay lại. Không dựa vào JSON đề riêng trong CI. |
| Kiểm tra trực quan | [1440 px](vfinal-qa/returning-1440.png), [768 px](vfinal-qa/returning-768.png), [375 px](vfinal-qa/returning-375.png). Đã chỉnh tiêu đề, vị trí linh vật, tên bài dài và dấu mở rộng. Không thấy tràn ngang trong các khung đã thử. |
| Tốc độ cục bộ | Trong một lượt Chrome, tiêu đề hiện sau 978/1.004/1.462 ms ở 1440/768/390 px. Dòng `VFINAL_LOCAL_METRICS` trong bài thử responsive ghi thời gian, tài nguyên và kích thước. Đây là mẫu trên máy phát triển, chưa đo Core Web Vitals thực địa. |
| [Đánh giá AI](../data/ai-eval/last-run.json) | Gọi trực tiếp Gemini, 11 ca, trung vị 2.819 ms. Ban đầu 10/11 qua quy tắc. Chấm lại riêng câu đọc trên phản hồi đầy đủ sau khi bỏ yêu cầu dấu 。 cuối đáp án, đạt 11/11. Các ca khác giữ kết quả cũ vì chỉ lưu trích đoạn. Có một ca 79.525 ms trước khi bổ sung giới hạn 30 giây mỗi lần gọi cho công cụ đánh giá. Chưa đánh giá chuyên môn toàn bộ phản hồi. |
| Âm thanh và thoại | Yêu cầu lấy một phần dữ liệu thành công trên 116 URL bài học và 31 URL đề. Đã kết nối Gemini Live trực tiếp và nhận PCM. Chưa nghe kiểm tra từng tệp, chưa xác nhận micro thật hoặc luồng cấp token từ ứng dụng. |
| Máy chủ | Ngày 15/12, truy vấn chỉ đọc xác nhận RLS bật trên learning_progress, learning_reviews, user_profiles, exam_attempts và exam_content. Bảng đề có 0 chính sách phía client. Bốn hàm exam-fetch v30, exam-review v32, gemini-proxy v36 và mint-live-token v35 ở trạng thái ACTIVE, bật verify_jwt. Chưa kiểm thử quyền chéo hai tài khoản thật. |

### Các điều kiện còn mở

1. Xác nhận thu hồi khóa Gemini từng lộ trong lịch sử Git. Khóa hiện hành khác khóa cũ, chưa có bằng chứng khóa cũ đã bị vô hiệu hóa.
2. Hoàn tất đối chiếu với nguồn được phép. Triển khai riêng thay đổi `exam-review` và áp dụng bản sửa đề đã kiểm tra sau khi xác nhận dữ liệu máy chủ còn khớp. Không ghi đè toàn bộ bảng.
3. Kiểm tra OAuth mới, đồng bộ hai thiết bị, AI qua proxy, micro và cài PWA trên điện thoại thật. Kiểm tra chấm bài sau cập nhật máy chủ. Trình duyệt giả lập và mock chưa xác nhận các luồng này.
4. Đã rà soát thay đổi, kiểm thử hồi quy và đối chiếu ứng dụng trực tiếp. Phiên phản biện độc lập cuối bị ngắt trước khi trả kết luận, chưa có phê duyệt độc lập.

<details>
<summary>Báo cáo lịch sử của bản đã triển khai ngày 14/12/2026. Các số liệu và quyết định dưới đây thuộc đợt trước.</summary>

Ngày kiểm tra: 14/12/2026 (JST). Nhánh `main`, cache PWA `n2-journal-v45`.

- Ngày 14/12/2026 đã phát hành lên production theo yêu cầu của chủ dự án, gồm web app (`main`, cache v45) và 5 Edge Function:
  - `mint-live-token` v35;
  - `exam-review-explain` v27;
  - `lesson-review-quiz` v12;
  - `exam-review` v32;
  - `gemini-proxy` v36.

  Mỗi hàm khởi động đúng và trả 401 khi không có phiên đăng nhập.
- Việc phát hành không đóng các cổng FAIL/BLOCKED ở mục 8.

## 0. Quyết định phát hành

**Đã phát hành theo quyết định của chủ dự án (14/12/2026).** Khuyến nghị ban đầu là chưa phát hành. Các việc dưới đây vẫn cần làm để đóng các cổng còn mở:

1. Thu hồi và thay khóa Gemini từng bị lộ trong lịch sử git công khai (mục 6, C1). Việc này chủ tài khoản phải làm trên Google AI Studio.
2. Thử trên production bằng tài khoản test: Google OAuth thật, hai tài khoản trên một máy, hai thiết bị, gia sư AI và luyện nói trực tuyến, thi thử.
3. Có tập đáp án 別冊 của sách Ngữ pháp để xác minh 160 câu 7日目 còn lại.

## 1. Thay đổi so với RC v44

| Hạng mục | v44 | VFinal |
|---|---|---|
| Đáp án lấy từ sách in | 1.899 câu, trong đó 478 đáp án do AI suy luận và 122 câu không chấm được (hai nhóm có thể giao nhau) | 1.814/1.974 câu có khóa in trong sách và số trang PDF; 0 đáp án AI; 160 câu chưa có khóa (thiếu 別冊) |
| Dạng câu hỏi | Chỉ chọn một | Thêm 並べ替え (sắp xếp), chọn nhiều đáp án, câu viết (hiện đáp án, không tự chấm), ○/× kèm câu sửa in trong sách |
| Bài đọc | 16 bài lệch ngày, 7 câu bị cách ly | Dựng lại theo thứ tự sách; 0 lệch ngày, 0 câu chỉ có lựa chọn số |
| Học hằng ngày | Nút chỉ mở một bài | Một nút chạy cả phiên: khởi động → ôn đến hạn (lỗi sai trước) → thẻ nhớ → bài mới → tổng kết |
| Người mới | Dashboard đầy số 0 | Kiểm tra đầu vào 12 câu; ẩn chỉ số chưa đo; kỹ năng chưa có dữ liệu ghi "Chưa có câu trả lời" |
| Desktop | Header khoảng 230px, cùng bố cục với mobile | Header 115px, thanh mục lục bên trái từ 1100px, hai cột (phiên học, năng lực) |
| Mobile | Cáo đứng đè thanh điều hướng và nội dung | Cáo nép ở mép trái phía trên thanh điều hướng; chạm vào thì Cáo ra cùng bảng nhiệm vụ; ẩn ở trang gia sư/luyện nói |
| Gia sư AI | Nhận JSON thô, cắt ở 10.000 ký tự | Câu hỏi, lựa chọn, câu đã chọn, đáp án và nguồn diễn đạt bằng tiếng Việt; ngữ cảnh 16.000 ký tự; có bộ đánh giá tái lập |
| Bảo mật | — | Cô lập dữ liệu giữa các tài khoản trên cùng máy; hạn mức AI cho 3 hàm còn thiếu; thông báo hết phiên rõ ràng |
| Kiểm thử | 212 unit, 19 E2E | 245 unit, 20 E2E, kiểm tra cú pháp 91 tệp JS, đối chiếu bằng chứng nguồn |

## 2. Xác minh giáo trình

**Phương pháp.** Mọi khóa đáp án được đọc từ bản scan sách Somatome N2 (5 tập, bản của người học, không đưa vào repo). Bằng chứng nằm ở `data/book/verification/`: 1.985 mục, mỗi mục ghi số trang PDF và đáp án in. `scripts/apply-source-verification.mjs` áp bằng chứng vào dữ liệu. `tests/source-verification.test.mjs` báo lỗi nếu có khóa không còn khớp trang nguồn. Quy tắc chi tiết ở `data/book/verification/README.md`, trong đó có quy tắc không thêm khóa nào không in trong sách.

| Kỹ năng | Bài | Câu | Khóa từ sách | Chưa có khóa | Dạng đặc biệt |
|---|---:|---:|---:|---:|---:|
| Hán tự | 56 | 574 | 574 | 0 | 0 |
| Từ vựng | 56 | 581 | 581 | 0 | 0 |
| Ngữ pháp | 56 | 526 | 366 | 160 | 72 |
| Đọc hiểu | 42 | 138 | 138 | 0 | 34 |
| Nghe hiểu | 23 | 155 | 155 | 0 | 3 |
| **Tổng** | **233** | **1.974** | **1.814** | **160** | **109** |

- Số câu tăng từ 1.899 lên 1.974 vì hai lý do. Câu có nhiều chỗ trống được tách thành một câu cho mỗi chỗ trống, như sách in. Các câu nghe bị thiếu được bổ sung từ sách. ID 233 bài giữ nguyên.
- `npm run audit:content` hiện gắn cờ 160 bản ghi (v44: 643). Đó đúng là 160 câu 7日目 実戦 của sách Ngữ pháp. Sách ghi 答えは別冊, và tập 別冊 không có trong bản scan. Các câu này giữ nhãn `unverified`: ứng dụng chỉ hiện đáp án lưu sẵn như gợi ý tham khảo, và không tính vào chỉ số năng lực.
- **Bảo toàn tiến độ.** `js/review-migrations.js` ánh xạ 432 khóa ôn tập. Lệnh này chạy khi khởi động và sau mỗi lần kéo dữ liệu từ cloud.
  - 136 bản ghi chuyển sang câu đã sửa. Nếu bản ghi được chấm theo khóa cũ sai, nó được đặt lại thành "đến hạn ngay".
  - 296 bản ghi được giữ trong lịch sử nhưng loại khỏi chỉ số, trừ khi đã khớp phiên bản mới.
  - Không người học nào giữ tiến độ có được nhờ một khóa sai.
- **Âm thanh.** 147/147 tệp phản hồi HTTP 200: 116 track bài nghe và 31 đề thi.
- **Phần chưa xác minh trong đợt này:**
  - Phần giải nghĩa: nghĩa tiếng Anh lấy nguyên văn từ sách; tiếng Việt do AI tạo khi bấm, đã gắn nhãn và chưa được giáo viên duyệt.
  - Furigana của toàn bộ văn bản.
  - Đồng bộ thời gian giữa audio và transcript.
  - Khóa đáp án của 31 đề thi thử. 22 đề (2010-07 → 2021-07) có nguồn đáp án trên máy, trong thư mục `N2/`: 2 tệp .doc, 19 PDF scan không có lớp chữ và 4 ảnh chụp. Cần đọc khoảng 250 trang scan, chưa làm trong đợt này. 9 đề (2021-12 → 2025-12) không có nguồn đáp án trên máy.

## 3. Phiên học, lộ trình và lịch ôn

- **Bắt đầu phiên học:** một luồng liên tục, gồm các bước sau.
  - Khởi động bằng mục đã biết.
  - Ôn mục đến hạn, lỗi sai trước. Câu sắp xếp, chọn nhiều và câu viết (109 câu) hiện đúng dạng như trong bài, kèm hội thoại hoặc audio của câu.
  - Thẻ nhớ đến hạn.
  - Bài đọc/nghe có mục đến hạn.
  - Bài mới theo kế hoạch: nội dung, luyện tập có khóa từ sách, thẻ nhớ.
  - Tổng kết: đã học gì, cần sửa gì, ngày mai ôn gì.

  Các bước chỉ lấy từ dữ liệu thật của người học và giáo trình, không thêm cho đủ.
- **Kiểm tra đầu vào** gồm 12 câu có khóa in trong sách, lấy từ tuần 2/4/6/8 của Hán tự, Từ vựng và Ngữ pháp. Kết quả chỉ dời điểm bắt đầu của kế hoạch; bài được bỏ qua không bao giờ bị đánh dấu là đã học.
- **Lịch ôn:**
  - Đúng thì khoảng cách nhân 2,2, tối đa 60 ngày.
  - Sai thì quay lại ôn.
  - Trả lời đúng khi chưa đến hạn không kéo dài khoảng cách.
  - Hạn ôn tính theo ngày địa phương.

  Đây là thuật toán khoảng cách đơn giản, **không phải FSRS**, và chưa được hiệu chỉnh bằng dữ liệu học thật.
- **Giới hạn đã biết:**
  - Kết quả kiểm tra đầu vào lưu trên thiết bị, chưa đồng bộ giữa thiết bị.
  - Kiểm tra đầu vào chỉ ước lượng thô cho 3 kỹ năng; Đọc và Nghe chưa được đánh giá.

## 4. Giao diện

Giữ nguyên bản sắc: nền giấy kem, chữ đen/đỏ, phong cách sổ học tiếng Nhật, Cáo pixel.

- **Desktop (≥1100px):**
  - Header gọn, khoảng 115px (v44: khoảng 230px).
  - Thanh 目次 · Mục lục cố định bên trái.
  - Dashboard hai cột: thẻ phiên học, kiểm tra đầu vào và kế hoạch bên trái; năng lực và ngày thi bên phải.
  - Đáy nút "Bắt đầu phiên học" ở y=323px trên màn 1440×900.
  - Bảng theo dõi bài thi không còn đè câu hỏi hay header. Đã đo ở 1100, 1200, 1280, 1500 và 1920px; E2E kiểm tra ở 1200px.
- **Tablet (768px):** một cột, không tràn ngang.
- **Mobile (390px):**
  - Tiêu đề một dòng, header 97px; nút bắt đầu nằm trong màn hình đầu.
  - Cáo nép 40% ra ngoài mép trái phía trên thanh điều hướng và không đi dạo đè nội dung. Chạm vào thì Cáo ra cùng bảng nhiệm vụ; đóng thì quay lại mép.
  - Trang gia sư/luyện nói ẩn Cáo để không che ô nhập; thanh công cụ gia sư nằm trên một hàng.
  - Nút hồ sơ dùng chung kiểu nút của ứng dụng.
- **Sửa thêm:**
  - Tiêu đề bài trong bảng nhiệm vụ của Cáo trước đây hiện mã furigana thô; nay hiển thị đúng.
  - Hàng thống kê toàn số 0 được ẩn với người mới.
  - Hết phiên đăng nhập (HTTP 401) hiện thông báo tiếng Việt rõ ràng ở gia sư, thi thử và luyện nói.

| Đo cục bộ (3 lần, Chrome) | 1440×900 | 768×1024 | 390×844 |
|---|---|---|---|
| Từ điều hướng đến tiêu đề dashboard | 546–820 ms | 601–645 ms | 594–795 ms |
| Chiều cao header | 115px | 115px | 97px |
| Tràn ngang / lỗi trang | 0 / 0 | 0 / 0 | 0 / 0 |

Đây là số đo trên máy cục bộ (khoảng 2,3 MB tải về), không phải Core Web Vitals production.

Ảnh trước/sau trong `vfinal-qa/` được chụp với người học mới, không có dữ liệu tài khoản thật:
- v44: `v44-dashboard-1440.png`, `v44-dashboard-390.png`;
- VFinal: `vfinal-dashboard-1440.png`, `vfinal-dashboard-390.png`, `vfinal-exam-1200.png`, `vfinal-tutor-390.png`.

## 5. Gia sư AI

- **Prompt:**
  - Câu cần giải thích được diễn đạt bằng tiếng Việt: đề, các lựa chọn, câu người học chọn, đáp án và nguồn ("đáp án in trong sách" hoặc "gợi ý tham khảo — sách không in đáp án").
  - Nhãn nội bộ (`book-key`, `unverified`…) không còn lọt vào câu trả lời.
  - Câu chưa xác minh buộc phải nói rõ là gợi ý tham khảo.
  - Ngữ cảnh bài tăng từ 10.000 lên 16.000 ký tự. Trước đây bài l5d1 bị cắt mất 19 câu cuối; nay mọi bài vừa giới hạn, có test kiểm tra.
- **Bộ đánh giá:**
  - `data/ai-eval/tutor-cases.json` gồm 11 tình huống: 5 kỹ năng, 4 dạng câu, câu chưa xác minh, câu cuối của bài dài nhất, và trò chuyện tự do.
  - `tests/tutor-eval.test.mjs` kiểm tra offline trong `npm test`.
  - `node scripts/eval-tutor.mjs [--model …]` gọi Gemini thật; khóa đọc trong tiến trình, không in ra.
- **Kết quả** (`data/ai-eval/last-run.json`, model `gemini-3.5-flash-lite`, model dự phòng cuối trong chuỗi production):
  - 11/11 đạt; độ trễ trung vị 2,0 giây.
  - 24.159 token vào và 4.802 token ra cho 11 lượt, tức khoảng 2.200 token vào và 440 token ra mỗi lượt.
  - Các vòng chạy trước phát hiện và đã sửa: lặp lại nhãn nội bộ, ngoặc furigana lồng nhau, chép lại JSON thô.
- **Giới hạn:**
  - Chấm điểm bằng quy tắc: có tiếng Việt, có tiếng Nhật, nêu đúng đáp án, rào đón khi chưa xác minh, không tự nhận "đáp án chính thức", ngoặc furigana cân bằng. Cách chấm này không thay được giáo viên đánh giá chất lượng sư phạm.
  - Chưa chạy với model mặc định `gemini-3.7-flash`, để tránh tiêu hạn mức miễn phí dùng chung trong ngày.
  - Chưa thử đường Edge Function với phiên đăng nhập thật, và chưa thử luyện nói (Live API).

## 6. Bảo mật và kỹ thuật

**Đã sửa (cục bộ):**

| Vấn đề | Cách sửa |
|---|---|
| Dữ liệu người học trước có thể chuyển sang tài khoản sau trên cùng máy, kể cả qua lần chuyển hướng đăng nhập Google (H1) | `claimUserScopedStorage` ghi chủ sở hữu dữ liệu; tài khoản khác đăng nhập thì dữ liệu cũ bị xóa (`js/account-storage.js`, `js/app.js`) |
| 3 hàm gọi Gemini không trừ hạn mức ngày (H2) | `exam-review-explain`, `lesson-review-quiz`, `mint-live-token` trừ lượt qua `consume_ai_calls` trước khi gọi Gemini và từ chối khi lỗi. Đã deploy 14/12/2026; mỗi hàm khởi động đúng và trả 401 khi không có phiên đăng nhập |
| Service worker không lưu được module tải lúc chạy, nên mở lại khi offline bị hỏng | Clone response trước khi trả về; cache lên 67 mục; E2E mở lại offline trên iPhone đạt |
| Máy chủ dev từ chối kết nối khi tải nhiều module cùng lúc | Backlog 128, HTTP/1.1 |
| Không có kiểm tra cú pháp cho module chỉ chạy trên trình duyệt | `npm run check:syntax` (91 tệp), nằm trong `npm run check` |

**Kết quả review bảo mật (đọc mã, không chạm production):**

- **Đạt:** RLS và policy, hàm SECURITY DEFINER, xác thực ở Edge Function.
- **Nghiêm trọng (C1):** khóa Gemini từng nằm trong lịch sử git của repo công khai (commit `ff33826` thêm vào, `748ac46` xóa đi).
  - Phải thu hồi và thay khóa. Viết lại lịch sử chỉ là tùy chọn, vì các bản fork và cache vẫn giữ bản cũ.
- **Trung bình, chưa sửa, cần chủ dự án quyết định:**
  - M1: nộp một bài thi là lộ toàn bộ đáp án đề.
  - M2: bộ câu hỏi ôn AI dùng chung có thể bị đầu độc qua `existing_prompts` do client gửi.
  - M3: bảng xếp hạng hiển thị `user_id` và họ tên Google, không có tùy chọn ẩn.
  - M4: dữ liệu sách và audio có bản quyền đang công khai, cùng các tệp bằng chứng chép khóa đáp án từ sách.
- **Thấp:**
  - Khóa Gemini gửi trong query `?key=` nên có thể vào log.
  - Một số cột văn bản không giới hạn độ dài.
  - INSERT `user_profiles` cho phép đặt các trường do server quản lý.
  - Sổ hạn mức trong `gemini-proxy` cho qua khi lỗi.
  - `.vercel/project.json` và `.claude/settings.json` được commit.
- **Cấu hình production:** `LESSON_CORPUS_BASE_URL` chưa được đặt. Bộ câu ôn AI mới vì vậy chỉ trả cho người yêu cầu, không lưu vào bảng dùng chung; các bộ đã lưu trước đó vẫn dùng được.
- **Rủi ro còn lại đã chấp nhận:**
  - Máy cài bản cũ chưa có chủ sở hữu, nên tài khoản đầu tiên đăng nhập sau cập nhật nhận dữ liệu cục bộ. Xóa đi thì mọi người dùng sẽ mất lịch sử gia sư chỉ lưu cục bộ.
  - Sau chuyển hướng OAuth, dữ liệu cũ có thể hiện thoáng qua trước khi bị xóa.
  - Hàng đợi offline chưa gửi của tài khoản trước bị bỏ khi tài khoản khác đăng nhập, vì không thể gửi thiếu phiên của tài khoản đó.

## 7. Kết quả kiểm thử

| Kiểm tra | Kết quả |
|---|---|
| `npm test` | 285/285 |
| `npm run check:syntax` | 97/97 tệp |
| `npm run validate:data` | PASS: 20 JSON, 233 bài, 1.974 câu, 0 cảnh báo |
| `npm run check:version` | PASS: v46 |
| Playwright `--workers=1` | 32/32 (chạy cục bộ, sau mọi thay đổi) |
| Audit giáo trình | 160 cờ, đều là câu thiếu 別冊 |
| Audio | 147/147 HTTP 200 |
| Đánh giá gia sư AI | 11/11 (`gemini-3.5-flash-lite`) |
| Review độc lập bản diff | 2 lỗi HIGH về bố cục (Cáo bị thanh mục lục che, bảng theo dõi thi đè câu hỏi) và 2 lỗi LOW đã sửa, có E2E; 2 điểm MEDIUM ghi nhận ở mục 6 |

## 8. Cổng chất lượng

| Cổng | Kết quả | Bằng chứng / lý do |
|---|---|---|
| Khóa đáp án theo sách, có nguồn | PASS cho 1.811 câu | Bằng chứng trang PDF và test đối chiếu |
| 160 câu Ngữ pháp 7日目 | BLOCKED | Thiếu tập 別冊 |
| Khóa đáp án 22 đề có nguồn trên máy (2010-07 → 2021-07) | FAIL (chưa đối chiếu) | Nguồn là bản scan; chưa đọc trong đợt này |
| Khóa đáp án 9 đề 2021-12 → 2025-12 | BLOCKED | Không có nguồn đáp án trên máy |
| Luồng học chính (bài, ôn, phiên học, kiểm tra đầu vào, thi thử, gia sư) | PASS cục bộ | 20 E2E |
| Lịch ôn và chỉ số năng lực | PASS về hành vi | Unit test; chỉ dùng bằng chứng từ khóa in trong sách; không phải FSRS; hiệu quả học chưa đo |
| Giao diện desktop/mobile | PASS cục bộ | Ảnh 1440/1200/768/390, E2E hình học |
| Gia sư AI và fallback | PASS trên bộ đánh giá | 11/11 với model dự phòng |
| AI trên production (model mặc định, Edge Function, luyện nói) | BLOCKED | Cần phiên đăng nhập thật và hạn mức |
| Xác thực, cô lập dữ liệu phía client | PASS | Unit test chuyển tài khoản |
| RLS production, verify_jwt, cấu hình auth | BLOCKED | Mới đọc `schema.sql`; chưa so với production |
| Hai tài khoản / hai thiết bị thật | BLOCKED | Cần tài khoản test trên production |
| Đồng bộ và khôi phục offline | PASS cục bộ | E2E mở lại offline, test hàng đợi |
| Chấm điểm JLPT (điểm thô, điểm chuẩn hóa, ngưỡng N2) | PASS về logic | Unit test |
| Bí mật / khóa API | FAIL | Khóa cũ trong lịch sử git chưa được thu hồi (người dùng xác nhận) |
| Hạn mức AI và bản sửa bảo mật tháng 10 trên production | PASS | 5 hàm đã deploy ngày 14/12/2026 và khởi động đúng; chưa thử với phiên đăng nhập thật |
| Hiệu năng | PASS cục bộ / BLOCKED production | Chưa đo Core Web Vitals trên production |
| Truy cập (a11y) | PASS ở phần đã kiểm tra | axe trên dashboard mobile; chưa audit toàn bộ |
| Chống hồi quy | PASS | 245 unit, 20 E2E, kiểm tra cú pháp, version, dữ liệu |
| Migration và bảo toàn dữ liệu | PASS (test) / BLOCKED (dữ liệu thật) | Unit test ánh xạ 432 khóa |

## 9. Vận hành

- Kiểm tra trước khi commit: `npm run check`, `npm run audit:content`, `npx playwright test --workers=1`.
- Đánh giá gia sư: `node scripts/eval-tutor.mjs` (mặc định flash-lite, khoảng 11 lượt gọi).
- Chạy cục bộ: `python scripts/dev-server.py 4173`, rồi mở http://127.0.0.1:4173.
- Thay nội dung hoặc mã phía client thì tăng version bằng `node scripts/bump-version.mjs <n>`.
- Lần deploy sau: theo [OPERATIONS.md](OPERATIONS.md). Chỉ deploy riêng các Edge Function đã thay đổi; `npm run deploy:supabase` còn ghi đè secret `GEMINI_API_KEY` bằng giá trị trong `.env.local`.

</details>
