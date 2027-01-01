# v110 — Chuẩn bị: thống kê rõ hơn, offline chắc hơn, nghe/đọc sâu hơn, góp ý có trần

Trạng thái: **chuẩn bị local trên branch `prep/v110`, base v104**. Không bump
version, không release notes, không push/PR/issue/merge/deploy. Migration chỉ
chuẩn bị trong repo; coordinator quyết định áp dụng DB production. v109 dành
cho nội dung giải thích/câu ví dụ/near-miss; v110 làm các nhóm J–N dưới đây.

Người dùng ưu tiên: người học đã đăng nhập, đang học trên PC và điện thoại.
Không đổi công thức readiness/FSRS, chấm điểm, lịch ôn, điểm thi, đồng bộ học
tập hay quota AI. Không nới ngân sách core/toàn shell/CSS/first-screen.

## J — Thống kê và offline

1. Phần kỹ thuật của Thống kê (chẩn đoán học tập + hiệu chỉnh lịch ôn, gồm nút
   tải JSON) gấp trong `<details>` đóng mặc định, tiêu đề rõ ràng. Nội dung,
   số liệu và nút tải giữ nguyên khi mở; không xoá thông tin.
2. Đổi nhãn gây hiểu nhầm mà không đổi công thức:
   - Chỉ số tổng hợp readiness không còn gọi là “Độ chính xác”; gọi là chỉ số/
     mức sẵn sàng ước tính.
   - Tỉ lệ đúng thật (đúng/tổng câu) gọi là “Tỉ lệ đúng”.
   - Mọi giá trị, trọng số, ngưỡng và thứ tự tính giữ nguyên.
3. Thêm `offline.html` độc lập, không phụ thuộc module app, được precache trong
   core shell. Khi navigation mất mạng: ưu tiên `index.html` đã cache (app đã
   boot được thì dùng app, không tự reload); chỉ khi không có index mới hiện
   `offline.html`.
4. `offline.html` có nút thử lại và tự kiểm tra kết nối bằng một ping nhẹ
   (fetch cùng origin, không cache) trước khi reload; ping thất bại thì ở lại
   và báo rõ, không reload vòng lặp. Trang app đã boot không bị cơ chế này
   reload tự động.

## K — Nghe: một controller tải cả bài + highlight lời thoại

1. Bài nghe có một controller cấp bài: một nút tải mọi track của bài (kể cả
   audio giới thiệu nếu có trong bài) để nghe ngoại tuyến, tải tuần tự, bỏ qua
   track đã có, báo tiến độ `x/y`, tiếp tục khi một track lỗi và tổng kết số
   thành công/lỗi/dung lượng. Không tự tải khi mở bài; chỉ khi người học bấm.
   Nút tải/xoá từng track hiện có giữ nguyên.
2. Lời thoại highlight câu ước lượng đang phát:
   - Bounds từng câu đơn điệu tăng, không chồng lấn theo thứ tự câu, nằm trong
     `[0, duration]`; dùng timing đo được khi khớp duration, nếu không dùng
     tỉ lệ độ dài câu.
   - Mỗi bounds có độ tin cậy (`cao`/`vừa`/`thấp`) suy từ việc có timing đo
     được và mật độ chữ/giây có hợp lý hay không; UI nói rõ đây là ước lượng
     kèm độ tin cậy, không giả vờ là timestamp chính xác.
   - Fallback: chưa biết duration, câu rỗng hoặc dữ liệu hỏng thì không
     highlight, không lỗi; seek/lặp/chép câu giữ hành vi cũ. Không tự cuộn
     trang theo highlight (tránh giật khi đang đọc/tra từ).

## L — Giải thích kanji/từ vựng không lặp nghĩa

1. Kanji/vocab drills không truyền nghĩa của từ vào `explanation` nữa (nghĩa
   đã hiện ngay trên thẻ/feedback). Giải thích suy ra cho câu sách giữ nguyên
   bảo đảm v97 (câu đã kiểm chứng không chờ/tốn lượt AI); nhãn của nó là
   “Ghi nhớ”, và nội dung cộng thêm (cách nối, giải thích soạn sẵn, phân biệt
   đáp án đã chọn) dùng nhãn tương ứng ở mục 2.
2. Nhãn khối: có phân biệt đáp án đã chọn → “Phân biệt”; có nội dung ghi nhớ
   cộng thêm cho kanji/vocab → “Ghi nhớ”; các kỹ năng khác giữ nhãn “Vì sao?”.
   Không có nội dung cộng thêm thì không dựng khối rỗng/lặp nghĩa.
3. Giữ nguyên nút “Báo câu này” khi sai và nút hỏi gia sư thủ công ở drills;
   drills không tự gọi AI chỉ vì bỏ nghĩa khỏi explanation. Câu sách đơn giản
   trả lời sai mà chỉ có đáp án in vẫn theo quy tắc cũ (gia sư phân tích).
   Câu đơn giản trả lời đúng vẫn gọn, không khối giải thích.

## M — Đọc tính giờ cho đoạn đủ dài

1. Đoạn đọc đủ chắc chắn để tính giờ: ít nhất 300 ký tự Nhật không khoảng
   trắng sau khi bỏ furigana markup, không phải đoạn chú thích. Dữ liệu hiện
   tại có ít nhất 50 đoạn như vậy (kiểm bằng test trên dữ liệu sách thật).
2. Mỗi đoạn đủ điều kiện có nút “Đọc tính giờ”: bấm bắt đầu, đọc xong bấm
   dừng; hiện thời gian và tốc độ ký tự/phút. Chỉ trạng thái trên trang,
   không lưu, không đồng bộ.
3. Tuyệt đối không `recordReview`, không FSRS, không sổ lỗi, không điểm thi,
   không đánh dấu hoàn thành bài từ việc đọc tính giờ. Đoạn ngắn/chú thích
   không có nút để tránh số tốc độ gây hiểu nhầm.

## N — Trần góp ý 20/24 giờ + kiểm chứng

1. DB: mỗi tài khoản gửi tối đa 20 góp ý trong cửa sổ trượt 24 giờ. Trigger
   phía server đếm theo `user_id` và `created_at > now() - interval '24 hours'`
   (rolling, không phải ngày lịch), dùng index `(user_id, created_at desc)`,
   khoá theo người dùng để hai insert đồng thời không cùng vượt trần. Vượt
   trần raise lỗi có mã/thông điệp nhận diện được (`feedback_rate_limited`).
   Trần tổng 200 dòng/người hiện có giữ nguyên.
2. Migration mới + rollback chỉ gỡ trigger/function/index của trần 24 giờ
   (không xoá góp ý), schema mirror trong `supabase/schema.sql`,
   `scripts/verify-schema.mjs` kiểm tra trigger/function/index, DB test trên
   Postgres thật (khi có `SCHEMA_TEST_PG`) và test tĩnh khóa hợp đồng.
   Không áp production trong lượt chuẩn bị này.
3. Client: form góp ý nói rõ trần 20 góp ý/24 giờ; khi server từ chối vì trần,
   hiện thông báo riêng, giữ nguyên chữ đã gõ và bản nháp; lỗi mạng khác giữ
   thông báo cũ. Client cũ gặp trần vẫn giữ chữ (thông báo chung), không mất
   dữ liệu.
4. Chạy check/coverage và e2e liên quan kiểu CI (`CI=1`, Chromium của
   Playwright): text-size v89, voice, notices/bell, offline, listening,
   stats/features. Ghi kết quả thật; không tuyên bố đã test máy thật.
   `docs/DEVICE_VERIFICATION.md` cập nhật các kịch bản v110 còn chưa test
   trên thiết bị thật.

## Ngoài phạm vi

- Nội dung giải thích/câu ví dụ/near-miss của v109; bump version/release
  notes; push/PR/issue/merge/deploy; áp migration production; đổi FSRS/
  readiness formula; timestamp lời thoại chính xác; lưu lịch sử đọc tính giờ;
  tự tải audio; xoá góp ý cũ.

## Tương thích / rollback

- Web cũ bỏ qua `offline.html` và markup mới; dữ liệu học không đổi dạng.
- Rollback web: revert các commit chuẩn bị v110 (khi phát hành thật mới bump
  version theo quy trình). Rollback DB: chạy rollback của migration trần góp
  ý; góp ý đã nhận giữ nguyên.
- Nếu migration chưa áp mà web mới đã lên: form vẫn gửi được như cũ, chỉ
  chưa có trần server; copy trần là cam kết sản phẩm nên coordinator nên áp
  migration trước hoặc cùng lúc phát hành web.

## Nghiệm thu

- Test đỏ trước cho từng nhóm J–N, sau đó code tối thiểu.
- `npm run check`, `npm run test:coverage` xanh; ngân sách không nới.
- E2E liên quan kiểu CI ghi rõ số đạt/không chạy được và lý do.
- Backlog ghi mục chuẩn bị v110, không ghi như đã phát hành.
