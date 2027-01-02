# Kiểm chứng thiết bị thật — ma trận v67

> **Trạng thái hiện tại (2027-01-02, gồm v104–v114): chưa test thiết bị thật.** Môi trường triển khai v67 không có iPhone/Android/PC của người học hay tài khoản thật. Mọi ô dưới đây là **Chưa test thiết bị thật** cho tới khi có người chạy và ghi bằng chứng. Chromium headless + backend giả trong CI **không** thay thế ma trận này. Không điền số LCP/INP/CLS, retention hay độ phủ production khi chưa đo.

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
| 20 | Tổng kết phiên v104: mở “Đáp án vừa rồi (N)” → mới nhất trước, có chữ Đúng/Chưa đúng và đáp án đúng; quá 30 đáp án hoặc quá 6 lỗi thì ghi rõ đang hiện bao nhiêu; chạm dễ, không tràn ngang | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 21 | Câu luyện AI v105 (hai máy): lưu hơn 6 câu dài rồi đồng bộ → không câu nào tự mất ở máy nào; “Xóa câu này” ở máy A → máy B cũng mất và không sống lại | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 22 | Trò chuyện trực tiếp v106 + v113 (micro thật, phòng yên và phòng ồn; **sau khi deploy lại `mint-live-token`**): AI nói đúng chủ đề đã chọn, chỉ tiếng Nhật, có sửa câu sai; nói nhỏ vẫn vượt vạch, không mất âm đầu; vạch ở “Mức micro” nhích theo tiếng ồn; tiếng gõ không ngắt lời AI, loa ngoài không tự ngắt lời AI, nói chen thì AI dừng; nghe không rõ thì AI xin nói lại | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 23 | Thời gian v106: chỉnh đồng hồ một máy lệch 2 giờ, tạm gác một mục ở Sổ lỗi → máy kia thấy đúng hạn; khi chưa có migration v114: múi giờ Việt Nam thẻ chuỗi ghi ngày mới bắt đầu lúc 22:00, múi giờ Tokyo không có dòng này | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 24 | Giải thích soạn sẵn v107: trả lời đúng và sai câu đã kiểm chứng ở cả 5 kỹ năng, kể cả khi tắt mạng sau khi đã mở bài → giải thích hiện ngay, đúng câu, không dùng lượt AI (câu đơn giản trả lời đúng vẫn gọn) | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 25 | Rời bài thi thật v108: chạm tab khác, nút Back, vuốt cạnh để quay lại → hộp thoại “Rời bài thi thật?” và đồng hồ vẫn chạy; “Ở lại làm bài” giữ nguyên đáp án, vị trí cuộn, audio; “Rời bài thi” mới đi; chế độ Luyện không hỏi và đồng hồ dừng | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 26 | Bài thi đang dở v108: đóng hẳn app, khoá màn hình rồi mở lại → Hôm nay có thẻ với thời gian còn lại đúng, “Tiếp tục bài thi” về đúng bài; hết giờ thì chỉ còn “Mở để nộp bài”; tài khoản khác không thấy thẻ | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 27 | Hôm nay trên điện thoại v108: nút Bắt đầu/Tiếp tục thấy được không cần cuộn; xong phiên thì ghi “Đã xong phiên hôm nay” và có “Học thêm một phiên”; nút chuyển câu dính trên thanh tab, không che giải thích hay vạch Home; PC: bấm Tab lần đầu hiện “Bỏ qua tới nội dung chính” | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 28 | “Tôi chưa chắc” v108: bật trước khi chọn, trả lời đúng → báo sẽ ôn lại sớm, mục vào Sổ lỗi, không tính là sai; sau đồng bộ máy kia cũng thấy mục trong Sổ lỗi | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 29 | AI chỉ chạy khi hỏi v108: mở Gia sư khi chưa có hội thoại → không tự gửi; câu thiếu giải thích chỉ có nút hỏi, bấm mới trừ một lượt AI; “Hỏi gia sư về lỗi này” gửi ngay, đúng một lần | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 30 | Ví dụ và gợi ý gần đúng v109: luyện từ vựng/hán tự → câu ví dụ chỉ hiện sau khi trả lời; chọn nhầm từ gần giống → hiện “Gần đúng: bạn chọn … — đáp án là …”; tắt mạng mà chưa từng tải dữ liệu này thì chỉ không hiện, không báo lỗi | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 31 | Câu luyện AI có giải thích v109: tạo câu trong Gia sư rồi lưu → xem lại ở Sổ lỗi có sẵn giải thích, không tốn thêm lượt AI; luyện ngữ pháp dạng 接続 có giải thích sẵn, không tự gọi AI | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 32 | Đề thi thật v111 (chế độ Luyện, luyện theo dạng, màn kết quả): câu đã trả lời hiện ngay giải thích tiếng Việt, không tự gọi AI, không còn “Ghi chú:” thô; câu bỏ trống không lộ đáp án; chỗ chưa có giải thích chỉ có nút “Hỏi gia sư phân tích”; Thi thật không lộ gì trước khi nộp | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 33 | Bản v113: gia sư AI ở màn 360 px còn một hàng nút; cáo không che “Câu tiếp theo”; Ôn tập lúc hết câu có ngày ôn tới và “Luyện thêm”; mất mạng rồi có lại thì trang lỗi tự mở lại một lần; đọc tính giờ bấm nhầm thì không hiện tốc độ | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |
| 34 | Chuỗi ngày v114 (sau khi chạy migration), máy để múi giờ Việt Nam: học lúc 21:00 tối nay rồi 22:30 tối mai → chuỗi thêm 2 ngày; thẻ chuỗi không có dòng “ngày mới bắt đầu lúc …”; đổi múi giờ máy sang Tokyo → có dòng đó, chuỗi giữ nguyên | Chưa test | Chưa test | Chưa test | Chưa test | Chưa test |

## Việc production chỉ đọc (chưa làm ở v67 này)

- Độ phủ `explanation/referenceNote` trong `exam_content` theo phần thi.
- Phân bố câu sai theo kỹ năng/mondai từ dữ liệu đã có (tổng hợp, không dữ liệu cá nhân mới).
- Cả hai cần quy trình `docs/OPERATIONS.md` + quyền truy cập; môi trường này không truy cập dữ liệu production. Ghi số vào backlog khi có, kèm ngày và truy vấn.

## Nhật ký chạy ma trận

| Ngày | Thiết bị/OS/trình duyệt | Bản app | Kịch bản | Kết quả | Bằng chứng / lỗi |
|---|---|---|---|---|---|
| — | — | v67 (chưa deploy) | — | Chưa test thiết bị thật | Môi trường triển khai không có thiết bị/tài khoản thật |
| 2027-01-01 | — | v110 | 15–19 | Chưa test thiết bị thật | Chỉ test tự động/Chromium giả lập; không tuyên bố máy thật |
| 2027-01-02 | — | v104–v113 | 20–33 | Chưa test thiết bị thật | Chỉ có test tự động và Live API thật với giọng tổng hợp; chờ người chạy trên máy thật |
