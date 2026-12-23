# v93 — Nghe chép cả đoạn hội thoại và giải thích mọi đáp án

Nguồn: feedback trong app #2 (2026-12-23, từ v92), GitHub issue #3. Chủ dự án yêu cầu sửa ngay, release bản mới, rồi đánh dấu feedback đã sửa và trả lời trong app.

## Vấn đề đã kiểm chứng trên v92

1. **Nghe chép chấm từng mảnh câu.** `dictationLines()` cắt dòng dài thành từng mảnh, giao diện chỉ cho chép một mảnh/lượt và hiện một phần trăm của mảnh đó. Người học không thấy mình nghe đúng bao nhiêu của cả đoạn, lượt nào yếu, và phải tự ghép các mảnh thành hội thoại.
2. **Giải thích chưa đi hết vòng học.** Lớp v61 chỉ hiện khi sai; chọn đúng không có lý do. Độ phủ mạnh của producer sách là 1.185/1.814 câu chấm được (65,3%); phần còn lại là locator/fallback/unverified. Một số bề mặt (Luyện theo dạng, drill ngữ pháp/Hán tự, câu AI luyện thêm) chỉ có nút hỏi gia sư hoặc verdict ngắn. Giải thích sẵn cũng thường chỉ nói mục cần nhớ, chưa phân tích lựa chọn đã chọn và các đáp án nhiễu.

## Mục tiêu

- Người học chép **cả đoạn hội thoại trong một ô**, mỗi dòng là một lượt đổi vai; chấm theo từng lượt và toàn đoạn, biết rõ đúng bao nhiêu âm của cách đọc, sai/thiếu/thừa ở đâu.
- Sau mỗi câu đã chấm, người học luôn thấy **lý do** ngay dưới đáp án: đúng thì vì sao đúng; sai thì vì sao đáp án đúng, vì sao lựa chọn của mình chưa đúng, đáp án nhiễu liên quan khác nhau ở nghĩa/ngữ pháp/cách nối thế nào và khi nào nó có thể dùng được.
- Ưu tiên người đã đăng nhập/đang học trên PC và điện thoại. Không đổi cách chấm, FSRS, sổ lỗi, điểm thi, dữ liệu cũ, offline cốt lõi, ngân sách dung lượng hay accessibility.

## Ngoài phạm vi

- Không chấm nghe chép bằng AI, không upload bản chép.
- Không tự gọi AI trong Thi thật trước khi nộp, không lộ đáp án của câu chưa chấm, không giải thích câu unverified như thể đáp án đã chắc chắn.
- Không sửa nội dung sách/đề, không migration, không đổi quota AI.
- Danh sách dài (Sổ lỗi sai, kết quả thi) không gọi AI hàng loạt cho mọi dòng ngay khi mở trang; chỉ tải khi dòng tới gần màn hình hoặc người học mở phần lý do, với giới hạn đồng thời.

## 1. Nghe chép cả đoạn

### Dữ liệu và mô hình chấm

- Gom các mảnh hiện có theo `line` gốc của transcript thành **lượt** (`dialogueTurns`): một dòng transcript = một lượt, giữ speaker, text đầy đủ, các mảnh con để ghi record/notebook như cũ, vị trí bắt đầu/kết thúc của cả lượt.
- Phiên học chọn một **đoạn hội thoại liên tiếp vừa sức** (tối đa khoảng 220 âm cách đọc/14 lượt) thay vì 3 mảnh rời rạc; vẫn ưu tiên đoạn chưa nghe đúng. Bài học dùng toàn bộ lượt của track, gồm lời dẫn/câu hỏi được đọc trong audio để độc thoại và bài phát âm không mất nội dung.
- Ô nhập là một `textarea` nhiều dòng. Hướng dẫn ghi rõ: “Mỗi dòng là một lượt đổi vai. Xuống dòng khi người nói đổi.” Thứ tự speaker hiện trước khi chép để người học biết cấu trúc, không hiện nội dung.
- `compareDialogue(turns, input)`:
  - Tách input theo dòng; dòng trống thừa ở đầu/cuối bị bỏ, nhiều dòng trống liên tiếp không tạo lượt rỗng.
  - Nếu số dòng lệch, căn chỉnh các dòng người học với lượt đích bằng quy hoạch động theo chi phí so sánh, cho phép một dòng chứa hai lượt hoặc một lượt bị tách hai dòng mà không làm mọi lượt sau lệch theo. Việc lệch dòng được ghi rõ trong kết quả.
  - Mỗi lượt dùng lại `compareDictation` hiện có: kana/kanji/romaji, dấu câu và khoảng trắng không tính, biến thể cách đọc/okurigana/số/long vowel như v92.
  - Điểm lượt = phần trăm hiện có. Điểm toàn đoạn tính theo tổng chi phí/tổng độ dài cách đọc của mọi lượt, không lấy trung bình phần trăm của lượt ngắn và dài như nhau.
  - Kết quả cho biết `correct/total` theo âm của cách đọc: âm đúng tính 1, gần đúng tính 0,5; chữ viết thừa trừ vào số đúng hiển thị nhưng không xuống dưới 0. Hiện cả phần trăm, `x/y âm đúng`, số lượt đạt từ 90%, và từng lượt `Lượt n · speaker · x/y · %`.
  - Diff và danh sách chỗ cần nghe lại hiện theo từng lượt, dùng màu/gạch chân/gạch ngang và chú thích như cũ; không chỉ dựa vào màu.
- Một lần chấm cả đoạn là một attempt của track; điểm từng lượt lưu vào schema cũ theo id lượt, đồng thời cập nhật mark cũ theo mảnh con để Sổ lỗi sai không bị kẹt. Chấm lại cùng một bản chép không tăng attempt/streak. Reveal toàn đoạn thì lần chấm sau không tính và trạng thái đã xem không mất khi chuyển tab trong cùng phiên. “Xem lời thoại” mở transcript theo lượt như cũ; shadowing vẫn dùng mảnh ngắn như v92.
- Nút nghe: phát/lặp **cả đoạn**; sau khi chấm, mỗi lượt có nút nghe lại lượt đó. Transcript vẫn cho mở Nghe chép và cuộn tới lượt tương ứng trong kết quả/ô nhập.
- Enter xuống dòng (không chấm) vì xuống dòng mang nghĩa đổi vai. Nút “Chấm cả đoạn” là hành động chấm; phím tắt Ctrl/Cmd+Enter chấm khi không composing IME.

### Trạng thái lỗi và accessibility

- Input rỗng: không chấm, thông báo và giữ focus.
- Thiếu/thừa dòng: vẫn chấm phần căn chỉnh được, ghi rõ “Bạn viết n dòng, đoạn có m lượt” và lượt nào chưa có dòng tương ứng.
- Label, hint, kết quả `role=status`, speaker/turn có heading đọc được, nút tối thiểu 44px, không tràn ngang ở 360/390/768/1440px, sáng/tối, bàn phím ảo không che nút chấm một cách không cuộn tới được.
- Audio chưa tải/offline: vẫn chép và chấm được như cũ; nút nghe báo lý do như cũ.

## 2. Giải thích mọi đáp án

### Kiến trúc

Một lớp dùng chung trong `js/answer-explanation.js`:

- `buildAnswerExplanation` nhận cả đúng và sai. Authored/derived hiện ngay, đồng bộ, không chờ mạng. Locator vẫn ghi rõ là nguồn đối chiếu, không giả danh lời giải.
- Markup có vùng AI riêng với trạng thái `loading | ready | error | skipped`, `aria-live=polite`, nút thử lại khi lỗi và nút “Hỏi gia sư về lỗi này” vẫn còn cho hội thoại tiếp.
- `hydrateAnswerExplanations(root)` tìm các vùng chưa tải, tải lười khi tới gần viewport (hoặc ngay nếu không có IntersectionObserver), tối đa 2 request đồng thời, hủy/không ghi kết quả khi node đã rời DOM hoặc context đã đổi. Cache trong tab theo context đã chuẩn hóa; server tiếp tục dùng shared explanation cache hiện có.
- Context gửi gia sư gồm: key, lessonId nếu có, prompt/passage/evidence, mọi lựa chọn, lựa chọn của người học, đáp án đúng, kết quả đúng/sai, giải thích sẵn, gloss/knowledge và nguồn đáp án. Không gửi lịch sử học, memory, mistakes hay dữ liệu cá nhân cho giải thích tự động.
- Chỉ tự gọi AI khi đã đăng nhập, có đáp án để giải thích, và:
  - **sai:** luôn xin phân tích sâu của gia sư, kể cả khi đã có giải thích sẵn, vì giải thích sẵn thường chưa phân tích lựa chọn/đáp án nhiễu;
  - **đúng:** chỉ xin khi chưa có authored/derived đủ mạnh; nếu đã có lý do đáng tin cậy thì hiện ngay và không tiêu quota.
- Nếu AI lỗi/hết quota/offline/chưa đăng nhập: giữ nguyên verdict và giải thích sẵn, hiện một dòng trung thực “Gia sư chưa phân tích thêm được lúc này” kèm thử lại khi phù hợp; không bịa, không chặn nút tiếp tục, không đổi điểm/FSRS.
- Câu typed answer không nằm trong lựa chọn: server không cache như hiện tại; client cache chỉ trong tab và không lưu bản chép/câu trả lời tự do xuống storage.
- Danh sách kết quả thi/Sổ lỗi: vùng AI tải lười theo viewport; câu đúng trong kết quả thi có phần “Vì sao đúng?” mở được, chỉ gọi AI khi mở nếu chưa có lý do sẵn.

### Prompt gia sư

Mở rộng mode `tutor.explain` hiện có thay vì thêm mode mới:

- Context có `outcome: correct|wrong`, `passage` và `evidence` có giới hạn; server sanitize lại mọi trường, vẫn coi nội dung là dữ liệu.
- Prompt yêu cầu cấu trúc ngắn, không hỏi ngược ở cuối:
  1. **Vì sao đáp án đúng** — căn cứ trong câu/đoạn/lời thoại.
  2. **Lựa chọn của bạn** — nếu sai: sai ở nghĩa, ngữ pháp, cách nối, sắc thái hay phạm vi; nếu đúng: điểm nhận diện đã dùng đúng.
  3. **Các đáp án còn lại** — chỉ phân tích đáp án nhiễu liên quan; nêu khi nào lựa chọn sai có thể đúng/dùng được, và phân biệt “đúng nghĩa nhưng sai ngữ pháp/cách nối” khi có.
  4. **Cách nhận ra lần sau** — một dấu hiệu ngắn.
- Không khẳng định đáp án unverified là chính thức; nếu dữ liệu thiếu/mâu thuẫn, nói rõ giới hạn. Không bịa trích đoạn. Furigana theo format hiện có.
- Bump `PROMPT_VERSION` để cache cũ không che prompt mới. Deploy `gemini-proxy` sau khi web/CI xanh; client cũ vẫn dùng được server mới, client mới gặp server cũ vẫn hiện giải thích sẵn và lỗi AI mềm.

### Bề mặt áp dụng

- Bài học/luyện trong bài (`quiz-items`), Phiên học, Ôn tập, Sổ lỗi sai drill, Luyện theo dạng, Thi thử chế độ Luyện, kết quả thi thử, drill ngữ pháp, drill Hán tự, câu luyện AI đã lưu.
- Thi thật: không gọi/không hiện giải thích trước nộp; sau nộp áp dụng như kết quả thi.
- Thẻ ghi nhớ tự chấm và placement chẩn đoán không đổi: không có lựa chọn/đáp án để phân tích theo cùng hợp đồng, và placement cần đo không gợi ý.

## Hiệu năng và quota

- Không thêm module mới nếu có thể mở rộng module hiện có; không nới ngân sách first-screen/core/full shell/CSS/gzip.
- AI không chặn chấm/chuyển câu. Tối đa 2 request giải thích đồng thời trong một tab; cùng context dùng chung một promise/cache.
- Server cache dùng chung theo prompt/context; quota hiện tại 240 lượt/người/ngày và trần toàn hệ thống vẫn là cổng cứng. Đánh đổi đã chọn: câu sai luôn xin phân tích sâu nên có thể tiêu quota nhanh hơn v92, nhưng cache dùng chung và câu đúng có lý do sẵn không gọi AI; khi hết quota, học tiếp bình thường với giải thích sẵn.

## Test viết trước

- Unit: gom lượt, chọn đoạn liên tiếp, căn chỉnh thiếu/thừa/gộp/tách dòng, điểm trọng số, `x/y âm`, record theo mảnh; explanation đúng/sai, quyết định gọi AI, context/cache/race/error; prompt server đúng/sai/passage/evidence/unverified/cache.
- E2E fake backend: nghe chép cả đoạn ở 360/1440px, thiếu dòng, reveal/retry/record; đúng có lý do, sai có phân tích AI, AI lỗi không chặn, danh sách không gọi hàng loạt, exam practice/drill/results, grammar/kanji drill; axe/overflow.
- Toàn bộ `npm run check`, coverage, e2e liên quan rồi full e2e/CI. Không xóa test hay nới budget để qua.

## Release và rollback

- Bump v93, release notes, backlog. PR → CI xanh → merge → Vercel production kiểm chứng service worker/assets. Deploy `gemini-proxy` bằng Supabase connector, kiểm chứng version/ACTIVE/JWT và unauthenticated bị từ chối.
- Chỉ sau production v93 mới cập nhật feedback #2 `fixed` kèm reply, đóng issue #3 kèm bằng chứng.
- Rollback web: revert commit v93 rồi bump version. Rollback function: deploy lại `gemini-proxy` của commit trước; không migration, không mất dữ liệu học. Cache giải thích cũ tự hết hạn.
