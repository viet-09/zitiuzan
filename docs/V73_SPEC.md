# v73 — Phiên shadowing ngắn có cấu trúc và tự đánh giá

Trạng thái: triển khai trên `codex/v67-v76-upgrades` sau v72 (`f8cf235`). Ưu tiên người học đã đăng nhập PC + điện thoại; không migration/Edge Function, không dữ liệu production, không AI tự chạy.

## Sự thật xuất phát

- `js/shadowing.js` đã có ghi âm khi bấm (xin micro đúng lúc bấm, thả micro khi xong), bản ghi IndexedDB trên máy theo tài khoản (preview chỉ trong tab), nghe lại/so sánh gốc–bạn, xóa từng bản/mọi bản, fallback thiếu MediaRecorder/micro/quyền. `js/listening-tools.js` có tốc độ 0,75/1/1,25, lặp A–B, dừng để nhắc lại; v65 có audio bài nghe tải offline theo cú bấm và phát bản cache. v73 **không viết lại** các phần này.
- Thiếu: một phiên ngắn có điểm bắt đầu/kết thúc, đi từng câu transcript, ẩn transcript trước khi nghe, và phản hồi có cấu trúc. Transcript không có mốc thời gian từng câu in sẵn; đoạn câu dùng `estimateBounds` + timings sẵn có như công cụ hiện hành, nên UI không hứa chính xác tuyệt đối và người học vẫn chỉnh A–B tay được.
- Chưa có kiểm chứng micro thiết bị thật (v67 ghi rõ). Vì vậy **không chấm phát âm tự động, không nhận dạng giọng nói, không điểm số bịa** — phản hồi là tự đánh giá có hướng dẫn sau khi nghe lại.

## Phạm vi

1. `js/shadowing-session.js` (optional shell, tải khi mở “Nhại theo”, không vào core/first screen): phiên tối đa 5 câu liên tiếp bắt đầu từ câu đầu tiên chưa tự đánh giá “Theo kịp” (mọi câu đã theo kịp thì từ đầu track). Mỗi câu: đếm câu x/n, transcript **ẩn mặc định** với nút hiện/ẩn (furigana theo cài đặt chung), nghe câu một lần, lặp đoạn, tốc độ 0,75/1/1,25 đồng bộ thanh công cụ nghe, câu trước/tiếp. Chọn câu trong phiên đặt luôn đoạn A–B cho bộ ghi âm sẵn có ở ngay dưới, nên ghi âm/nghe lại/xóa dùng đúng luồng cũ.
2. Tự đánh giá 3 mức bằng chữ: “Còn khó / Gần được / Theo kịp”, kèm gợi ý nghe nhịp và chỗ nối âm thay vì từng âm. Đánh giá lưu local account-scoped `n2_shadowing_session_v1` (theo track + id câu, có thời điểm; giới hạn 120 track, track cũ nhất bị bỏ), phiên dở lưu vị trí để mở lại tiếp tục đúng câu; kết thúc phiên đếm số phiên và tóm tắt số câu từng mức, không guilt/streak/readiness/FSRS.
3. Offline: dùng nguyên audio hiện tại của track (bản cache v65 nếu đã tải); module ở optional shell (tải nền khi mạng tốt hoặc khi mở lần đầu rồi runtime-cache). Không tự tải audio, không audio thi.
4. Quyền riêng tư giữ nguyên hợp đồng cũ: không upload ghi âm, không ghi nền; dữ liệu tự đánh giá chỉ trên máy này, chưa đồng bộ PC↔điện thoại, xóa theo tài khoản khi đăng xuất (thêm khóa vào `USER_SCOPED_STORAGE_KEYS`), và nút xóa tiến độ shadowing của track.

## Ngoài phạm vi

Chấm âm vị/nhận dạng giọng nói/AI, hội thoại mới, TTS trả phí, đồng bộ bản ghi hay tự đánh giá lên server, đổi FSRS/notebook/readiness, mốc thời gian mới cho transcript.

## Lỗi, a11y, hiệu năng

- Track không có transcript: không hiện phiên, bộ ghi âm A–B cũ vẫn dùng được. Chưa biết độ dài track: nói rõ bấm phát một lần rồi thử lại, không đặt đoạn sai. Storage hỏng/bị chặn: phiên chạy trong bộ nhớ, không chặn học.
- Nút ≥44px (`study-btn`), trạng thái bằng chữ + `aria-pressed`/`aria-expanded`, tiếng Nhật `lang="ja"`, không tràn ngang 360/390/768/1440, bàn phím dùng nút/select thật.
- Core shell chỉ thêm móc dynamic import nhỏ và phải bù byte; không nới ngân sách, không CSS mới nếu tái dùng lớp sẵn có đủ.

## Tương thích / rollback

Khóa lưu trữ mới optional; bản ghi IndexedDB và mọi dữ liệu học không đổi định dạng. Rollback revert v73: mất phiên/tự đánh giá local, shadowing cũ nguyên vẹn.

## Test plan / nghiệm thu

- Test đỏ trước: `js/shadowing-session.js` chưa tồn tại.
- Unit: chọn 5 câu xác định (bắt đầu ở câu chưa “Theo kịp”, track ngắn, mọi câu đã xong), normalize dữ liệu hỏng, lưu/đọc tự đánh giá + vị trí phiên dở + kết thúc phiên + xóa track, giới hạn track, khóa account-scoped, module ngoài core shell và không có upload/AI/chấm tự động.
- E2E fake backend 360/390/768/1440: mở bài nghe → Nhại theo → bắt đầu phiên, transcript ẩn rồi hiện, đổi tốc độ, tự đánh giá, câu tiếp, reload tiếp tục đúng vị trí, không tràn ngang, nút ≥44px; ghi âm fake mic đã có spec v53 riêng.
- `npm run check`; nghiệm thu: không đổi FSRS/notebook/bản ghi, ngân sách xanh.
