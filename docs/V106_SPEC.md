# v106 (chuẩn bị) — Trò chuyện AI nghe được đầu câu, biết vì sao AI im; nhất quán thời gian

Trạng thái: **chuẩn bị trên branch `prep/v106`, base v104 — chưa bump version,
chưa release notes, chưa PR/merge/phát hành.** Coordinator tuần tự hoá với
v105/v106 và các lô khác; khi tới lượt phát hành mới bump `?v=107`/cache và
ghi chú bản mới theo quy trình backlog.

Nguồn: rà soát v103 do QUANG gửi 2027-01-01 (mục trò chuyện AI và nhất quán
thời gian), QUANG chốt "nâng cấp tất cả trong hôm nay". Kiểm chứng độc lập:
pre-roll v103 tổng 64–70 ms nhưng phần **trước** ngưỡng chỉ ~21–23 ms (2/3
buffer là 2 buffer mở cổng); không có meter micro; Live im lặng khi không nghe
rõ; `clinicPlan` không trừ `ctx.offset` như adapter khác; giao diện chuỗi ngày
không ghi mốc cho người ngoài Asia/Tokyo.

## Mục tiêu / người dùng

Người học đã đăng nhập luyện nói với AI trên PC/điện thoại: đầu câu nhỏ không
bị cắt, nhìn thấy micro có qua ngưỡng nói hay không, và khi AI im lặng sau khi
đã phát hiện tiếng nói thì biết nên nói lại — không bị gợi ý sai khi AI đang
nghĩ. Đồng thời kế hoạch clinic đồng bộ đúng khi đồng hồ máy lệch, và người
ngoài Tokyo biết ngày chuỗi học đổi lúc mấy giờ trên máy của họ.

## Phạm vi C — Trò chuyện AI (`js/live.js`, `js/voice.js`, CSS panel Live)

1. **Pre-roll ~250 ms trước ngưỡng, theo sample rate thật:**
   - Số buffer giữ lại tính từ `inputContext.sampleRate` thật và
     `PROCESSOR_BUFFER_SIZE`: `ceil(250 ms / thời lượng 1 buffer) + 2` buffer
     mở cổng. Phần audio **trước buffer to đầu tiên** vì vậy ≥ ~250 ms ở mọi
     sample rate (16/44,1/48 kHz…), không chỉ tổng hàng đợi ~250 ms.
   - Giữ nguyên cơ chế v103: cổng đóng gửi khung im lặng cùng độ dài (trễ
     theo hàng đợi), mở cổng khi vượt RMS 0,035 trong 2 buffer liên tiếp rồi
     gửi toàn bộ pre-roll dạng audio thật theo đúng thứ tự; tổng thời lượng
     stream không đổi, không nhân đôi khung.
   - Click 1 buffer không mở cổng, không ngắt lời; hangover ~300 ms, barge-in,
     `autoGainControl`, VAD `START_SENSITIVITY_LOW`, chỉ dẫn chỉ tiếng Nhật và
     fallback ghi-rồi-gửi giữ nguyên. Không nâng/hạ ngưỡng 0,035.
2. **Thanh mức micro có vạch ngưỡng:**
   - `live.js` phát `onMicrophoneLevel { rms, threshold, gateOpen }` với đỉnh
     RMS từ lần phát trước, **thưa ~100 ms** theo sample rate thật (không phát
     mỗi buffer ~21 ms); dừng micro phát mức 0.
   - `voice.js` cập nhật trực tiếp DOM của meter (chiều rộng thanh +
     `aria-valuenow`/`aria-valuetext`), **không** `renderView()`/re-render
     liên tục; re-render vì lý do khác giữ mức gần nhất.
   - Meter có `role="meter"`, nhãn tiếng Việt, vạch ngưỡng RMS 0,035 vẽ tại
     đúng tỉ lệ thang đo và có chữ giải thích ("vạch = ngưỡng bắt tiếng nói");
     trạng thái qua/dưới ngưỡng không chỉ dựa vào màu (chữ kèm theo).
     Không animation gây chuyển động; tôn trọng reduced motion.
3. **Gợi ý nói lại tại chỗ, chặt điều kiện:**
   - `live.js` xét khi đã phát hiện tiếng nói thật (qua ngưỡng 2 buffer) và
     tiếng nói đã dừng (4 buffer yên như barge-in hiện tại), phát
     `onRetryHint` cho `voice.js` hiện tại chỗ.
   - Sau **5 giây** kể từ khi dừng nói mà không có bất kỳ tín hiệu nào —
     transcript đầu vào, transcript/âm thanh đầu ra của AI, hay
     `turnComplete` — mới hiện một gợi ý tại chỗ trong panel Live
     (`role="status"`): AI chưa phản hồi, có thể chưa nghe rõ; thử nói lại
     chậm, rõ hơn bằng tiếng Nhật.
   - Bất kỳ tín hiệu phản hồi/transcript nào trước hạn đều huỷ gợi ý (AI đang
     nghĩ/đang trả lời thì không gợi ý). Nói tiếp cũng huỷ/đặt lại lượt.
   - **Tối đa một lần cho mỗi lượt người học** (theo số lượt đã cấp); lượt mới
     sau `turnComplete` mới được gợi ý lại. Lượt gõ chữ không dùng gợi ý này.
   - Rời màn hình/đổi chủ đề/dừng Live/fallback: huỷ timer, xoá gợi ý.
4. Không đổi prompt/schema/quota/model/FSRS/sync; không gọi AI thêm.

## Phạm vi D — Nhất quán thời gian

1. **Clinic trừ offset như adapter khác** (`js/study-state-adapters.js`,
   `js/study-state-sync.js`):
   - `offset` = đồng hồ server − đồng hồ máy này. Khi áp tài liệu:
     so `item.t - ctx.offset` với thời gian cục bộ; áp
     `until = v[0] - ctx.offset`, `hideUntil` tương tự; tombstone (giữ/xoá
     ẩn) cũng so theo thời gian đã trừ offset.
   - Để vòng tròn ổn định, khi đọc để gửi đi `until`/`hideUntil` được cộng
     `ctx.offset` (đưa về đồng hồ server, như `item.t` được capture cộng
     offset); máy nhận trừ offset của chính nó. Không cộng/trừ hai phía sẽ
     làm `until` trôi mỗi vòng đồng bộ.
   - `ahead(mine, theirs, ctx)` của clinic so thời gian cục bộ với
     `theirs.t - ctx.offset`; `applyDocument` truyền `ctx` (adapter khác bỏ
     qua tham số thừa).
   - Dữ liệu cũ (offset 0 hoặc chưa biết) hành xử như trước; không đổi định
     dạng tài liệu, không migration.
2. **Mốc chuỗi ngày theo giờ địa phương** (`js/streak.js`, `js/streak-view.js`):
   - Chuỗi ngày vẫn theo **Asia/Tokyo** trên server; không đổi múi giờ chuỗi,
     không đổi server/schema.
   - Khi múi giờ máy cho mốc khác 00:00 (khác độ lệch Tokyo tại thời điểm
     hiện tại), thẻ chuỗi (dashboard/thống kê) và thẻ chuỗi ở hồ sơ ghi thêm:
     "Ngày chuỗi học theo giờ Tokyo — ngày mới bắt đầu lúc HH:MM giờ trên máy
     này." Ví dụ Việt Nam (UTC+7): 22:00. Máy ở Tokyo hoặc cùng độ lệch
     (Seoul…) không hiện dòng thừa.
   - Chỉ hiện cho chuỗi của tài khoản (server/ước tính); chế độ thiết bị/xem
     thử tính theo ngày máy nên không ghi mốc Tokyo.
   - Giờ mốc tính từ nửa đêm Tokyo kế tiếp định dạng theo múi giờ máy; vùng
     DST lấy mốc hiện hành, không hứa cố định quanh năm.

## Ngoài phạm vi

- Không bump version/release notes/PR/merge trong lô chuẩn bị này.
- Không đổi ngưỡng RMS, prompt tiếng Nhật, fallback, FSRS, lịch ôn, múi giờ
  chuỗi, schema/server, ngân sách shell/CSS/test (không nới budget).
- Không thêm nhận diện ngôn ngữ phía client.

## Hiệu năng / a11y / tương thích / rollback

- Pre-roll tối đa ~14 khung PCM nhỏ ở 48 kHz (ít hơn ở sample rate thấp theo
  thời lượng, không theo số khung cố định); meter cập nhật ~10 lần/giây bằng
  sửa style trực tiếp, không re-render; gợi ý một timer cho mỗi lượt.
- Meter đọc được bằng screen reader (`role="meter"` + valuetext), gợi ý
  `role="status"`, dòng mốc chuỗi là chữ thường; không tràn ngang 360 px.
- Rollback: revert commit chuẩn bị; dữ liệu clinic đã đồng bộ vẫn đọc được
  (định dạng không đổi, offset 0 = hành vi cũ).
- Ngân sách: core shell/gzip (`tests/phone-light-v62.test.mjs`) vẫn xanh
  (voice/live là route lười), nhưng tổng app shell thô tăng ~8,5 KB và vượt
  trần 2,95 MB hiện hành ~6,4 KB (`tests/sw-caching.test.mjs`). Lô chuẩn bị
  **không tự nới budget**; coordinator quyết khi tuần tự hoá/phát hành
  (bù mã chết ở lô khác hoặc nâng trần có ghi lý do như các version trước).

## Test viết trước / nghiệm thu

- `tests/v106-live-voice.test.mjs`: buffer giả lập ở 48/44,1/16 kHz — đầu câu
  nhỏ trước ngưỡng ~250 ms được gửi dạng thật khi cổng mở (đếm khung thật
  trước khung to đầu tiên), click 1 buffer vẫn im lặng, barge-in vẫn ngắt,
  meter phát thưa (không mỗi buffer) kèm ngưỡng 0,035 và đỉnh RMS, thang
  meter/vạch ngưỡng đúng tỉ lệ, gợi ý nói lại bằng fake timers: hiện sau 5 s
  im lặng đúng một lần/lượt, không hiện khi có transcript/phản hồi/
  turnComplete trước hạn, lượt mới được gợi ý lại.
- `tests/v106-time-consistency.test.mjs`: clinic offset +2 giờ và −2 giờ
  (so `item.t`, áp `until`/`hideUntil`, tombstone cũ/mới, vòng tròn hai máy
  lệch ngược nhau không trôi `until`); copy mốc chuỗi cho Việt Nam 22:00,
  Tokyo/Seoul không hiện, vài múi giờ khác (Kolkata, Los Angeles, Sydney),
  markup thẻ chuỗi/hồ sơ có/không dòng mốc đúng điều kiện.
- Chạy `npm run check`, `npm run test:coverage`, e2e voice liên quan
  (`tests/e2e/voice.spec.mjs`) theo kiểu CI nếu môi trường cho phép.
- **Chưa kiểm chứng micro thật**: mức ngưỡng/pre-roll trên thiết bị và phòng
  thật, Gemini Live thật phản hồi trong 5 s tới đâu, tiếng xung quanh to hơn
  ngưỡng vẫn qua cổng (chỉ lớp chỉ dẫn hệ thống chặn). Ghi rõ trong báo cáo,
  không fake.
