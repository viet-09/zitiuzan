# v103 — Trò chuyện AI chỉ nghe tiếng Nhật, qua ngưỡng âm mới bắt (feedback #8)

Nguồn: feedback #8 (2026-12-31, app v102, `#/session`): "trò chuyện AI chỉ
nghe tiếng nhật, có mức âm nhất định mới bắt, tránh bắt tạp âm". GitHub
issue #23. Production v102, main `600b226`.

## Hiện trạng

- `js/live.js` gửi **toàn bộ** audio micro lên Gemini Live liên tục.
  `SPEECH_RMS = 0.035` chỉ dùng cho barge-in ở client (2 buffer liên tiếp
  to hơn ngưỡng thì ngắt tiếng AI), không chặn tạp âm gửi lên server.
- Setup dùng `automaticActivityDetection: { disabled: false }` mặc định:
  tiếng nhỏ/tạp âm/tiếng xung quanh vẫn có thể kích hoạt lượt nói, ngắt lời
  AI hoặc bị chép thành câu của người học.
- System instruction luyện nói (`legacyVoiceSystem` bản spoken cho Live;
  `voiceSystem` phía server trong `supabase/functions/_shared/tutor-modes.js`
  cho fallback ghi-rồi-gửi) chưa nói chỉ nhận tiếng Nhật, bỏ qua tiếng
  khác/tạp âm.
- Giới hạn thật: client không có bộ nhận diện ngôn ngữ trước khi gửi; nhận
  diện tiếng Nhật nằm ở Gemini. "Chỉ nghe tiếng Nhật" vì vậy gồm 3 lớp:
  cổng âm lượng ở client, VAD server kém nhạy tiếng nhỏ, chỉ dẫn hệ thống.

## Phạm vi

1. **Cổng tạp âm (noise gate) ở client, `js/live.js`:**
   - Ngưỡng mở cổng = `SPEECH_RMS` hiện tại (0.035), không nâng cao hơn vô
     căn cứ để người nói nhỏ/xa micro vẫn bắt được như mức barge-in cũ.
   - Chỉ mở khi vượt ngưỡng **2 buffer liên tiếp** (cùng độ bền barge-in):
     click/chạm thoáng qua 1 buffer không mở cổng, không ngắt lời AI.
   - Khi cổng đóng: audio thật không rời máy; vẫn gửi khung im lặng (PCM 0)
     cùng độ dài để giữ nhịp stream, server VAD thấy khoảng lặng và kết
     thúc lượt đúng. Khung đi qua hàng đợi trễ 3 buffer (pre-roll): khi cổng
     mở, 3 buffer gần nhất (gồm buffer đầu câu) được gửi dạng audio thật,
     đầu câu không bị cắt; thứ tự và tổng thời lượng stream không đổi.
   - Hangover ~300 ms sau buffer to cuối cùng: cổng còn mở, khoảng nghỉ
     ngắn/đuôi câu vẫn gửi audio thật; hết hangover cổng đóng lại.
   - Barge-in giữ nguyên ngưỡng/độ bền và hành vi ngắt tiếng AI.
   - Giữ nguyên `autoGainControl: true` (và echoCancellation/
     noiseSuppression): tắt AGC làm người nói nhỏ/xa micro càng khó qua
     ngưỡng cố định — ngược mục tiêu; không có bằng chứng AGC gây bắt tạp
     âm trong feedback này.
2. **VAD server ít nhạy tiếng nhỏ:** setup thêm
   `startOfSpeechSensitivity: 'START_SENSITIVITY_LOW'` trong
   `automaticActivityDetection`. Chỉ thêm trường này: các trường liên quan
   (`endOfSpeechSensitivity`, `prefixPaddingMs`, `silenceDurationMs`) giữ
   mặc định — đổi `silenceDurationMs` có thể làm chậm kết thúc lượt
   (downgrade độ trễ) và không cần cho feedback này.
3. **Chỉ dẫn hệ thống chỉ nhận tiếng Nhật:**
   - Live (spoken): thêm quy tắc chỉ coi tiếng Nhật rõ ràng, đủ lớn là lượt
     của người học; bỏ qua tiếng Việt/ngôn ngữ khác, tiếng người xung
     quanh, TV, tạp âm — không trả lời, không ngắt lời, không chép thành
     câu của người học vì các âm đó.
   - Fallback ghi-rồi-gửi: cùng quy tắc trong `voiceSystem` phía server
     (sau phần legacy, giữ nguyên chuỗi legacy để hash nhận diện client cũ
     không đổi) và `VOICE_AUDIO_REQUEST`: không nghe rõ tiếng Nhật thì
     `heard`/`correction` để trống, `reply` mời nói lại ngắn gọn; format
     JSON/schema không đổi. Bump `PROMPT_VERSION`, deploy lại `gemini-proxy`.
   - Bản non-spoken của `legacyVoiceSystem` không đổi một ký tự (server
     nhận diện client v57 bằng SHA-256 của chuỗi này).
   - Lượt gõ chữ không bị quy tắc âm thanh chặn (quy tắc chỉ nói về âm
     thanh nghe được).
4. **Copy trạng thái Live:** "Đang nghe tiếng Nhật · nói rõ để AI bắt, có
   thể ngắt lời AI" — phản ánh cổng âm lượng, không hứa nhận diện ngôn ngữ
   tuyệt đối ở client.
5. `docs/BACKLOG.md` thêm v103, chuông báo bản mới thêm ghi chú v103, bump
   version bằng `scripts/bump-version.mjs`.

## Ngoài phạm vi / quy tắc giữ nguyên

- Không đổi FSRS/điểm/sync/schema/quota AI/model Live; không migration;
  không thêm bộ nhận diện ngôn ngữ phía client; không đổi fallback ngoài
  chỉ dẫn tiếng Nhật; không nới ngân sách shell/CSS/test để qua CI.
- Không đổi hành vi transcript, reconnect, goAway, audioStreamEnd.

## Hiệu năng / tương thích / rollback

- Gate chỉ thêm vài phép so sánh và hàng đợi tối đa 3 khung PCM nhỏ mỗi
  buffer; không fetch mới, không CSS mới. Khung im lặng cùng kích thước
  khung thật nên băng thông không đổi.
- Delay thêm tối đa 3 buffer (~64 ms ở 48 kHz) cho audio khi cổng đóng;
  khi cổng mở không thêm trễ.
- Rollback: revert commit v103 + bump version; `gemini-proxy` deploy lại
  bản trước (prompt cũ vẫn tương thích client cũ/mới).

## Test viết trước / nghiệm thu

- `tests/live-session.test.mjs`: setup có `START_SENSITIVITY_LOW`; audio
  dưới ngưỡng gửi khung im lặng đều nhịp; 2 buffer to mở cổng và pre-roll
  (gồm đầu câu) được gửi dạng thật; 1 buffer to (click) không mở cổng
  không ngắt lời; hangover giữ cổng qua khoảng nghỉ ngắn rồi đóng lại;
  barge-in khi nói rõ vẫn ngắt tiếng AI (test cũ giữ nguyên).
- `tests/tutor-modes.test.mjs` (hoặc test prompt liên quan): spoken prompt
  và `voiceSystem`/`VOICE_AUDIO_REQUEST` có quy tắc chỉ nhận tiếng Nhật;
  chuỗi legacy non-spoken không đổi (hash cũ vẫn khớp).
- `npm run check` xanh, coverage, e2e voice liên quan; PR → CI xanh →
  merge → xóa branch → deploy `gemini-proxy` → production phục vụ v103
  (`n2-journal-v103`, assets `?v=103`) → feedback #8 fixed kèm reply →
  đóng issue #23 kèm bằng chứng.
- Chưa kiểm chứng được nếu không có thiết bị/phòng ồn thật: mức ngưỡng trên
  micro thật, Gemini Live thật chấp nhận setup VAD mới và tuân chỉ dẫn
  ngôn ngữ tới đâu, tiếng người xung quanh to hơn ngưỡng vẫn qua cổng
  (chỉ lớp chỉ dẫn hệ thống chặn).
