# Spec v61 — Giải thích tức thì sau câu sai

> Trạng thái: **Spec đã duyệt ngày 2026-12-21 — bản vá producer/tích hợp đang thực hiện theo spec → test → code; chưa merge/deploy.**

## 1. Mục tiêu

Giúp người học đã đăng nhập hiểu ngay vì sao đáp án đúng và vì sao lựa chọn của mình chưa đúng, ngay trong luồng học hiện tại, mà không phải rời phiên học/ôn tập để hỏi gia sư cho mọi câu sai.

Kết quả mong muốn:

- Sau khi trả lời sai, người học thấy một giải thích ngắn, đáng tin cậy và gắn với đúng câu/mục kiến thức.
- Đọc hiểu và nghe hiểu chỉ ra bằng chứng trong đoạn văn/lời thoại khi dữ liệu có sẵn.
- Người học vẫn chuyển câu nhanh bằng chuột, cảm ứng hoặc bàn phím như hiện tại.
- Sổ lỗi, FSRS, điểm số, đồng bộ và offline không bị thay đổi ngoài ý muốn.
- AI là lớp bổ sung do người học chủ động gọi, không tự chạy và không tự tiêu quota.

## 2. Đối tượng và nguyên tắc

- Đối tượng chính: người học đã đăng nhập, đang học trên PC hoặc điện thoại.
- Không tối ưu riêng cho khách xem thử trong phiên bản này; nhưng không được làm hỏng chế độ xem thử hiện có.
- Tuân thủ `.impeccable.md`: một hành động học rõ ràng, vòng lặp khép kín, nội dung là nhân vật chính, khích lệ không trừng phạt, chỉ số phải dẫn tới quyết định.
- Tuân thủ `docs/DESIGN_TYPO.md`: typography-first, giấy ấm/mực/vermillion, phẳng, đường kẻ mảnh, bo góc rất nhẹ; không card lồng card, không gradient trang trí, không neon.
- Tuân thủ `docs/COPY_GLOSSARY.md`: giao diện tiếng Việt có dấu; tiếng Nhật có `lang="ja"`; tiếng Anh nguồn có `lang="en"` và nhãn `EN ·` khi hiển thị như nghĩa/phụ chú; CTA trợ giúp dùng “Hỏi gia sư về lỗi này”.

## 3. Phạm vi

### Trong phạm vi

1. Phiên học hằng ngày (`session-page.js` và các bước luyện liên quan).
2. Ôn tập FSRS/thẻ nhớ (`review.js` và module câu hỏi dùng chung).
3. Luyện tập trong bài học (`lesson.js`, `quiz-items.js` và các drill dùng cùng hợp đồng câu hỏi nếu khả thi).
4. Xem lại câu sai của thi thử ở chế độ Luyện/sau khi nộp, chỉ bổ sung giải thích nếu dữ liệu đã được phép hiển thị.
5. Sổ lỗi sai hiển thị lại giải thích đã gắn với câu, nếu dữ liệu hiện có cho phép mà không cần migration lớn.
6. PC và điện thoại, sáng/tối, bàn phím/cảm ứng, reduced motion.

### Ngoài phạm vi

- Không thay đổi thuật toán FSRS, lịch ôn, cách tính điểm, readiness hoặc luật Thi thật.
- Không tự động gọi AI sau mỗi câu sai.
- Không tạo hệ thống nội dung giải thích mới cho toàn bộ 233 bài trong một lần nếu dữ liệu hiện có chưa đủ; v61 phải có fallback trung thực.
- Không migration Supabase nếu có thể đạt mục tiêu bằng dữ liệu client/hiện có. Nếu phát hiện bắt buộc phải đổi schema, dừng lại và cập nhật spec + kế hoạch deploy/rollback trước khi code.
- Không redesign dashboard, pet, onboarding hoặc chế độ xem thử.

## 4. Hành vi người dùng

### 4.1. Khi trả lời đúng

- Giữ phản hồi đúng hiện tại.
- Có thể hiện một dòng củng cố ngắn nếu dữ liệu giải thích đã có sẵn, nhưng không làm chậm việc chuyển câu và không ép người học đọc thêm.
- Không tự mở panel lớn, không tự gọi AI.

### 4.2. Khi trả lời sai

Thứ tự hiển thị:

1. Trạng thái sai rõ ràng nhưng không gây cảm giác trừng phạt.
2. Đáp án đúng.
3. Giải thích ngắn:
   - vì sao đáp án đúng;
   - nếu xác định được, vì sao lựa chọn đã chọn dễ nhầm hoặc chưa phù hợp;
   - nghĩa/cách đọc/mẫu ngữ pháp liên quan nếu thuộc mục kiến thức đó.
4. Bằng chứng:
   - Đọc hiểu: trích đoạn/câu chứa căn cứ, làm nổi bật phần liên quan nhưng không che mất ngữ cảnh.
   - Nghe hiểu: câu trong lời thoại chứa căn cứ; chỉ hiện ở thời điểm luật hiện tại cho phép xem lời thoại/đáp án.
   - Hán tự/từ vựng/ngữ pháp: mục kiến thức, cách đọc, nghĩa và ví dụ liên quan nếu có.
5. Hành động tiếp theo:
   - CTA chính: tiếp tục câu kế tiếp theo luồng hiện tại.
   - CTA phụ: “Hỏi gia sư về lỗi này”.
   - Nếu luồng hiện có hỗ trợ làm lại/ôn lại, giữ nguyên vị trí và ý nghĩa; không tạo hai CTA cạnh tranh.

### 4.3. Nguồn giải thích và fallback

Ưu tiên theo thứ tự:

1. Giải thích đã biên soạn trong dữ liệu câu/bài.
2. Giải thích suy ra xác định từ mục kiến thức: nghĩa, cách đọc, cấu trúc, ví dụ, bằng chứng đoạn văn/lời thoại.
3. Giải thích AI đã có trong cache hợp lệ, nếu hệ thống hiện tại đã có và không cần gọi mạng mới.
4. Nếu chưa có giải thích đáng tin cậy: nói rõ “Chưa có giải thích sẵn cho câu này” và hiện CTA “Hỏi gia sư về lỗi này”. Không bịa giải thích, không hiện markup thô, không hiện lỗi kỹ thuật.

AI chỉ chạy khi người học bấm CTA. Trạng thái chờ/lỗi/quota của AI giữ nguyên hợp đồng hiện tại, trừ copy cần sửa để đúng ngữ cảnh đăng nhập.

### 4.4. PC

- Giải thích nằm trong cột nội dung hiện tại; không mở modal cho mỗi câu sai.
- Phím số chọn đáp án, phím chuyển câu và focus hiện tại không bị phá vỡ.
- Sau khi chấm, focus không nhảy bất ngờ; screen reader nhận được trạng thái đúng/sai và đáp án đúng qua live region phù hợp.
- Hover không phải cách duy nhất để xem giải thích.

### 4.5. Điện thoại

- Giải thích đọc được ở 360px mà không tràn ngang, không bị bottom nav/pet che CTA chính.
- Touch target tối thiểu 44px.
- Nội dung dài có thể cuộn tự nhiên trong trang; không tạo vùng cuộn lồng nhau khó dùng.
- Khi bàn phím ảo mở ở câu nhập liệu, đáp án/giải thích/CTA vẫn truy cập được.
- Không tự phát âm thanh, không animation gây chuyển động mạnh; tôn trọng `prefers-reduced-motion`.

## 5. Hợp đồng dữ liệu đề xuất

Không bắt buộc đổi schema dữ liệu sách trong v61. Lớp trình bày nên chuẩn hóa dữ liệu hiện có thành một model thuần, ví dụ:

```js
{
  source: 'authored' | 'derived' | 'cached-ai' | 'none',
  correctAnswer: '...',
  chosenAnswer: '...',
  whyCorrect: '...',
  whyChosenWrong: '...', // optional
  evidence: {
    text: '...',
    highlight: '...', // optional
    lang: 'ja'
  },
  knowledge: {
    type: 'kanji' | 'vocabulary' | 'grammar' | 'reading' | 'listening',
    title: '...',
    reading: '...',
    meaningVi: '...'
  }
}
```

Quy tắc:

- Mọi trường giải thích đều optional để tương thích dữ liệu cũ.
- Không lưu thêm dữ liệu cá nhân nếu chưa cần.
- Không thay đổi khóa thẻ nhớ/FSRS. Nếu sửa cách đọc của từ đã có thẻ, phải tuân thủ cơ chế `cardIdentity` hiện hành.
- Escape mọi nội dung trước khi render; không chèn HTML thô từ dữ liệu/AI.
- Furigana phải render đúng hoặc bị loại bỏ an toàn; tuyệt đối không lộ markup như `{漢字|かんじ}` cho người học.

## 6. Kiến trúc triển khai dự kiến

- Ưu tiên một module thuần, dễ test, để chuẩn hóa/chọn giải thích; tên cuối cùng quyết định sau khi đọc kỹ các module câu hỏi hiện tại.
- UI dùng chung một component/render helper cho các bề mặt trong phạm vi, tránh sao chép logic ở `session-page.js`, `review.js`, `lesson.js` và exam review.
- CSS đặt trong file hiện hành phù hợp, dùng design token sẵn có; không inline style trình bày.
- Nếu thêm module mới, phải đưa vào `APP_SHELL` của `sw.js`, đồng bộ `?v=61` bằng script bump version và cập nhật test ngân sách/module URL.
- Không thêm dependency runtime mới nếu không có lý do rõ ràng trong spec cập nhật.

## 7. Không downgrade — cổng chất lượng

Bản v61 chỉ được phát hành khi tất cả điều kiện sau đạt:

- Toàn bộ test hiện có vẫn pass; test mới cho v61 pass.
- `npm run check`, `npm run test:coverage`, `npm run test:e2e` pass.
- Nếu chạm backend/schema: DB test trên Postgres thật pass và có rollback đã kiểm chứng.
- Ngân sách hiện hành không bị nới lỏng: JS màn hình đầu, tổng CSS và app shell không vượt giới hạn v60; mục tiêu là không tăng đáng kể, ưu tiên giảm.
- Không thêm request mạng bắt buộc sau mỗi câu trả lời; không tự gọi AI.
- Không làm chậm thao tác chọn đáp án/chuyển câu một cách cảm nhận được trên điện thoại tầm trung.
- Axe không có lỗi serious/critical mới; overflow sweep 360/390/430/768px pass.
- Kiểm tra trực quan 360px, 390px, 768px, 1440px; sáng/tối; PC dùng bàn phím; điện thoại dùng cảm ứng.
- Dữ liệu học cũ, hàng đợi offline, chuyển tài khoản, resume phiên/thi và service worker update vẫn hoạt động.
- Có đường rollback về v60 mà không mất dữ liệu học.

## 8. Kế hoạch test viết trước

### Test đơn vị/model

- Chọn đúng nguồn giải thích theo thứ tự ưu tiên.
- Câu không có giải thích trả fallback trung thực, không bịa nội dung.
- Đáp án đúng/sai, lựa chọn đã chọn và bằng chứng được chuẩn hóa đúng cho từng kỹ năng.
- Nội dung chứa HTML/script/markup furigana được escape hoặc render an toàn.
- Dữ liệu cũ thiếu trường mới vẫn hoạt động.
- Không thay đổi khóa FSRS/sổ lỗi khi gắn giải thích.

### Test tích hợp/E2E

- Phiên học: trả lời sai hiện đáp án + giải thích; chuyển câu bằng chuột/cảm ứng/bàn phím.
- Ôn tập: giải thích không làm thay đổi nút chấm độ nhớ/lịch ôn.
- Bài học: luyện tập sai hiện giải thích và CTA gia sư đúng ngữ cảnh.
- Đọc hiểu: bằng chứng được làm nổi bật; nghe hiểu chỉ hiện lời thoại ở thời điểm được phép.
- Thi thật: không lộ giải thích/đáp án trước thời điểm luật hiện tại cho phép.
- AI không tự chạy; chỉ chạy sau khi bấm “Hỏi gia sư về lỗi này”.
- Offline: giải thích có sẵn vẫn xem được; CTA AI báo trạng thái phù hợp, không làm mất tiến độ.
- Điện thoại 360/390px: không tràn ngang, CTA không bị pet/bottom nav che; PC 1440px: focus và phím tắt giữ nguyên.
- Sáng/tối, reduced motion, screen reader live region và axe.

### Test hồi quy bắt buộc

- Đăng nhập/chuyển tài khoản, preview không bị hỏng.
- Hoàn thành bài, phiên học, FSRS, sổ lỗi, thi thử, gia sư, voice, thống kê và hồ sơ.
- Service worker precache/update, offline reopen, resume exam/session.
- Ngân sách JS/CSS/app shell và đồng bộ `?v=`.

## 9. Tiêu chí nghiệm thu

- [ ] Mọi bề mặt trong phạm vi dùng cùng quy tắc giải thích/fallback.
- [ ] Câu sai có giải thích sẵn hiển thị đúng nội dung, đúng ngôn ngữ và đúng bằng chứng.
- [ ] Câu chưa có giải thích không bịa nội dung và có CTA gia sư rõ ràng.
- [ ] Không tự gọi AI, không tự tiêu quota.
- [ ] Không thay đổi chấm điểm, FSRS, sổ lỗi, readiness hoặc luật Thi thật.
- [ ] PC/điện thoại, sáng/tối, bàn phím/cảm ứng đều đạt kiểm tra trực quan.
- [ ] Toàn bộ cổng chất lượng ở mục 7 đạt và bằng chứng được ghi vào backlog.
- [ ] README/OPERATIONS/backlog được cập nhật nếu hành vi người học hoặc vận hành thay đổi.
- [ ] Version được bump bằng script của dự án và cache/service worker được kiểm chứng.

## 10. Quyết định mặc định đã duyệt

1. Mức bao phủ tối thiểu của giải thích có sẵn trong v61 là bao nhiêu phần trăm câu sai ở phiên học/ôn tập?
2. Khi trả lời đúng, có hiện dòng củng cố ngắn hay giữ nguyên hoàn toàn để chuyển câu nhanh nhất?
3. Giải thích AI sau khi người học bấm có cần lưu lại vào sổ lỗi để lần sau xem offline không, hay giữ như luồng gia sư hiện tại?

Quyết định áp dụng cho v61: ưu tiên bao phủ phiên học/ôn tập trước; trả lời đúng giữ nguyên; AI không lưu thêm dữ liệu cá nhân trong v61.


## 11. Bản vá sau audit độc lập (trước merge)

Audit sau v66 xác nhận lớp hiển thị đã có nhưng producer và hai bề mặt còn thiếu. Bản vá này là một commit sửa riêng trên cùng branch, không đổi phạm vi sản phẩm đã duyệt:

1. **Producer xác định từ dữ liệu sách** (`js/answer-explanation-producer.js`, module thuần):
   - Chỉ dùng nội dung bài/tuần và gloss tiếng Việt đã resident; không fetch thêm category, không AI, không ghi state.
   - Thứ tự: authored → exact unique → stem/context unique → evidence anchor → locator nguồn (đọc/nghe) → fallback trung thực.
   - Ambiguous, cùng title khác gloss, kana ngắn khớp substring, cụm ví dụ thiếu ngữ cảnh, hậu tố ngữ pháp generic và câu `unverified` phải fallback hoặc bỏ gloss; không đoán.
   - Bài ôn cuối tuần (d7) được dùng pool cả tuần cùng kỹ năng; bài thường chỉ dùng pool trong bài.
   - Reading/listening chỉ gọi là bằng chứng khi có anchor duy nhất trong một dòng ngắn; còn lại là locator “Nguồn trong bài để đối chiếu”, thu gọn và không khẳng định đó là căn cứ.
   - Độ phủ phải đo trên 1.974 câu sách và ghi authored/derived mạnh/locator/fallback theo kỹ năng trong backlog. Mẫu số gradable loại 160 câu grammar `unverified` không bao giờ bị chấm sai.
2. **Suy ra lại thay migration:** giải thích câu sách được suy ra lại từ `lessonId:qN` + nội dung bài khi hiển thị/ghi nhận. Không thêm cột Supabase. Merge sync phải cứu `explanation/evidence/knowledge` local khi bản remote thắng nhưng thiếu các trường này và danh tính câu còn khớp; whitelist sync giữ nguyên. `evidence/knowledge` lưu local phải được normalize/cap để không phình record.
3. **Sổ lỗi:** danh sách và drill choice/card dùng cùng lớp giải thích; chỉ hiện khi có authored/derived/locator thật, không spam fallback cho mọi item. Form drill đã hiện trong câu hỏi thì không nhân đôi. Listening-mark và thẻ thi thử đã nhúng giải thích vào mặt sau không render trùng.
4. **Exam practice check:** `exam-check` chỉ trả `explanation/referenceNote` khi người học đã trả lời, đang ở chế độ Luyện qua luồng check hiện hữu và trả lời sai. Không đưa explanation vào `sanitizeExamContent`, không trả cho câu đúng/trống/ungradable, không đổi quota/sitting marking. Client lưu explanation trong snapshot practice có cap và render bằng lớp dùng chung; Thi thật không gọi check và không hiện giải thích sớm.
5. **Không lộ trước khi trả lời:** producer model không serialize vào DOM trước khi chấm. Dữ liệu authored hiện hữu trong `data-explanation` không được nhân rộng sang derived/evidence.
6. **Cổng nghiệm thu bổ sung:** test producer/coverage dữ liệu thật, notebook list/drill, exam practice/real secrecy, sync merge/whitelist, snapshot resume; toàn bộ unit/coverage/e2e/CI và trực quan 360/390/768/1440px sáng/tối phải pass trước khi coi v61–v66 hoàn tất.

### Kết quả đo độ phủ producer (2026-12-21, dữ liệu thật 1.974 câu)

| Kỹ năng | Tổng | Authored | Exact | Stem | Anchor | Mạnh | Locator | Fallback | Unverified |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Hán tự | 574 | 0 | 452 | 72 | 0 | 524 | 15 | 35 | 0 |
| Từ vựng | 581 | 0 | 223 | 96 | 0 | 319 | 194 | 68 | 0 |
| Ngữ pháp | 526 | 11 | 260 | 22 | 0 | 293 | 23 | 50 | 160 |
| Đọc hiểu | 138 | 0 | 0 | 0 | 41 | 41 | 97 | 0 | 0 |
| Nghe hiểu | 155 | 0 | 0 | 0 | 8 | 8 | 142 | 5 | 0 |
| **Tổng** | **1.974** | **11** | **935** | **190** | **49** | **1.185** | **471** | **158** | **160** |

- Mẫu số gradable = 1.814 (loại 160 câu grammar `unverified` không bao giờ bị chấm sai).
- Giải thích mạnh (authored + exact + stem + anchor) = 1.185/1.814 = **65,3%** câu gradable.
- Mạnh + locator nguồn = 1.656/1.814 = **91,3%**; fallback trung thực = 158/1.814 = 8,7%.
- Locator không phải giải thích “vì sao”: UI ghi “Nguồn trong bài để đối chiếu”, thu gọn, không highlight, không gloss.
- Đây là độ phủ khớp xác định, chưa phải audit ngữ nghĩa toàn bộ; guard chống khớp sai được khóa bằng test producer. Authored explanations cho đọc/nghe theo tần suất sai thật là việc sau v66 (v70 trong `docs/AFTER_V66.md`).
- Ngân sách app shell đầy đủ tăng 2,90 → 2,95 MB có ghi lý do trong test (producer + deriver ~43 KB, chỉ route lười, phải giải thích offline); ngân sách core shell, gzip và JS màn hình đầu giữ nguyên và vẫn pass.
