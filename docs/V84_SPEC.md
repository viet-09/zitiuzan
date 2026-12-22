# V84 — Phiên học: một kế hoạch, và vài câu đề thật

## Vì sao

1. **Hai kế hoạch khác nhau.** Nút "Bắt đầu phiên học" ở Hôm nay dựng phiên không có các bước Từ vựng, Hán tự, Ngữ pháp, Nghe chép; chỉ trang `#/session` mới có. Người bấm nút chính không bao giờ gặp bốn bước đó.
2. **Đề thật nằm ngoài thói quen hằng ngày.** Luyện theo dạng (v80) phải tự vào tìm. Vài câu đề thật mỗi tuần ngay trong phiên học giúp quen dạng câu và biết sớm mình yếu ở đâu.

## Một kế hoạch

- `js/session-plan.js`: `todaysPlan()` là kế hoạch duy nhất, Hôm nay và `#/session` cùng dùng. Danh sách bước ở Hôm nay là đúng những bước sẽ học.
- Phần ghi chép và lập bước của Nghe chép tách sang `js/dictation-records.js` để màn hình đầu không phải tải bộ so sánh tiếng Nhật và bố cục sách (khoảng 80 KB).

## Bước "Đề thật"

- Một 問題 của một đề N2 thật (3–12 câu, 3–7 phút), chấm ngay từng câu, như ở Luyện theo dạng và dùng chung mã với nó. Kết quả vào cùng bản ghi `n2_exam_drill_v1`.
- **Dạng nào:** tám dạng đầu của 言語知識 (từ 漢字読み tới 文の組み立て). Dạng chưa làm lần nào đi trước, theo thứ tự trong đề. Sau đó là dạng yếu nhất ở hai bộ gần đây; mỗi ngày không gặp được cộng 5 điểm, nên không dạng nào bị bỏ quên.
- **Khi nào:** chọn theo mức cần, không chiếm lượt luân phiên của bốn bước kia (`withOptionalSteps`). Càng lâu chưa làm bộ nào thì càng cần; sau 4 ngày bằng một bước đầy từ đến hạn. Phiên được dọn chỗ cho bước này như cho bước đầu tiên.
- **Mô phỏng 60 ngày** (`tests/helpers/session-sim.mjs`): cho vào vòng luân phiên thì Nghe chép phải chờ 5 ngày thay vì 4; không dọn chỗ thì phiên 30 phút chỉ có 2 lần trong 54 ngày. Cách đã chọn: 11–17 lần, lâu nhất 6 ngày; bốn bước kia chờ như cũ; số bài mới học được giảm khoảng 3%.
- **Phiên 15 phút không có bước này:** nó đẩy mất bài mới (27 bài thay vì 35 sau 60 ngày mô phỏng).
- **Ai gặp:** người đã học xong 12 bài, hoặc đã từng thi thử hay luyện theo dạng. Kế hoạch lập lúc mất mạng không có bước này.
- Bỏ qua được như mọi bước. Không tải được câu hỏi thì có "Thử lại". Tải lại trang sau khi xong bộ thì không hỏi lại; tải lại giữa chừng thì làm lại bộ đó từ đầu, như ở Luyện theo dạng.
- Câu sai vào Sổ lỗi sai và lịch ôn như khi luyện theo dạng.

## Không làm

Đọc hiểu và 文章の文法 (dài hơn một bước 3–7 phút), nghe (chưa có mốc thời gian từng câu), chọn dạng bằng tay trong phiên học (đã có Luyện theo dạng), tăng số bước mỗi ngày.
