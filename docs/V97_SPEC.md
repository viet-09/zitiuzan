# v97 — Giải thích soạn sẵn cho toàn bộ câu sách (feedback #7)

Nguồn: feedback trong app #7 của QUANG (2026-12-24, app v96), GitHub issue #11:
"Muse tự chạy 1 lượt để thêm phần giải thích cho toàn bộ đi. Ý là thay vì chờ mỗi
lần chạm đáp án AI mới trả lời, Muse tự thêm hết trong ver tiếp theo luôn. Mình
không muốn đợi, và mỗi lần lại tốn lượt AI."

## Hiện trạng đo trên v96

- Sách: 1.974 câu. 1.814 câu đáp án đã kiểm chứng; 160 câu ngữ pháp ngày 7
  `unverified` (đáp án chưa đối chiếu sách).
- 1.300/1.814 câu đã kiểm chứng đã có giải thích sẵn thật (authored v70 hoặc
  kiến thức suy ra từ bài v61) nên không gọi AI.
- Còn **514 câu** chưa có giải thích sẵn thật, đang phải chờ gia sư AI và tốn
  lượt AI khi chạm đáp án: Kanji 51, Từ vựng 262, Ngữ pháp 73, Đọc 80, Nghe 48.
  (Anchor/locator của Đọc/Nghe chỉ chỉ chỗ đối chiếu, không tính là giải thích
  sẵn; câu đơn giản đúng vẫn không hiện khối giải thích theo v95/v96.)

## Phạm vi

1. **Soạn sẵn 514 giải thích** tiếng Việt cho đúng 514 câu trên, qua enrichment
   `data/book/<category>.explanations.json` (cơ chế v70): mở rộng cho
   Kanji/Từ vựng/Ngữ pháp, lấp nốt Đọc/Nghe. Mảng căn theo chỉ số câu của bài
   (`practice` hoặc `questions`), `null` ở câu đã có giải thích sẵn thật.
2. **Nội dung mỗi giải thích** (30–420 ký tự): vì sao đáp án đúng khớp đề/bài,
   các đáp án còn lại sai ở đâu hoặc cách nhận ra lần sau khi xác định được;
   trích ngắn tiếng Nhật để đối chiếu. Không bịa căn cứ ngoài đề, đoạn văn,
   lời thoại và kiến thức của bài. Câu đơn giản giữ ngắn gọn.
3. **Manifest** khai báo `explanations.json` cho cả 5 kỹ năng; đi đúng đường
   enrichment hiện có (tải song song khi mở kỹ năng, optional, vào offline
   pack qua `enrichmentFiles`, không vào app shell, không precache).
4. **Validator** căn mảng theo `practice || questions` (trước đây chỉ
   `questions`, nên file của Kanji/Từ vựng/Ngữ pháp sẽ bị báo lệch) và vẫn cấm
   authored cho câu `unverified`, giới hạn 420 ký tự, markup furigana sạch.
5. **Hợp đồng hiển thị giữ nguyên v95/v96**: có giải thích sẵn thì hiện ngay,
   không gọi AI; câu đơn giản đúng không hiện khối; câu đơn giản sai hiện phần
   soạn sẵn thay vì chờ AI. Không đổi prompt/options/đáp án/chấm/FSRS/sổ lỗi.
   Ngoại lệ duy nhất phát hiện khi soạn: `k8d7:q0` không có lựa chọn nào là
   cách đọc đúng おおぜい của 大勢 (lựa chọn đáp án ghi おおいぜい, thẻ từ của
   bài ghi おおぜい) — sửa typo lựa chọn đó, giữ nguyên chỉ số đáp án.

## Ngoài phạm vi (nói rõ với QUANG)

- 160 câu ngữ pháp `unverified`: vẫn không giải thích (đáp án chưa kiểm chứng,
  giải thích theo đáp án đoán có thể dạy sai). Muốn phủ nốt phải kiểm chứng đáp
  án với sách trước.
- Câu đề thi thật (31 đề, dữ liệu trong DB `exam_content`) và câu AI tự sinh:
  vẫn dùng gia sư AI khi cần. Phủ đề thi là một đợt riêng có kiểm chứng DB,
  không trộn vào bản này.
- Không viết lại 1.300 giải thích/kiến thức đã có sẵn; không đổi quota/prompt
  gia sư, không migration, không Edge Function.

## Hiệu năng / tương thích / rollback

- Ba file enrichment mới + phần lấp Đọc/Nghe: tải lười theo kỹ năng như dữ liệu
  sách khác, không nới ngân sách shell/CSS. Đo dung lượng từng file khi phát
  hành và ghi vào backlog.
- Enrichment thiếu/hỏng: câu giữ derived/anchor/locator cũ và đường AI cũ, bài
  vẫn mở (hành vi v70). App cũ bỏ qua enrichment của kỹ năng chưa khai báo.
- Rollback: revert commit v97 rồi bump version; dữ liệu học không đổi.

## Test viết trước / nghiệm thu

- Test đỏ trước: manifest chưa khai báo cho Kanji/Từ vựng/Ngữ pháp, 514 câu
  chưa `hasReadyExplanation`.
- Unit khóa: cả 5 kỹ năng khai báo enrichment; mọi file căn đúng số câu; mọi
  authored 30–420 ký tự, markup sạch, không authored cho `unverified`; **mọi
  câu sách đã kiểm chứng đều `hasReadyExplanation`** (0 câu phải gọi AI trong
  luồng sách); mẫu câu từng phải chờ AI nay render phần soạn sẵn, không có
  vùng AI.
- Cập nhật kỳ vọng v70 cũ (chỉ Đọc/Nghe có enrichment) thành cả 5 kỹ năng.
- `npm run check` (gồm `validate:data`), coverage, e2e liên quan; kiểm tra
  trực quan 360/390/768/1440 nếu chạm hiển thị (bản này không đổi UI/CSS).
- PR → CI xanh → merge → xóa branch → kiểm chứng production v97 → đánh dấu
  feedback #7 fixed kèm trả lời nêu phạm vi thật → đóng issue #11 kèm bằng
  chứng.
