# v71 — Confusable pairs: cặp dễ nhầm có thẻ tương phản

Trạng thái: triển khai trên `codex/v67-v76-upgrades` sau v70 (`d59befd`). Ưu tiên người học đã đăng nhập đang học PC + điện thoại; không nav mới, không migration/Edge Function, không dữ liệu production.

## Hiện trạng (kiểm tra code thật)

- Hán tự đã có `findConfusables` (hình tự từ KanjiVG, âm on, Hán Việt, cặp distractor trong sách, `mine` từ lựa chọn sai gần nhất) và luyện chữ dễ nhầm; ngữ pháp đã có `comparePairs` + thẻ so sánh trong luyện ngữ pháp. v71 **không làm lại** hai hệ đó.
- Thiếu: thẻ tương phản duyệt tay (điểm khác quyết định + ví dụ mỗi bên + câu phân biệt) dùng chung cho Hán tự/từ vựng/ngữ pháp, xuất hiện đúng lúc sai trong sổ lỗi/clinic/cram; và bằng chứng cá nhân *lặp lại*.
- Dữ liệu hiện có **không đủ** cho cặp cá nhân: record ôn chỉ giữ `selectedAnswer` của lần gần nhất (không đếm số lần chọn B khi đáp án A), nên không suy được "từng nhầm lặp lại" từ lịch sử cũ. Không bịa: v71 thêm instrumentation local tối thiểu và chỉ gắn nhãn cá nhân khi bằng chứng mới đủ.

## Phạm vi

1. **Cặp duyệt tay** `data/confusable-pairs.json` (fetch optional như `kanji-similar.json`, runtime cache, không vào app shell; thiếu/hỏng thì không hiện thẻ, không vỡ trang): tối thiểu 24 cặp phủ ba loại — Hán tự hình tự/âm, từ vựng đồng âm/gần nghĩa, ngữ pháp gần nhau. Mỗi cặp: hai phía (thuật ngữ, cách đọc, nghĩa tiếng Việt, một ví dụ tiếng Nhật), `point` điểm khác quyết định, `cue` câu phân biệt ngắn. Mọi phía phải xuất hiện trong giáo trình (kiểm bằng test trên book data); không sinh cặp bằng giống chuỗi thuần túy rồi hiện như sự thật — danh sách là duyệt tay, ghi rõ nguồn duyệt trong file.
2. **Thẻ tương phản** `js/confusable-pairs.js`: khớp cặp khi đáp án đúng thuộc một phía và lựa chọn sai thuộc phía còn lại (chuẩn hóa furigana/dấu câu; phía dài hơn thắng khi lồng nhau như わけだ/わけではない; mơ hồ thì không hiện). Hiện dưới explanation v61 trong verdict sổ lỗi/clinic/cram (dùng chung một đường render), và mục "Cặp dễ nhầm của bạn" trong Sổ lỗi sai khi có bằng chứng cá nhân đủ (tối đa 3 thẻ). Không thêm điều hướng.
3. **Bằng chứng cá nhân tối thiểu**: khóa local account-scoped `n2_confusable_evidence_v1` chỉ lưu `{ pairId: { n, lastDay } }` — không lưu câu hỏi/đáp án/key/người dùng, không gửi server. Ghi tại `REVIEW_RECORDED_EVENT` khi trả lời sai khớp một cặp duyệt tay (cram không ghi review nên không tính — giữ hợp đồng v69). Nhãn "Bạn từng nhầm cặp này N lần trên máy này" chỉ khi `n ≥ 2`; một lần sai không đủ kết luận. Đăng xuất/chuyển tài khoản xóa như dữ liệu account-scoped; preview ở bộ nhớ tab như các khóa khác.
4. **Giới hạn nói rõ trên UI/backlog**: bằng chứng chỉ tích lũy từ v71 trên máy này, chưa đồng bộ PC↔điện thoại; cặp ngoài danh sách duyệt tay không được suy diễn.

## Ngoài phạm vi

- Đồ thị kiến thức toàn giáo trình, đổi lựa chọn trắc nghiệm của sách, AI sinh cặp lúc học, đồng bộ bằng chứng qua server, thay thế `findConfusables`/`comparePairs` hiện có.

## Luồng PC/điện thoại, a11y, hiệu năng

- Thẻ hai cột trên PC, một cột trên điện thoại; không tràn ngang 360/390/768/1440; tiếng Nhật `lang="ja"`, nghĩa tiếng Việt có dấu; không chỉ dùng màu để phân biệt hai phía (có nhãn thuật ngữ + điểm khác bằng chữ).
- Dữ liệu cặp ngoài shell; code mới bù byte trong ngân sách core hiện hành, không nới ngân sách. Khớp cặp O(số cặp) mỗi câu sai, không request mới ngoài file dữ liệu optional tải một lần.

## Dữ liệu / tương thích / rollback

- Khóa mới optional; app cũ bỏ qua. Rollback revert commit v71: mất bằng chứng local đã tích lũy và thẻ tương phản; FSRS/notebook/dữ liệu học không đổi.

## Test plan / nghiệm thu

- Test đỏ trước: module `js/confusable-pairs.js` và dữ liệu cặp chưa tồn tại.
- Unit: dữ liệu ≥24 cặp/3 loại, mọi phía có trong giáo trình, ví dụ/điểm khác/câu phân biệt không rỗng, markup sạch; khớp đúng chiều đúng/sai và không khớp khi mơ hồ/đúng đáp án; bằng chứng chỉ tăng khi sai khớp cặp, nhãn cá nhân chỉ từ lần thứ hai, normalize dữ liệu hỏng, khóa account-scoped.
- E2E fake backend 360/390/768/1440: seed sổ lỗi một câu thuộc cặp duyệt tay, trả lời sai trong cram/clinic thấy thẻ tương phản; seed bằng chứng n=2 thấy mục "Cặp dễ nhầm của bạn" + nhãn số lần; không tràn ngang.
- `npm run check` sau bản; coverage/e2e liên quan cuối cụm; screenshot nếu hỗ trợ.
- Nghiệm thu khi: thẻ chỉ hiện khi khớp xác định, nhãn cá nhân đúng ngưỡng bằng chứng, không downgrade.
