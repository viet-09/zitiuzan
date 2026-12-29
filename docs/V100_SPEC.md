# v100 — Gợi ý đáp án gần đúng ngay lúc sai

Nguồn: daily upgrade 2026-12-29, GitHub issue #17. Production v99, main
`954f9dd`, không open issue/PR, không feedback mới (mới nhất #7 đã fixed).

## Hiện trạng

- 28 cặp dễ nhầm biên soạn tay (v71, `data/confusable-pairs.json`: 8 kanji,
  10 từ vựng, 10 ngữ pháp) kèm thẻ tương phản đầy đủ chỉ hiện ở Sổ lỗi sai.
  Bằng chứng nhầm đã đồng bộ theo tài khoản từ v98, nhưng copy thẻ vẫn ghi
  "Bạn từng nhầm cặp này N lần trên máy này".
- Lúc trả lời sai trong bài học, phiên học, ôn tập, luyện theo dạng và kết
  quả thi thử, lớp giải thích dùng chung (`js/answer-explanation.js`) không
  phân biệt đáp án đã chọn với đáp án đúng khi hai đáp án là một cặp gần
  đúng — đúng khoảnh khắc người học cần phân biệt nhất. Giải thích soạn sẵn
  (v97) nói vì sao đáp án đúng; nó không nhắm vào đáp án nhiễu đã chọn.
- Khớp cặp hiện chỉ theo `term` chứa trong đáp án, nên câu hỏi cách đọc
  kanji (lựa chọn là cách đọc, ví dụ すてる/ひろう) không khớp được.
- Ứng viên khác đã chấm: giải thích soạn sẵn cho đề thật/160 câu grammar
  unverified (khối lượng + rủi ro đúng/sai, không an toàn trong một ngày);
  FSRS-6 (chờ dữ liệu hiệu chỉnh, cổng v72); đồng bộ sentence mining (đã
  xong từ v85 — ghi chú ứng viên cũ đã lỗi thời); diagnostics/cram giữ
  local theo quyết định riêng tư cũ.

## Tham khảo thị trường

Bunpro (chính thức, 2025-11-14, truy cập 2026-12-29): khoảng 12.000 hint
riêng cho đáp án gần đúng N3, phân biệt rõ đáp án thay thế/gần đúng với sai
hẳn để người học không kẹt trong vòng lặp đáp án tương tự. Chỉ học ý tưởng:
gợi ý nhắm đúng đáp án đã chọn, tại thời điểm sai. Chi tiết ở
`docs/MARKET_REFERENCES.md`.

## Phạm vi

1. **Gợi ý "gần đúng" một dòng** dưới lời giải, chỉ khi trả lời sai và đáp
   án đã chọn + đáp án đúng là hai phía đối nhau của một cặp đã biên soạn:
   "Gần đúng: bạn chọn **X** (nghĩa) — đáp án là **Y** (nghĩa). <cue>".
   Nội dung biên soạn sẵn, không gọi AI, không tốn quota.
2. **Cơ chế**: `renderAnswerExplanation` chèn placeholder
   `data-near-miss-hint` (kèm đáp án đúng/đã chọn đã escape) khi sai và có
   cả hai đáp án; `hydrateAnswerExplanations` nạp lười
   `js/confusable-pairs.js` + dữ liệu cặp (fetch tùy chọn như hiện tại),
   khớp và điền gợi ý; không khớp hoặc không tải được thì placeholder rỗng,
   không vỡ trang, không chữ chờ. Watcher trong `js/learning-features.js`
   kích hoạt hydrate khi có placeholder, không chỉ khi có vùng AI.
3. **Khớp theo cách đọc**: `matchConfusablePair` khớp thêm khi đáp án bằng
   đúng một cách đọc của một phía (tách theo `・`) và hai phía không chia sẻ
   cách đọc đó. Cặp cùng cách đọc (機会/機械 đều きかい) không đoán theo
   cách đọc. Khớp theo `term` giữ nguyên, gồm luật term dài thắng.
4. **Không nhân đôi ở Sổ lỗi**: nơi đã hiện thẻ tương phản đầy đủ truyền
   `nearMiss: false`; gợi ý một dòng dành cho các bề mặt còn lại.
5. **Copy hết cũ**: thẻ cặp dễ nhầm bỏ "trên máy này" (bằng chứng đã đồng bộ
   từ v98).
6. `docs/MARKET_REFERENCES.md` thêm cập nhật 2026-12-29, `docs/BACKLOG.md`
   thêm v100, bump version bằng `scripts/bump-version.mjs`, chuông báo bản
   mới thêm ghi chú v100.

## Ngoài phạm vi / quy tắc giữ nguyên

- Câu đơn giản trả lời đúng: gọn, không gợi ý, không giải thích (quy tắc
  QUANG). Trả lời đúng nói chung không có gợi ý gần đúng.
- Có giải thích soạn sẵn thì AI không giải thích lại; gợi ý là nội dung
  biên soạn nhắm đáp án đã chọn, không phải AI. Sai câu đơn giản chỉ có đáp
  án in sẵn vẫn có tutor analysis như cũ (đánh số 1. các lựa chọn khác,
  2. mẹo nhận diện, rồi ví dụ).
- Không đổi chấm điểm, FSRS, sổ lỗi, bằng chứng nhầm (vẫn đếm như cũ ở
  `countConfusion`), quota AI, schema, Edge Function, dữ liệu đồng bộ.
- Không thêm cặp mới trong bản này; độ phủ gợi ý bị giới hạn bởi 28 cặp
  hiện có — ghi rõ, không phóng đại.

## Hiệu năng / tương thích / rollback

- `js/confusable-pairs.js` và `data/confusable-pairs.json` đã có trong
  shell; nạp lười chỉ khi có câu sai cần xét, không vào first-screen graph.
  Không nới ngân sách shell/CSS/first-screen; nếu vượt, rút gọn code/comment.
- App cũ không biết placeholder: không có dữ liệu mới nào được lưu, rollback
  là revert commit v100 rồi bump version.
- Accessibility: gợi ý là đoạn văn thường trong vùng `role="status"` sẵn có
  của lời giải; không thêm nút, không đổi focus.

## Test viết trước / nghiệm thu

- `tests/near-miss-hint-v100.test.mjs` đỏ trước: placeholder chỉ khi sai +
  đủ hai đáp án + không tắt; đúng/tắt/thiếu đáp án thì không; khớp theo
  cách đọc khác nhau, không khớp khi cùng cách đọc; render gợi ý nêu phía
  đã chọn/đúng + cue và escape HTML; thẻ bỏ "trên máy này"; watcher xét
  placeholder; Sổ lỗi truyền `nearMiss: false`.
- Cập nhật kỳ vọng cũ ở `tests/confusable-pairs-v71.test.mjs` (copy thẻ).
- `npm run check` xanh (gồm validate + version), coverage, e2e liên quan nếu
  có Chromium local (không có thì CI chạy).
- PR → CI xanh → merge → xóa branch → production phục vụ v100
  (`n2-journal-v100`, assets `?v=100`) → đóng issue #17 kèm bằng chứng.
- Chưa kiểm chứng được: thiết bị thật, đăng nhập thật trên production, tần
  suất gợi ý thực tế theo lỗi sai của người học (ghi rõ trong báo cáo).
