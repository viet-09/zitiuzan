# v111 — Giải thích soạn sẵn cho đề thi thật (chuẩn bị, chưa phát hành)

Ngày 2027-01-01, nhánh chuẩn bị `prep/v111b` trên nền v107. `exam_content`
(31 đề / 3.233 câu) sắp có trường `explanation` tiếng Việt soạn sẵn cạnh
`referenceNote` (ghi chú gốc, có thể không phải tiếng Việt, chỉ để tra cứu).
Bản này chỉ chuẩn bị code hiển thị: không bump version, không deploy, không
ghi DB, không soạn nội dung giải thích.

## Hiện trạng trước v111

- `exam-check` chỉ trả `explanation`/`reference_note` khi trả lời sai.
- `exam-review` ghi `detailed_review.explanation = ''` cho mọi câu.
- Luyện theo dạng (drill) bỏ qua `reference_note`: thiếu authored là tự gọi
  `tutor.explain` khi vùng giải thích hiện trên màn hình.
- Luyện theo đề (practice) hiện `reference_note` thô dạng "Ghi chú: …" và
  không giữ authored cho câu đúng (kể cả khi resume).
- Màn kết quả: câu sai thiếu authored tự gọi AI; câu đúng không có authored
  để mở xem.

## Chính sách đã chốt (QUANG)

- Có authored: hiện ngay, **0 lần gọi `tutor.explain` tự động**, AI không
  giải thích lại.
- Thiếu authored ở drill/practice/kết quả: chỉ hiện nút hỏi gia sư bấm tay,
  **không tự gọi AI** khi cuộn tới / mở màn hình.
- Câu nhận diện đơn giản trả lời đúng: vẫn gọn, không hiện giải thích
  (kể cả khi có authored) — quy tắc v96 giữ nguyên.
- `referenceNote` không hiện thô trên client mới; nó vẫn là tài liệu tra cứu
  phía server (prompt của `exam-review-explain`).

## Server

### exam-check

- Chỉ câu **đã trả lời** (selectedIndex hợp lệ) mới được chấm như cũ: quota
  `consume_exam_checks` (300/ngày) và `mark_exam_sittings_checked` giữ nguyên
  thứ tự, fail-closed 503/429 giữ nguyên, câu trống/ngoài khoảng/không có
  đáp án không lộ gì và không tốn quota.
- Câu đã trả lời, đúng hay sai: trả `explanation` authored (trim, tối đa
  1.200 ký tự) nếu có.
- `reference_note` chỉ còn là fallback tương thích cho client cũ: chỉ khi
  trả lời sai **và** không có authored (tối đa 600 ký tự như cũ). Có authored
  thì không gửi note thô nữa.
- `sanitizeExamContent` (exam-fetch) vẫn cắt `answerIndex`/`explanation`/
  `referenceNote` theo allowlist trước khi thi — không đổi.

### exam-review + forClient

- `detailed_review.explanation` chép authored (trim, tối đa 1.200 ký tự) cho
  câu **đã trả lời** cả đúng lẫn sai; câu bỏ trống ghi `''`.
  `remediation_rule` vẫn `''` cho tới bước AI opt-in.
- `correct_answer` giữ nguyên quy tắc cũ: chỉ câu sai đã trả lời mới có;
  câu đúng/trống là `''` (một bài nộp trắng không lấy được bộ đáp án).
- `forClient` cắt theo thứ tự: câu bỏ trống bị cắt `correct_answer`,
  `explanation`, `remediation_rule` bất kể `is_correct`; câu đã trả lời giữ
  `explanation`, câu đúng vẫn bị cắt `correct_answer`. Áp dụng cho cả
  attempt lưu lại (`attemptForClient`, exam-review-explain).
- Hệ quả sẵn có: `exam-review-explain` chỉ còn gửi AI những câu sai chưa có
  `explanation` (điều kiện `!r.explanation` hiện hành), nên authored không bị
  AI viết lại; nút AI ở màn kết quả chuyển thành soạn bài củng cố khi mọi
  câu sai đã có authored.

## Client

`renderAnswerExplanation` thêm chế độ `manualTutor` (chỉ drill/practice/kết
quả bật; các bề mặt sách/AI khác giữ hành vi cũ):

- Có authored (hoặc remediation): hiện ngay như cũ, không vùng AI.
- Thiếu authored và không phải câu đơn giản-đúng: hiện nút
  "Hỏi gia sư phân tích" (`data-answer-explanation-ask`, vùng
  `data-state="manual"`). Chỉ khi bấm nút mới chuyển sang trạng thái đang
  phân tích và gọi `tutor.explain` đúng một lần cho vùng đó (cache/queue/
  retry hiện hành giữ nguyên). Hydrate tự động không chạm vùng manual.
- Câu đơn giản-đúng: gọn như cũ, không nút, không authored.

Từng bề mặt:

- **Drill** (`js/exam-drill.js`): truyền authored từ `exam-check` cho cả câu
  đúng/sai + `manualTutor`. Nút mở sheet gia sư chỉ còn khi đã có authored
  (hỏi tiếp); thiếu authored thì nút phân tích thủ công là lối hỏi duy nhất,
  tránh hai nút gia sư trùng nhau.
- **Practice** (`js/exam.js`, `js/exam-session.js`): giữ authored cho cả câu
  đúng/sai trong state và snapshot resume (vẫn chỉ practice, cap 1.200);
  bỏ `reference_note` thô khỏi hiển thị và snapshot. Snapshot cũ có `n`
  vẫn đọc được nhưng không hiện; snapshot cũ của câu đúng không có authored
  thì hiện nút thủ công.
- **Kết quả** (`js/exam-results.js`): câu sai hiện authored ngay + nút sheet
  hỏi tiếp; thiếu authored hiện nút thủ công thay cho tự gọi AI. Câu đúng
  không đơn giản (vào danh sách qua bộ lọc câu đã đánh dấu như hiện hành):
  authored nằm trong mục "Vì sao đúng?" (không tự gọi AI); thiếu authored,
  nút thủ công nằm trong mục đó. Câu đúng đơn giản: gọn.

## Tương thích hai chiều

- **Client cũ + server mới:** drill cũ hiện authored cho đúng/sai (0 tự gọi
  AI khi có authored); practice cũ chỉ giữ authored khi sai và không còn
  nhận note thô khi có authored; kết quả cũ hiện authored từ
  `detailed_review`. Thiếu authored, client cũ vẫn tự gọi AI như trước —
  giới hạn không sửa được ở client đã phát hành.
- **Client mới + server cũ:** `exam-check` cũ chỉ gửi authored khi sai,
  `detailed_review` cũ không có authored: câu đúng/kết quả thiếu authored
  hiện nút thủ công, không tự gọi AI, không vỡ layout. `reference_note` cũ
  bị client mới bỏ qua.
- Không đổi schema DB, không đổi hình dạng response ngoài việc thêm
  `explanation` ở những chỗ trước đây vắng mặt và bỏ `reference_note` khi
  đã có authored.

## Ngân sách shell

Không nới ngân sách (`tests/sw-caching.test.mjs`,
`tests/phone-light-v62.test.mjs`). App shell nền v107 còn khoảng 247 byte
trống dưới trần 2.950.000, nên phần code client thêm vào phải được bù bằng
rút gọn comment/code tương đương trong các file shell đã chạm; test ngân
sách là bằng chứng.

## Ngoài phạm vi

Soạn/đưa `explanation` vào DB, bump `?v=`/cache, deploy Edge Function,
thay đổi chính sách tự gọi AI ở bề mặt sách/AI-tạo, nút AI opt-in
`exam-review-explain` (giữ nguyên), kiểm chứng thiết bị thật.

## Tiêu chí nghiệm thu (test)

1. exam-check: đúng/sai đều nhận authored; có authored thì không có
   `reference_note`; sai + chỉ có note thì vẫn nhận note (client cũ);
   trống/ngoài khoảng/hết quota/không có đáp án không lộ authored.
2. exam-review: `detailed_review` (response + bản lưu) có authored cho câu
   đã trả lời đúng/sai, `''` cho câu trống; `correct_answer` như cũ.
3. `forClient`/`sanitizeExamContent`: câu trống bị cắt explanation kể cả
   khi `is_correct` bất thường; nội dung đề trước thi không chứa
   answer/explanation/referenceNote.
4. Client: authored hiện ngay, HTML không chứa vùng AI tự động
   (`data-state="loading"`); thiếu authored chỉ có nút thủ công
   (`data-state="manual"`), hydrate không tự gọi; câu đơn giản-đúng gọn.
5. Practice resume giữ authored câu đúng; note thô không còn trong
   hiển thị/snapshot.
6. Test liên quan + `check:static` xanh; ngân sách shell không đổi trần.
