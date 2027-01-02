# v109 — Câu ví dụ tái dùng chắc chắn, near-miss suy ra, drill/AI explanation

Phần của worker prep/v109c (H + I + drill/AI-explanation), base v104.
Coordinator gộp với các phần khác; không bump/release ở nhánh chuẩn bị này.
Không sửa `data/book/*.explanations.json` (lô nội dung riêng), không sửa
nhãn giải thích kanji/vocab drill (worker v110 chạm).

## Hiện trạng đã đo (v104)

- H: từ vựng có câu ví dụ sẵn 67/1.478; hợp chất kanji trong drill
  0/2.107 (mẫu số: `kanji[].words` thô của sách kanji, chưa tính
  reviewKanji). Pool câu có sẵn trong repo nhưng chưa được tái dùng:
  `data/content/vocabulary-*.json` (example jp/vi), grammar examples,
  reading/listening (content + sách), cặp dễ nhầm, câu luyện sách điền
  đáp án đúng.
- I: near-miss chỉ khớp 28 cặp curated, phủ 11/3.703 cặp
  (đáp án đúng × đáp án sai) của câu sách không phải multi-answer.
- Grammar drill: 10 mẫu thiếu `connection`
  (g7d1:0-3, g7d5:0-3, g8d5:3-4) nên feedback không có giải thích sẵn
  và tự gọi gia sư AI. Producer ưu tiên giải thích inline trong sách
  hơn authored enrichment.
- AI practice: luồng tạo câu đã kèm `explanationVi` và lưu cùng câu
  (schema bắt buộc trường, store + sync giữ), nhưng prompt chỉ đòi
  "dưới 200 ký tự vì sao đúng", validator nhận cả giải thích rỗng/cụt,
  và câu cũ thiếu giải thích trong Sổ lỗi sai tự gọi `tutor.explain`.

## H — Câu ví dụ (direct + strict, không bịa)

Builder xác định `scripts/build-v109-enrichment.mjs` materialize:

- `data/book/vocabulary.examples.json` — mảng theo lesson, căn theo thứ
  tự từ vựng phẳng (1.478 ô).
- `data/book/kanji.examples.json` — mảng theo lesson, căn theo thứ tự
  `kanji[].words` phẳng (2.107 ô).

Nạp lười theo category qua manifest enrichment (`examples.json` cho
kanji + vocabulary), như vietnamese/explanations; không vào APP_SHELL,
không nới ngân sách shell/CSS. Offline pack tự gồm qua manifest.

Pool: example jp/vi của `data/content/vocabulary-*`, grammar examples
(content + sách), reading/listening (passage/transcript/script + câu
hỏi đọc/nghe), ví dụ cặp dễ nhầm, câu luyện sách đã điền đáp án đúng,
ví dụ sẵn của từ vựng trong sách. Không dùng tầng mặt-chữ/stem mơ hồ
(cần duyệt, có dương tính giả thật).

Một câu chỉ được gán cho một form khi chắc chắn:

1. **Strict**: mặt chữ form xuất hiện trong câu và furigana tại đúng vị
   trí đó xác nhận cách đọc của form (ruby phủ trọn span, hoặc ruby
   thừa tiền/hậu tố kana tách được duy nhất, vd `{貯金して|ちょきんして}`
   cho 貯金）. Kanji không furigana, ruby phủ một phần không tách được
   （割引 trong `{割引券|わりびきけん}`), form kana dính vào từ kana dài
   hơn （ただ trong していただけ, しつけ trong しつける), form katakana
   dính katakana khác đều bị loại.
2. **Direct**: câu luyện sách điền đáp án — đáp án đúng in đúng form
   tại chỗ trống (furigana của đáp án, nếu có, phải khớp cách đọc);
   hoặc đuôi cụm từ (phrase tail) kèm từ khóa đầu cụm cùng câu
   （友達と付き合う cho 友達に付き合う）. Đuôi cụm/focus đứng một mình
   bị loại (quá chung: 小さい cho 気が小さい）.

Validator câu: chứa form, dài 8–45 ký tự mặt chữ, không ký hiệu lựa
chọn (①, a., （　）…), không latin lạ (chỉ viết tắt/đơn vị quen:
LDK, CD, km…), không tiền tố người nói (cắt `男：`… khi tách câu,
câu còn lại phải tự đứng được), không ký hiệu trang trí (=, ★, ◆…).
Dịch Việt đi kèm khi nguồn có (content-vocab/grammar); nguồn không có
dịch thì để trống, không bịa.

Hiển thị: chỉ ở feedback sau khi trả lời (không lộ đáp án câu luyện
cùng bài) — vocab drill (ưu tiên câu có dịch Việt, tránh trùng câu
cloze vừa hỏi) và kanji drill (bề mặt mới). Câu ví dụ sẵn của sách
vẫn giữ; enrichment lấp chỗ thiếu.

## I — Near-miss suy ra (0 AI)

Builder materialize `data/near-miss-index.json` (nạp lười khi có đáp án
sai, không vào shell): index từ sách (form từ vựng + hợp chất kanji →
cách đọc + gloss Việt) và bảng kanji giống nhau ≥ 0,5.

Khớp chắc chắn: cả đáp án đúng và đáp án đã chọn tra duy nhất trong
index (form mơ hồ nhiều cách đọc bị loại trừ khi furigana trong đáp án
phân giải được), và quan hệ là khác đúng một kanji hoặc cùng cách đọc.
Hint tương phản gloss Việt của hai từ theo index; cặp curated 28 vẫn
ưu tiên trước; kanji-similar ≥ 0,5 chỉ là nhãn phụ "hai chữ trông
giống nhau". Không gợi ý từ không tồn tại trong index.

## Drill explanation

- 10 mẫu grammar thiếu connection: bổ sung `connection` thật (từ ký
  hiệu form của chính sách) trong `js/grammar-meta.js`; index grammar
  và producer đều dùng, feedback drill có giải thích sẵn, hết tự gọi
  AI cho các mẫu này.
- Producer: authored enrichment thắng giải thích inline của sách.

## AI practice

- Prompt `tutor.practice`: `explanationVi` bắt buộc 2–4 câu tiếng Việt
  (vì sao đúng, vì sao đáp án nhiễu chính sai, dấu hiệu nhận diện),
  khoảng 120–400 ký tự. Validator server + client cùng luật: giải
  thích dưới 40 ký tự thì câu bị loại. Store từ chối lưu câu thiếu
  giải thích đạt chuẩn. Câu đã lưu hiện giải thích đã lưu, 0 lượt
  `tutor.explain`; câu cũ thiếu giải thích hiện nút "Hỏi gia sư" bấm
  tay, không tự gọi.

## Kết quả đo sau triển khai

- Vocab: 67/1.478 → **310/1.478** (enrichment 287 ô + ví dụ sẵn của sách,
  hợp nhất). Kanji compounds: 0/2.107 → **823/2.107**.
- Near-miss: 11/3.703 → **211/3.703** (curated + derived).
- **v113 duyệt lại**: còn 277/1.478 từ vựng (567 kể cả 290 câu viết tay của v112–v113) và
  785/2.107 Hán tự, near-miss 176/3.703. Phần bớt đi là câu đứt quãng, câu đề bài, câu chứa từ khác hoặc nghĩa khác, và cặp
  hai từ một chữ Hán không có chữ chung. Quyết định duyệt tay: `scripts/example-review.json`.
- Thấp hơn ước lượng nghiên cứu ban đầu (~365/~870/~205) ở H vì audit loại
  thêm: đuôi cụm/focus đứng một mình, direct một kanji (札 trong 一万円札
  đọc さつ), mảnh instruction/hội thoại kém. An toàn hơn khớp ước lượng;
  phần còn lại để trống chờ duyệt stem/lô nội dung, không bịa.

## Test / nghiệm thu

- `tests/v109-examples-near-miss.test.mjs` viết trước: validator +
  strict loại dương tính giả, near-miss derived/ambiguous/nonexistent,
  10 connection, producer priority, AI gate server/client/store, câu
  cũ nút hỏi tay, manifest/vercelignore/shell, và ratchet bao phủ
  chính xác trước/sau (vocab, kanji, near-miss) — không giảm.
- File materialize phải đúng output của builder (chạy lại builder là
  khớp byte).
- `npm run check`, coverage, e2e liên quan (near-miss + kanji drill
  example) nếu có Chromium local.
- Phần thiếu ghi rõ trong báo cáo: form không có câu chắc chắn trong
  pool thì để trống chờ lô nội dung/duyệt stem, không bịa câu kém.
