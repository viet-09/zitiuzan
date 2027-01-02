# v112 — Câu ví dụ soạn sẵn đợt 2 cho từ vựng

Issue #41. Daily upgrade 2027-01-02, base v111 (`f096028`).

## Hiện trạng đã đo (v111)

- Production `n2-journal-v111`, main `f096028`, 0 issue/PR mở trước lượt này,
  feedback mới 0 (mốc #8; đọc chỉ-đọc qua đường dùng chung của
  feedback-watch, không ack).
- Câu ví dụ từ vựng: 310/1.478 mục có ví dụ (67 sẵn trong sách + enrichment
  tái dùng chắc chắn của v109); 1.168 mục chưa có. Hợp chất kanji 823/2.107,
  near-miss 211/3.703. Câu ví dụ hiện ở feedback sau khi trả lời trong drill
  từ vựng, nạp lười qua manifest enrichment, không vào app shell.
- Shell budget cực chặt (v107 còn ~247 byte trống dưới trần 2.950.000) nên
  tính năng JS mới phải bù cắt comment tương đương; dữ liệu nạp lười không
  tốn shell và không tốn lượt AI.

## Tham khảo thị trường (nguồn chính thức, truy cập 2027-01-02)

- Bunpro News 12/2026: Stories có chữ bấm được để tra ngữ pháp/từ vựng trong
  ngữ cảnh; giải thích kèm câu ví dụ cho từng sắc thái. https://bunpro.jp/news
- WaniKani Blog (Product/Content 2026): cập nhật nội dung hằng tháng, thêm
  câu ngữ cảnh và từ ghép thường gặp. https://blog.wanikani.com/category/product/
- Bài học: mỗi từ cần một câu ngữ cảnh thật để dùng được, không chỉ nghĩa
  đơn lẻ. Chỉ học ý tưởng, không sao chép giao diện/nội dung/thương hiệu.

## Phạm vi

1. Soạn sẵn 256 câu ví dụ (32 mục/tuần × 8 tuần, lấy theo thứ tự bài trong
   số mục chưa có ví dụ) cho từ vựng, mỗi câu kèm dịch Việt.
2. Nguồn authored riêng `data/book/vocabulary.examples.authored.json`, khóa
   `"<lessonId>:<index>": [jp, vi]`. Builder `build-v109-enrichment.mjs` hợp
   nhất vào `vocabulary.examples.json` **chỉ lấp ô trống**; authored nhắm vào
   ô đã có ví dụ hoặc mục không tồn tại là lỗi build (ném lỗi), không ghi đè
   âm thầm.
3. Mỗi câu authored phải qua cùng cổng chắc chắn như v109:
   `validExampleSentence` (8–45 ký tự mặt chữ, câu tự đứng được) và
   `strictExampleMatch` với một form của mục (furigana tại đúng vị trí xác
   nhận cách đọc), dịch Việt không rỗng.
4. Chất lượng theo chuẩn QUANG 2027-01-01: câu đời thường/công việc mức N2,
   dùng đúng sắc thái và kết hợp từ (collocation) của từ, dịch Việt tự nhiên;
   không câu máy móc kiểu "X là quan trọng", không lặp một mẫu cho nhiều từ.
   Kiểm tra chéo độc lập một mẫu hệ thống + mọi câu bị validator gắn cờ.

## Ngoài phạm vi

- Không đổi FSRS, chấm điểm, sync, schema, Edge Function, quota AI, chính
  sách giải thích; không nới shell/CSS budget; không xóa test.
- Không soạn ví dụ cho hợp chất kanji/near-miss trong bản này (ứng viên sau).
- 203 câu nghe đề thật thiếu transcript và 160 câu d7 chưa kiểm chứng giữ
  nguyên (thiếu nguồn thì không bịa).

## Tương thích / rollback

- Client cũ bỏ qua ô ví dụ mới; dữ liệu học không đổi dạng. Rollback: revert
  commit v112 rồi `node scripts/bump-version.mjs`.
- Materialized `vocabulary.examples.json` phải khớp đúng builder (test v109
  hiện hành vẫn khóa điều này; ratchet vocabAfter cập nhật lên số mới).

## Tiêu chí nghiệm thu (test)

1. Test đỏ trước: `tests/v112-vocab-examples.test.mjs` — authored file tồn
   tại, ≥256 mục, mọi câu qua validator + strict match + có dịch Việt,
   không trùng khóa, builder lấp đúng ô trống và ném lỗi khi authored nhắm
   ô đã có ví dụ; bao phủ từ vựng ≥566/1.478.
2. Ratchet v109 cập nhật vocabAfter theo số đo thật; kanji/near-miss không
   giảm.
3. `npm run check` + `npm run test:coverage` xanh local; ngân sách shell
   không đổi trần; PR CI xanh; production `n2-journal-v112`, assets `?v=112`.
4. Chưa kiểm chứng: thiết bị thật/signed-in production (ghi rõ, không tuyên
   bố đã test máy thật).
