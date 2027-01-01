# v105 — Chặn mất dữ liệu câu luyện AI (issue #27)

Ngày: 2027-01-01. Nguồn: rà soát v103 do QUANG gửi, kiểm chứng độc lập cùng ngày; QUANG yêu cầu nâng cấp tất cả trong hôm nay.

## Vấn đề

Câu luyện AI đồng bộ qua cửa sổ 24.000 byte mới nhất (`practiceSyncItems`). Adapter `aiPractice` bật `tombstones: true`, nên cơ chế chụp thay đổi biến mọi câu vắng mặt — kể cả câu chỉ bị đẩy khỏi cửa sổ — thành dấu xoá `v: null`. Tài liệu hợp nhất tải về chính máy đã tạo sẽ xoá câu đó khỏi kho local. Câu dài tối đa chỉ khoảng 5 câu vừa cửa sổ; người học chưa từng xoá vẫn mất câu.

## Mục tiêu

- Chỉ xoá thật mới tạo tombstone; câu ngoài cửa sổ chỉ vắng mặt, không mất ở máy gốc hay máy kia.
- Tài liệu đã nhiễm tombstone cũ (`v: null`) không xoá câu còn tồn tại ở máy. Ưu tiên không mất dữ liệu hơn việc một câu đã xoá thật ở bản cũ có thể sống lại.
- Xoá thật ở v105+ vẫn lan sang máy v105+; máy cũ bỏ qua dấu xoá mới (không mất dữ liệu, chỉ chậm đồng bộ xoá tới khi cập nhật).
- Trần 60 câu, cửa sổ 24.000 byte, thứ tự mới nhất, khử trùng và export/import giữ nguyên.

## Thiết kế

- Sổ đồng bộ local mới `n2_ai_practice_sync_v1` (account-scoped, xoá khi đổi tài khoản): `{ deleted: {id: ms}, rescued: {id: ms} }`, mỗi phần giữ tối đa 500 mục mới nhất.
- `aiPracticeStore.remove(id)` ghi `deleted[id] = now` cùng lúc xoá khỏi danh sách. Thêm lại cùng câu (id mới) không bị ảnh hưởng.
- Adapter `aiPractice` tắt tombstone suy từ vắng mặt (`tombstones: false`). `readItems` gồm câu trong cửa sổ cộng dấu xoá tường minh dạng sentinel `v: ['__deleted__']` với `t` là lúc xoá (gửi tối đa 200 dấu xoá mới nhất, nhỏ hơn nhiều so với trần key). Máy cũ không normalize được sentinel nên bỏ qua — không xoá nhầm.
- `applyItems`:
  - `v: null` (dấu xoá kiểu cũ, có thể do cửa sổ): không xoá câu local. Nếu dấu xoá mới hơn câu local, ghi `rescued[id] = t + 1` để lần chụp sau gửi lại câu với mốc mới hơn dấu xoá, chữa tài liệu trên server; `addedAt` local không đổi.
  - Sentinel `['__deleted__']`: nếu mới hơn hoặc bằng câu local thì xoá câu và ghi vào sổ `deleted`; nếu câu local mới hơn (đã tạo lại sau khi xoá) thì giữ câu.
  - Câu thường: như v99 (chỉ thêm khi chưa có, khử trùng nội dung, trần 60).
- `ahead`: câu local đứng trước dấu xoá kiểu cũ luôn coi là ahead để được gửi lại chữa tài liệu; sentinel chỉ ahead khi local mới hơn.

## Rà adapter tombstone còn lại

- `bookmarks`, `clinicPlan`: không có cửa sổ byte/trần cắt danh sách; vắng mặt nghĩa là người học bỏ đánh dấu/giữ lịch thật.
- `savedSentences`: trần 500 từ chối lưu thêm khi đầy, không đẩy mục cũ ra; vắng mặt là xoá thật.
- `shadowing`: trần 120 track trong khi tổng track nghe là 116, đẩy track cũ vì trần gần như không chạm được; xoá tiến độ track là hành động thật. Ghi nhận giới hạn, không đổi hành vi ở v105.

## Ngoài phạm vi

- Không đổi schema server, FSRS, sổ lỗi, quota AI, định dạng câu lưu.
- Không khôi phục được câu đã bị xoá thật khỏi mọi máy trước v105; v105 chỉ chặn mất thêm và chữa tài liệu còn câu ở ít nhất một máy.

## Tiêu chí nghiệm thu

- Test vòng tròn: >24 KB câu dài, chụp → hợp nhất → áp dụng về máy gốc và máy kia; câu cũ nhất còn nguyên ở máy gốc, không dấu xoá nào sinh ra vì cửa sổ.
- Tài liệu nhiễm `v: null` mới hơn câu: câu còn nguyên; lần chụp sau gửi câu với mốc chữa mới hơn dấu xoá.
- Xoá thật: sentinel lan sang máy kia và xoá ở đó; tạo lại sau xoá không bị sentinel cũ xoá.
- Trần 60, khử trùng, export/import, câu mới nhất luôn đồng bộ: test v99 giữ xanh (cập nhật kỳ vọng tombstone theo thiết kế mới).
- `npm run check`, coverage, e2e liên quan; PR CI xanh; production kiểm chứng version mới.
