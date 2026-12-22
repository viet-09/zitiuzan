# v80 — Luyện theo dạng từ đề thật

Chủ dự án (2026-12-22): "tiếp tục đề xuất tính năng và phát triển tiếp", rồi "update liên tục tới v90".

## Vì sao

Phần lớn phiên học rất ngắn, còn thi thử đòi 155 phút nên gần như không ai làm (3 lượt trên production). Trong khi đó máy chủ có 31 đề thật với 2.268 câu 言語知識・読解. v80 chia chúng thành các bộ 2–12 câu, làm trong vài phút và chấm ngay từng câu.

## Phạm vi

1. **`#/exam/drill`**: 14 dạng câu hỏi (問題1–14), chia ba nhóm 文字・語彙, 文法, 読解. Mỗi dạng ghi số bộ đã làm và tỉ lệ đúng.
2. **`#/exam/drill/<dạng>`**: một bộ là một 問題 của một đề. Chọn đáp án là chấm ngay; sai thì thấy đáp án đúng và có nút hỏi gia sư. Hết bộ: số câu đúng, thời gian đã dùng so với thời gian gợi ý, nút "Bộ tiếp theo", và bài luyện cùng dạng trong sách.
3. **Thứ tự bộ:** đề cũ nhất chưa làm trước, để dành đề mới cho thi thử. Hết đề mới thì quay lại bộ làm lâu nhất.
4. **Lối vào:** trang Thi thử, trang Ôn tập, và "Luyện dạng này" / "Nên luyện tiếp" ở kết quả thi.
5. **Câu sai thành thẻ ôn** (Sổ lỗi sai, FSRS) với các dạng chữ, từ vựng, ngữ pháp. Đọc hiểu và 文章の文法 thì không, vì thẻ không có đoạn văn sẽ không trả lời được. Câu đúng chỉ cập nhật thẻ đã có.
6. **Đoạn ngắn và đoạn vừa (問題10, 11):** câu hỏi nằm ngay dưới đoạn văn của nó, ở cả Thi thử lẫn Luyện theo dạng. Trước đây mọi đoạn đứng trước rồi mới tới mọi câu hỏi, phải cuộn qua lại.
7. **Sửa lỗi tên dạng:** `numberingEra` tưởng bốn đề (2014-07, 2017-12, 2019-07, 2023-12) đánh số kiểu mới vì 問題9 của chúng được xếp vào 読解, nên từ 問題3 trở đi tên dạng và link luyện ở trang kết quả đều lệch. Đối chiếu cả 31 đề: đề nào cũng dùng một cách đánh số (語形成 là 問題3, đọc là 問題10–14). Bỏ hẳn khái niệm "kiểu mới".

8. **Thẻ của đề thi không có bài gốc:** từ v57, câu sai của đề thi khi đến hạn hiện thành nút "Ôn tập" / "Ôn trong bài gốc" dẫn tới "Không tìm thấy bài học". Giờ trang Hôm nay dẫn sang Ôn tập, ở đó có mục "Câu sai trong đề thi". v81 sẽ hỏi lại chúng bằng 4 lựa chọn.
9. **App nhẹ hơn:** `vendor/supabase.js` bỏ realtime và storage (app không dùng), 216 KB còn 130 KB. Nhờ vậy v80 không phải nới ngân sách nào; ngân sách JS màn hình đầu hạ từ 1,06 MB xuống 975 KB.

## Ngoài phạm vi

Phần nghe (cần mốc thời gian từng câu); trộn câu từ nhiều đề; đếm giờ ép; xếp hạng; sửa đáp án trên máy chủ (chờ chủ dự án duyệt riêng).

## Đề tạm chưa dùng

Tám đề không xuất hiện trong Luyện theo dạng cho tới khi dữ liệu trên máy chủ được sửa: 2010-07, 2010-12, 2013-12, 2019-07, 2020-12, 2021-07 (có đáp án sai, xem `EXAM_SOURCE_AUDIT.md`), 2011-12 và 2022-12 (hai 問題 bị gộp làm một). Còn 23 đề.

## Dữ liệu và máy chủ

- Không đổi máy chủ: dùng `exam-fetch` và `exam-check` sẵn có. Đáp án không rời máy chủ trước khi người học chọn. Hạn mức chung 300 câu mỗi ngày.
- `n2_exam_drill_v1` (localStorage, theo tài khoản): `{ "<dạng>|<đề>": { t, v: [đúng, tổng] } }`. Đồng bộ giữa các máy bằng khoá `examDrill` của study state, mới hơn thì thắng, tối đa 200 bộ gần nhất. Có trong file xuất dữ liệu.
- Bộ đang làm dở chỉ nằm trong bộ nhớ: rời trang rồi quay lại vẫn còn, tải lại app thì làm lại từ đầu bộ. Đăng xuất là xoá.
- Mỗi câu trả lời tính một lần vào hoạt động trong ngày.
- Đề đang thi thật dở dang thì không đưa vào bộ luyện, vì chấm câu của đề đó sẽ biến lượt thi thành "luyện".

## Lỗi

- Không tải được danh sách hoặc đề: báo cần mạng, có nút thử lại.
- Không chấm được một câu: lựa chọn còn nguyên, chạm lại để thử. Hết 300 câu trong ngày: nói rõ mai luyện tiếp.
- Câu chưa có đáp án: báo và không tính vào điểm.
- Bộ chỉ được ghi là đã làm khi mọi câu đã chấm.

## Tiếp cận, hiệu năng, tương thích

- Đáp án dùng lại nút của Thi thử (≥ 44 px, đúng/sai không chỉ bằng màu). Kết quả từng câu qua `role="status"`, tiêu điểm ở lại câu vừa làm; phần tổng kết cuối bộ cũng là `role="status"`.
- Thời gian gợi ý mỗi câu cộng lại cho cả phần khoảng 87 phút, chừa 18 phút soát trong 105 phút thật.
- Trang tải lười. Không nới ngân sách nào.
- Máy chạy bản cũ giữ nguyên khoá `examDrill` lạ khi đồng bộ.
- Rollback: revert commit v80 rồi `node scripts/bump-version.mjs`. Khoá đồng bộ thừa vô hại.

## Nghiệm thu

- Đơn vị: tên dạng của mọi 問題 ở mọi phần; chọn đề (cũ trước, bỏ đề tạm giữ, quay vòng); ghép đoạn văn với câu hỏi; lưu và đồng bộ hai máy.
- E2E (360, 390, 768, 1440 px): từ trang Thi thử vào một dạng, trả lời đúng và sai, hết bộ, bộ tiếp theo; mất mạng rồi thử lại; hết hạn mức; rời trang rồi quay lại; từ kết quả thi sang đúng dạng. Quét axe trang chọn dạng và trang làm bộ, sáng và tối.
