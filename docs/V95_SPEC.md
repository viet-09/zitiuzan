# v95 — Rút gọn giải thích đáp án

Nguồn: yêu cầu trực tiếp của QUANG trong chat ngày 2026-12-23 21:36 JST, GitHub issue #6. Bản này release sau feedback #3/issue #5; nếu main đã tiến qua v94 thì rebase lên main mới và giữ version kế tiếp tương ứng.

## Vấn đề trên v93

Ảnh QUANG gửi cho thấy một câu nhận diện đơn giản vẫn hiện khối “VÌ SAO ĐÚNG?”, copy “Chưa có giải thích sẵn cho câu này. Nguồn trong bài ở dưới để bạn đối chiếu — đây không phải lời giải thích.”, tiêu đề “Nguồn trong bài để đối chiếu”, rồi gia sư phân tích đủ 4 mục. v93 cũng gọi AI cho mọi câu sai kể cả khi đã có giải thích sẵn, và gọi AI bổ sung cho câu đúng khi lý do sẵn bị coi là mỏng. Điều đó tốn quota và làm màn hình sau khi chấm dài hơn giá trị học tập của câu đơn giản.

## Quy tắc mới

1. **Câu đơn giản không giải thích.** Câu nhận diện một đáp án — nghe ngắn rồi chọn, đọc kanji/chọn cách đọc, nhận diện từ vựng ngắn tương tự — không hiện khối giải thích và không gọi AI. Verdict/đáp án đúng của bề mặt hiện tại vẫn giữ; nút “Báo câu này” ở câu sai vẫn giữ vì đó không phải giải thích.
2. **Có giải thích sẵn thì không gọi AI lại.** Giải thích authored thật, ghi chú sửa lỗi thật, hoặc kiến thức derived từ sách (mục cần nhớ/cách nối/nghĩa) đều tính là đã có giải thích, kể cả ngắn/mỏng. Chỉ hiện phần sẵn đó. Locator, fallback và anchor trích đoạn đứng một mình không phải giải thích thật.
3. **Chưa có giải thích sẵn ở câu không đơn giản:** bỏ copy “Chưa có giải thích sẵn...”, bỏ tiêu đề/khối “Nguồn trong bài để đối chiếu” và không hiện trích nguồn trong UI giải thích. Gia sư tự động chỉ trả:
   - `3. Các đáp án còn lại:` phân tích đáp án nhiễu đáng chú ý, khi nào đáp án sai mới dùng được/đúng, phân biệt đúng nghĩa nhưng sai ngữ pháp/cách nối;
   - `4. Cách nhận ra lần sau:` một dấu hiệu ngắn;
   - `Ví dụ:` một ví dụ ngắn kèm dịch tiếng Việt nếu phù hợp.
   Không có mục 1 “vì sao đáp án đúng”, không mục 2 “lựa chọn của tôi”, không dòng “Bạn chọn” trong khối tự động. Prompt, parser/UI và cache đều phải khóa điều này; đáp án AI cũ 4 mục không được hiện lại mục 1/2.

## Định nghĩa câu đơn giản

Classifier dùng chung trong `js/answer-explanation.js`, nhận metadata từ bề mặt gọi: `categoryId`, `questionType`, `kind`, prompt, options, passage/context, evidence, lessonId. Ưu tiên metadata dạng câu hơn suy đoán độ dài.

- Không bao giờ đơn giản: `kind` multi/order/written; category grammar/reading; dạng ngữ pháp, đọc hiểu, chọn từ theo ngữ cảnh/cách dùng, nghe nhiệm vụ/ý chính/khái quát/tổng hợp; prompt dài, lựa chọn dài, passage/evidence dài.
- Đơn giản khi là nhận diện ngắn: category kanji/vocabulary/listening hoặc dạng đọc Hán tự/cách viết/cấu tạo từ/từ gần nghĩa/nghe phản xạ nhanh, với 2–6 lựa chọn ngắn, prompt ngắn và không có đoạn văn/hội thoại dài đi kèm.
- Nghe: chỉ đơn giản khi metadata là nghe ngắn/phản xạ nhanh hoặc ngữ cảnh/transcript đi kèm ngắn. Nghe câu dài/hội thoại, transcript/passage dài hoặc dạng nghe hiểu dài không bị tắt giải thích.
- Metadata thiếu (câu AI tạo, một số bề mặt cũ): chỉ suy đoán đơn giản khi prompt và mọi lựa chọn đều rất ngắn, không passage/evidence dài, không chỗ trống ngữ cảnh. Thiếu chắc chắn thì giữ giải thích như cũ, tránh tắt nhầm câu cần phân tích.
- Drill từ vựng listen/meaning/reading là nhận diện đơn giản; cloze theo ngữ cảnh và type tự gõ không tự động coi là đơn giản chỉ vì ngắn. Drill kanji nhận diện ngắn là đơn giản; grammar drill không đơn giản.

## Kiến trúc

- `buildAnswerExplanation` ghi `simple`, `hasReadyExplanation` và không tạo copy fallback/locator. `explanationNeedsTutor(model)` chỉ đúng khi không đơn giản và chưa có giải thích sẵn thật.
- `renderAnswerExplanation`: câu đơn giản chỉ trả nút báo câu nếu sai; có giải thích sẵn chỉ render phần sẵn (+ anchor evidence khi đi kèm giải thích thật); chưa có sẵn chỉ render vùng AI loading/ready/error và nút báo câu nếu sai.
- Context AI tự động mang `focus.explainFormat = "distractors"`; server sanitize trường này và prompt `tutor.explain` nhánh tự động chỉ yêu cầu mục 3/4 + ví dụ. Hội thoại gia sư thủ công không mang format này nên giữ nguyên khả năng giải thích đầy đủ khi người học chủ động hỏi.
- Client trim output AI tự động: nếu server/cache cũ trả 4 mục, cắt bỏ mọi thứ trước mục 3. Cache key client gồm format; bump `PROMPT_VERSION` để cache server cũ không che prompt mới.
- Áp dụng nhất quán: bài học/quiz, phiên học, ôn tập, sổ lỗi, luyện theo dạng, thi thử luyện/kết quả, grammar/kanji/vocab drill, câu AI tạo. Kết quả thi câu đúng đơn giản không hiện details “Vì sao đúng?” rỗng.
- Danh sách sổ lỗi không tự gọi AI hàng loạt như cũ: chỉ hiện giải thích sẵn thật; locator/fallback không còn spam copy.

## Hiệu năng, quota, tương thích

- Giảm gọi AI là mục tiêu: câu đơn giản 0 AI, có sẵn 0 AI, chỉ câu không đơn giản chưa có sẵn mới gọi. Tải lười, tối đa 2 request, cache theo câu+lựa chọn+format giữ nguyên.
- Không đổi chấm điểm, FSRS, sổ lỗi, điểm thi, dữ liệu cũ, offline cốt lõi, accessibility hay ngân sách shell/CSS. AI lỗi/hết quota/offline/chưa đăng nhập: verdict vẫn nguyên, hiện trạng thái ngắn, không bịa giải thích, không chặn tiếp tục.
- Client mới gặp server cũ: parser vẫn cắt mục 1/2. Server mới gặp client cũ: prompt mặc định cũ giữ nguyên cho hội thoại thủ công; cache version mới tránh trả format cũ cho format mới.

## Test viết trước

- Unit classifier: nghe ngắn/kanji/vocab ngắn là đơn giản; nghe dài, đọc hiểu, grammar, cloze ngữ cảnh, multi/order/written không đơn giản; metadata thiếu chỉ đơn giản khi rất ngắn.
- Unit render/quyết định AI: đơn giản không khối/không AI; authored/derived ngắn không AI; locator/none/anchor-only không copy fallback/locator, có AI format distractors; trim output 4 mục thành 3/4+ví dụ.
- Unit prompt server: format distractors chỉ mục 3/4+ví dụ, không mục 1/2; manual không format giữ 4 mục; sanitize format lạ bị bỏ; prompt version đổi.
- E2E fake backend: câu đơn giản không gọi AI/không khối; câu không đơn giản chưa có sẵn hiện AI rút gọn và không copy cũ; có sẵn không gọi AI. Kiểm tra PC/điện thoại, overflow/axe liên quan.
- `npm run check`, coverage, e2e liên quan rồi CI đầy đủ. Không xóa test/nới budget; chỉ cập nhật kỳ vọng cũ mà yêu cầu này thay thế.

## Release và rollback

- Chỉ chốt version/PR/merge/release sau feedback #3/issue #5 xong; rebase lên main mới nếu cần, dùng version kế tiếp, cập nhật backlog/release notes/spec theo version thật.
- PR → CI xanh → merge → xóa branch → kiểm chứng production service worker/assets. Deploy `gemini-proxy` vì prompt đổi; kiểm chứng version/ACTIVE/JWT và unauthenticated 401.
- Đóng issue #6 qua PR. Không tạo/mark app_feedback cho yêu cầu chat này.
- Rollback: revert commit bản này rồi bump version; deploy lại `gemini-proxy` bản trước. Không migration, không mất dữ liệu học.
