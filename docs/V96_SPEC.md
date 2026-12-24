# v96 — Câu sai luôn có lời giải, gia sư tự động không ăn hết lượt AI

Nguồn: lượt nâng cấp hằng ngày 2026-12-24 (ủy quyền của QUANG ngày 2026-12-24), GitHub issue #9, và ba feedback trong app của QUANG sáng 2026-12-24: #4 (đánh số lại phân tích gia sư 1, 2), #5 (chỉ có đáp án in trong sách thì giải thích giùm — câu 外国【為替】の窓口は2階です。, đáp án かわせ), #6 (thẻ lật có chuyển động lật; phím tiếp theo nằm ngang dễ bấm).

## Review và lựa chọn

- Live lúc bắt đầu: production/main v95 (`593e388`), không issue/PR mở, không release đang chạy; feedback-watch chưa xử lý #4–#6 nên lượt này giữ chỗ bằng issue #9 và ack mốc tới #6.
- v61–v95 đã phủ gần hết lộ trình sau v66 (clinic, cram, cặp dễ nhầm, cổng hiệu chỉnh, shadowing, mining + sync v85, sổ lỗi sync v86, tra từ chạm, luyện theo dạng). Giới hạn còn mở đáng làm nhất và cùng đường ống với feedback #4/#5: quota AI 240 lượt/người/ngày dùng chung, không có dự trữ cho gia sư thủ công; cache giải thích khóa theo nguyên văn prompt, TTL 24 giờ dù nội dung sách tĩnh. Ứng viên dự phòng: đồng bộ diagnostics/clinic/cặp dễ nhầm còn local-only; authored explanations đợt 2 cho đọc/nghe.
- Tham khảo thị trường (chi tiết + nguồn trong `docs/MARKET_REFERENCES.md`, mục 2026-12-24): Busuu Mistake Repair (2025-10-23) gom lỗi và sửa lỗi ưu tiên; Bunpro hint riêng cho đáp án gần đúng (2025-11-14) và kiểm soát Ghost Reviews tránh quá tải (2025-08-27); Duolingo mở Explain My Answer miễn phí (2026) — giải thích lỗi thành kỳ vọng cơ bản; WaniKani Recent Mistakes luyện thêm không phá SRS. Bài học áp dụng: câu sai phải có lớp giải thích tối thiểu, tập trung đáp án đã chọn, và cơ chế sửa lỗi không được biến thành hình phạt/quota trap. Không sao chép giao diện, nội dung, thương hiệu hay cơ chế khóa tính năng.

## Quy tắc mới

1. **Đánh số lại 1, 2 (feedback #4).** Phân tích tự động chỉ còn hai mục nên là `1. Các đáp án còn lại:` rồi `2. Cách nhận ra lần sau:` rồi `Ví dụ:`. Prompt server, parser/trim client và cache cùng khóa: đáp án cũ dạng 4 mục hoặc 3/4 từ cache/server cũ bị cắt mục 1/2 cũ và đánh số lại 1/2 khi hiển thị. Hội thoại gia sư thủ công giữ nguyên 4 mục.
2. **Câu sai chỉ có đáp án in trong sách thì giải thích (feedback #5).** Tinh chỉnh quy tắc v95: câu nhận diện đơn giản trả lời **đúng** vẫn không hiện khối giải thích và không gọi AI; câu đơn giản trả lời **sai** mà chưa có giải thích sẵn thật (chỉ có đáp án in trong sách/locator/anchor) thì gia sư tự động phân tích như câu thường. Có giải thích sẵn thật thì hiện phần sẵn đó, không gọi AI (kể cả câu đơn giản sai). Câu không đơn giản giữ nguyên v95.
3. **Dự trữ quota cho gia sư thủ công.** Phân tích tự động (mode `tutor.explain`, format `distractors`) chỉ dùng tối đa 210/240 lượt ngày; 30 lượt cuối dành cho gia sư thủ công, luyện nói và tính năng người học chủ động bấm. Chạm dự trữ: server trả lý do riêng `reserve` kèm thông báo rõ đã giữ lượt, client hiện thông báo đó thay vì lỗi hết lượt và không hiện nút thử lại vô ích. Cache hit vẫn miễn phí và được phục vụ kể cả khi đã chạm dự trữ (cache kiểm tra trước quota như hiện tại). Trần chung toàn hệ thống không đổi; client không quyết định số lượt, server là thẩm quyền.
4. **Cache giải thích bền và trúng hơn.** TTL 24 giờ → 7 ngày (nội dung sách tĩnh; `PROMPT_VERSION` vẫn vô hiệu hóa khi prompt đổi). Khóa cache của format `distractors` chuẩn hóa theo danh tính câu hỏi đã sanitize/resolve (khóa câu, đề, lựa chọn, đáp án đúng, đáp án đã chọn, kết quả, đoạn văn/căn cứ, tính xác thực của đáp án, giải thích sách nếu có) thay vì nguyên văn prompt gồm cả digest bài học — cùng một câu ở phiên học, ôn tập, sổ lỗi, luyện theo dạng dùng chung một mục cache. Đáp án đã chọn vẫn nằm trong khóa vì phân tích tập trung vào lựa chọn đó (bài học Bunpro). Hai câu khác nhau, hai lựa chọn khác nhau hoặc format khác nhau không được trùng khóa.
5. **Thẻ lật có chuyển động, nút tiếp theo nằm ngang (feedback #6).** Bấm thẻ nhớ (phiên học, bài học, sổ lỗi) mở đáp án với chuyển động lật quanh trục ngang; `prefers-reduced-motion` tắt chuyển động. Nút "Tiếp tục/Câu tiếp theo" (`.review-next`) rộng hết chiều ngang vùng chứa, cao tối thiểu 52px, dễ bấm trên điện thoại và PC. Không đổi nội dung thẻ, chấm điểm, FSRS hay phím tắt.

## Ngoài phạm vi

- Không đổi classifier câu đơn giản, chấm điểm, FSRS, sổ lỗi, điểm thi, dữ liệu cũ, schema/migration.
- Không mở AI cho câu đơn giản trả lời đúng; không gọi AI khi đã có giải thích sẵn; danh sách sổ lỗi vẫn không tự gọi AI hàng loạt.
- Không đổi trần 240 lượt/ngày hay trần chung; chỉ chia dự trữ trong trần hiện có.

## Hiệu năng, quota, tương thích

- AI tăng chỉ ở câu đơn giản sai chưa có giải thích sẵn; bù bằng cache 7 ngày + khóa chuẩn hóa (trúng cache miễn phí) và dự trữ quota. Tải lười, tối đa 2 request song song như cũ.
- Client mới + server cũ: parser vẫn cắt/đánh số lại output 3/4; server cũ chưa có dự trữ nên phân tích tự động vẫn chạy như v95. Server mới + client cũ: format `distractors` cũ vẫn được nhận, chỉ khác đánh số và dự trữ; client cũ hiện thông báo lỗi của server khi chạm dự trữ.
- Bump `PROMPT_VERSION` để cache cũ dạng 3/4 không che format mới. Không nới ngân sách shell/CSS; CSS thêm vào phải bù trong ngân sách hiện hành.
- AI lỗi/hết quota/offline/chưa đăng nhập: verdict nguyên, trạng thái ngắn, không bịa giải thích, không chặn tiếp tục.

## Test viết trước

- Unit: trim output mới 1/2 giữ nguyên; output cũ 3/4 và 4 mục thành 1/2 + ví dụ, không còn mục 3/4 hay 1/2 cũ.
- Unit: câu đơn giản sai chưa có sẵn (trường hợp 為替/かわせ) cần gia sư và render vùng AI; đơn giản đúng không khối/không AI; đơn giản sai có sẵn hiện phần sẵn, không AI; không đơn giản giữ v95.
- Unit prompt server: format `distractors` chỉ mục 1/2 + ví dụ; manual giữ 4 mục; `PROMPT_VERSION` đổi; TTL 7 ngày.
- Unit quota: phân tích tự động bị chặn ở trần 210 với lý do `reserve`; gia sư thủ công vẫn dùng được tới 240; trần chung vẫn chặn; RPC nhận đúng `p_user_max` theo loại lượt.
- Unit cache key: cùng câu khác bề mặt (khác digest bài học/nguồn/gloss) cùng khóa; khác câu/lựa chọn đã chọn/format khác khóa.
- E2E fake backend: câu đơn giản sai hiện phân tích 1/2; thẻ lật có lớp chuyển động và nút tiếp theo rộng hết vùng chứa ở 360/390/768/1440px; reduced-motion tắt chuyển động.
- `npm run check`, coverage, e2e liên quan rồi CI đầy đủ. Không xóa test/nới budget; chỉ cập nhật kỳ vọng cũ mà yêu cầu này thay thế (đánh số 3/4 của v95, câu đơn giản sai không giải thích).

## Release và rollback

- PR → CI xanh → merge → xóa branch → kiểm chứng production service worker/assets v96. Deploy `gemini-proxy` (prompt + quota + cache đổi); kiểm chứng version/ACTIVE/JWT và unauthenticated 401.
- Đánh dấu feedback #4, #5, #6 fixed kèm trả lời trong app; đóng issue #9 kèm bằng chứng.
- Rollback: revert commit bản này rồi bump version; deploy lại `gemini-proxy` bản trước. Không migration, không mất dữ liệu học; cache cũ tự hết hạn.
