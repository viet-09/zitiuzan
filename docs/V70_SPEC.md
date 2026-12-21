# v70 — Authored explanations cho đọc hiểu / nghe hiểu

Trạng thái: triển khai trên `codex/v67-v76-upgrades` sau v69 (`f52d0ec`). Ưu tiên người học đã đăng nhập đang học PC + điện thoại; không preview/bản quyền/API key; không migration/Edge Function; không dữ liệu cá nhân production.

## Vấn đề và giới hạn dữ liệu (nói thẳng)

- Độ phủ v61 hiện tại (đo bằng producer trên dữ liệu thật): đọc hiểu 138 câu = 41 anchor + 97 locator; nghe hiểu 155 câu = 8 anchor + 142 locator + 5 none. Locator chỉ chỉ chỗ đối chiếu, không lập luận vì sao đáp án đúng.
- **Không có dữ liệu câu sai production** trong môi trường này, nên không xếp hàng đợi theo tần suất sai thật như `docs/AFTER_V66.md` mong muốn. Ưu tiên thay thế, ghi rõ là thay thế: (1) câu chỉ có locator/none trước câu đã có anchor; (2) trải đều các tuần/bài để người học ở mọi chặng đều gặp giải thích thật; (3) chỉ câu có căn cứ xác định trong đoạn văn/lời thoại (chi tiết, phủ định, chủ thể, thời gian, điều kiện kiểm chứng được). Không chắc thì giữ locator — không hạ chuẩn "không đoán" của v61 để đẹp số.

## Phạm vi

1. **Dữ liệu authored riêng, optional**: `data/book/reading.explanations.json` và `data/book/listening.explanations.json`, dạng `{ lessonId: [null | "giải thích", …] }` căn theo chỉ số câu hỏi của bài. Không sửa book data gốc (`reading.json`/`listening.json`), không đổi prompt/options/đáp án/card identity. Khai báo `explanations.json` trong `enrichmentFiles` của manifest cho hai kỹ năng, đi đúng đường enrichment hiện có (`js/book-content.js` tải song song với thân bài, optional: thiếu/hỏng thì câu giữ anchor/locator/fallback cũ, bài vẫn mở). File dữ liệu không vào app shell; runtime cache như dữ liệu sách khác, nên ngân sách shell không đổi vì nội dung.
2. **Hợp đồng v61 giữ nguyên**: producer nhận `authoredExplanation` (từ enrichment qua `js/explanation-derive.js` + store) và nguồn `authored` thắng derived/locator; `question.explanation` trong sách vẫn thắng enrichment. Câu `unverified` không bao giờ được giải thích, kể cả khi có authored. Với đọc/nghe, authored kèm evidence anchor/locator hiện có ở dưới để đối chiếu (không kèm knowledge/gloss bịa).
3. **Nội dung**: tiếng Việt ngắn (1–3 câu), nêu vì sao đáp án đúng khớp căn cứ, trích ngắn tiếng Nhật trong ngoặc khi giúp đối chiếu, và chỉ ra bẫy của lựa chọn sai khi xác định được. Soạn offline, kiểm chứng chéo từng câu với đoạn văn/lời thoại + đáp án in trong sách; câu nào căn cứ không xác định thì để `null`.
4. **Audit/validate**: `scripts/audit-book-content.mjs` đếm `authoredExplanations` theo kỹ năng; `scripts/validate-book-data.mjs` kiểm tra file enrichment mới (bài tồn tại, mảng căn đúng số câu, phần tử `null`/chuỗi không rỗng, markup furigana không hỏng, không authored cho câu unverified).
5. **Mục tiêu độ phủ có ý nghĩa, chất lượng trên số lượng**: authored cho ít nhất 40% câu đọc và 35% câu nghe, toàn bộ từ nhóm locator/none trước; test khóa sàn này và khóa việc không câu nào mất anchor/locator cũ (authored chỉ nâng cấp).

## Ngoài phạm vi

- Giải thích authored cho Hán tự/từ vựng/ngữ pháp (derived đã mạnh), đề thi thử (`exam_content` là đường ghi production riêng), AI soạn/chạy lúc học, đổi đáp án hay lựa chọn của sách.

## Luồng PC/điện thoại, a11y, hiệu năng

- Hiển thị qua đúng `renderAnswerExplanation` hiện có ở bài học/phiên học/sổ lỗi/clinic/cram: không UI mới, không tràn ngang 360/390/768/1440, tiếng Nhật trong giải thích vẫn render furigana/escape như authored hiện tại.
- Thêm một file enrichment nhỏ cho mỗi kỹ năng đọc/nghe, tải song song khi mở kỹ năng (không tải ở màn hình đầu, không precache). Code mới bù byte trong ngân sách core shell hiện hành, không nới ngân sách.

## Dữ liệu / tương thích / rollback

- Khóa dữ liệu mới optional; app cũ bỏ qua enrichment lạ. Rollback revert commit v70: mất giải thích authored, anchor/locator v61 còn nguyên, dữ liệu học/FSRS/notebook không đổi.

## Test plan / nghiệm thu

- Test đỏ trước: enrichment chưa được tải/áp, producer chưa nhận authored từ enrichment, audit/validate chưa đếm/kiểm tra, độ phủ authored = 0.
- Unit: authored thắng locator và kèm evidence; `question.explanation` thắng enrichment; unverified vẫn `null`; enrichment thiếu/hỏng/lệch mảng không vỡ bài; identity guard của deriver giữ nguyên; độ phủ thật theo kỹ năng đạt sàn, mọi authored căn đúng câu, markup sạch, đáp án/options/prompt không đổi so với book data gốc.
- E2E fake backend 360/390/768/1440: trả lời sai một câu đọc và một câu nghe có authored trong bài học/sổ lỗi, thấy giải thích authored (không phải locator), không tràn ngang.
- `npm run check` sau bản; coverage/e2e liên quan cuối cụm; screenshot nếu hỗ trợ.
- Nghiệm thu khi: độ phủ đạt sàn bằng nội dung đã kiểm chứng chéo, giới hạn "không theo tần suất sai thật" ghi rõ, không downgrade.
