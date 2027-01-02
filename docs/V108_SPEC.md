# v108 — Thi thật không rời bài vô tình (chuẩn bị, chưa phát hành)

Nguồn: rà soát v103 do QUANG gửi 2027-01-01; QUANG chốt “nâng cấp tất cả
trong hôm nay”. Cây nền v104. Tài liệu này là spec chuẩn bị trên branch
`prep/v106`: không bump version, không release note, không push/PR/issue;
coordinator tuần tự hoá khi phát hành (v105+v106 đã release nên bản này là v108; coordinator rebase lên main mới nhất).

## Hiện trạng đã kiểm chứng trên mã

- Thanh tab dưới/rail trái luôn hiện; `js/app.js` bấm tab là `navigate()`
  thẳng, router đổi route ngay, không hỏi lại. Nút quay lại của trình duyệt
  và mọi link/nút điều hướng trong app cũng vậy.
- Thi thật dùng deadline tuyệt đối (`phaseDeadline`); rời trang không dừng
  đồng hồ. Cleanup của route thi chỉ tạm dừng chế độ Luyện và lưu snapshot.
- Snapshot bài đang dở chỉ hiện ở trang Thi thử. Hôm nay không có thẻ nào
  cho biết bài thi thật đang chạy, còn bao lâu, hay đã hết giờ chỉ còn nộp.
- Trong cùng phiên mở app, bấm lại Thi thử quay thẳng vào bài đang làm
  (state còn trong bộ nhớ), nhưng không có tín hiệu nào cho người học biết
  điều đó trước khi rời đi.

## Mục tiêu / người dùng

Người học đã đăng nhập đang thi thật trên PC và điện thoại không mất thời
gian thi vì một chạm nhầm, và luôn nhìn thấy đường quay lại bài đang dở
kèm thời gian còn lại ngay ở Hôm nay.

## Phạm vi

### 1. Hỏi xác nhận trước khi rời bài thi thật

- Áp dụng khi và chỉ khi: đang ở màn làm bài (`view === 'taking'`), chế độ
  Thi thật, phần hiện tại còn thời gian (`phaseDeadline > now`), chưa nộp
  xong. Kể cả khi chưa trả lời câu nào.
- Mọi điều hướng hash rời khỏi `#/exam` đều bị chặn trước khi route đổi:
  tab dưới/rail, nút Hồ sơ, link/nút trong app (kể cả `#/exam/drill`),
  nút quay lại/tiến của trình duyệt, điều hướng lập trình qua router.
  Bấm lại chính tab Thi thử (cùng hash) không hỏi.
- Hộp thoại ghi rõ: đang thi thật, **đồng hồ vẫn chạy** trong lúc ở trang
  khác (và ngay trong lúc hộp thoại mở), phần thi + thời gian còn lại cập
  nhật theo giây, câu trả lời đã lưu trên máy này. Hai lựa chọn:
  “Ở lại làm bài” (mặc định, nhận focus đầu tiên) và “Rời bài thi”.
- Huỷ (nút Ở lại, Escape, bấm nền mờ): ở nguyên bài thi — không vẽ lại
  trang, không đổi đáp án/đánh dấu/vị trí cuộn/audio, deadline không đổi,
  focus trả về đúng điều khiển đã bấm (hoặc vị trí trước đó khi dùng nút
  quay lại của trình duyệt).
- Xác nhận: mới rời tới đúng đích đã chọn. Snapshot được lưu như hiện nay;
  deadline tuyệt đối giữ nguyên nên thời gian ở trang khác vẫn bị trừ.
- Nếu phần thi hết giờ trong lúc hộp thoại đang mở: hộp thoại tự đóng,
  luồng nộp/chuyển phần tự động hiện hành chạy như cũ, người học ở lại
  màn thi/kết quả — không bị điều hướng đi bởi một xác nhận đã cũ.
- Không mở hai hộp thoại chồng nhau; điều hướng tiếp theo trong lúc hộp
  thoại mở bị giữ lại tại bài thi.
- Đăng xuất/đổi tài khoản (app tự reset bài thi rồi điều hướng) không bị
  hộp thoại chặn: guard chỉ đọc state thi hiện hành, đã reset thì cho qua.

### 2. Thanh tab: giữ nguyên, không ẩn/thu

Đã cân nhắc ẩn/thu tab khi thi thật và **không làm**: ẩn tab xoá mất đường
rời dễ thấy nhất, gây nhảy bố cục (đặc biệt rail PC), và người học vẫn cần
một lối ra rõ ràng khi có việc gấp. Guard xác nhận giải quyết chạm nhầm mà
không khoá người học; tab giữ nguyên kích thước chạm và thứ tự bàn phím.

### 3. Thẻ bài thi đang dở ở Hôm nay

- Khi snapshot của chính tài khoản đang đăng nhập là bài **thi thật** chưa
  nộp, Hôm nay hiện thẻ ở đầu khu “Hôm nay học gì?”, trước thẻ Học tiếp:
  đề (level · sitting), phần thi, số câu đã trả lời, thời gian còn lại
  của phần hiện tại đếm ngược theo giây, và nút “Tiếp tục bài thi”.
  Bấm nút vào thẳng bài đang làm (kể cả khi mở app ở tab/phiên mới, không
  phải qua banner ở trang Thi thử một lần nữa).
- Khi hết giờ (deadline đã qua) hoặc lần nộp trước thất bại
  (`submitPending`): thẻ chuyển trạng thái chỉ nộp — ghi rõ đã hết giờ/
  chưa nộp, không làm tiếp được, nút “Mở để nộp bài” dẫn tới trang Thi thử
  nơi nút nộp bài hiện hành xử lý. Không còn nút/nhãn “Tiếp tục”.
  Chuyển trạng thái xảy ra ngay tại chỗ khi đồng hồ về 0 trong lúc đang ở
  Hôm nay, không vẽ lại cả trang, không cướp focus.
- Snapshot của tài khoản khác, đã đăng xuất, đã nộp xong, hoặc bài Luyện:
  không hiện thẻ thi thật. (Bài Luyện vẫn có banner ở trang Thi thử như cũ.)
- Thẻ không tự nộp bài, không tự gia hạn, không đổi deadline.

### 4. Chế độ Luyện không đổi

Rời bài Luyện không hỏi xác nhận; cleanup hiện hành tạm dừng đồng hồ, ẩn
câu hỏi khi quay lại và chờ bấm Làm tiếp — giữ nguyên từng hành vi.

## Ngoài phạm vi

- Không đổi luật thi, thời lượng phần, chấm điểm, FSRS, sổ lỗi, đồng bộ,
  schema, Edge Function, quota AI, đáp án/giải thích.
- Không chặn đóng tab/tải lại trang bằng prompt của trình duyệt: tải lại
  cùng tab vẫn phục hồi bài theo deadline như hiện nay; đóng hẳn rồi mở
  lại thấy thẻ ở Hôm nay/banner Thi thử. Không hứa giữ thời gian khi app đóng.
- Không thêm cài đặt bật/tắt guard; không ẩn tab; không thẻ cho bài Luyện.

## Dữ liệu / tương thích / rollback

- Không trường dữ liệu mới, không migration. Guard đọc state trong bộ nhớ;
  thẻ đọc snapshot `n2_exam_session_v1` hiện hành, vẫn kiểm tra chủ sở hữu.
  Đánh dấu “tab này đang làm bài” khi bấm thẻ dùng lại live-marker
  sessionStorage hiện hành.
- Snapshot cũ (trước v108) hiện thẻ và tiếp tục/nộp như snapshot mới.
- Rollback: revert commit v108 rồi bump version khi phát hành; không dữ
  liệu nào cần chuyển đổi.

## Accessibility / bố cục

- Hộp thoại dùng hạ tầng modal hiện hành (`js/modal-dialog.js`): nền inert,
  focus bị giữ trong hộp thoại, Escape = ở lại, focus đầu tiên vào lựa chọn
  an toàn “Ở lại làm bài”, đóng xong trả focus về điều khiển đã bấm.
  `role="alertdialog"`, `aria-labelledby`/`aria-describedby` trỏ tới tiêu đề
  và dòng cảnh báo đồng hồ; thời gian còn lại không đọc lặp mỗi giây
  (không live-region cho đồng hồ trong hộp thoại/thẻ).
- Nút chạm tối thiểu 44px; thẻ và hộp thoại không tràn ngang ở
  360/390/768/1440px, sáng/tối; không animation mới nên reduced-motion
  không có gì thêm để tắt (transition mờ của modal dùng chung hiện hành).
- Trạng thái hết giờ ghi bằng chữ, không chỉ màu.

## Hiệu năng

- Logic thuần đặt trong `js/exam-session.js` (đã ở first screen); hộp thoại
  nằm trong chunk thi lười tải (`js/exam.js`); router chỉ thêm guard đăng ký
  dùng chung. Không nới ngân sách first-screen JS/CSS/shell; nếu vượt phải
  rút gọn code/comment như các version trước.
- Đếm ngược thẻ/hộp thoại: một interval 1 giây, chỉ khi thẻ/hộp thoại đang
  hiện, tự dừng khi rời trang/đóng hộp thoại/hết giờ.

## Test viết trước / nghiệm thu

- Unit `tests/exam-leave-guard-v108.test.mjs` (đỏ trước): logic guard chỉ
  đúng cho thi thật đang làm còn giờ; thẻ phân loại resume/submit/không hiện
  (luyện, hết giờ, submitPending, thiếu snapshot); wiring router/exam/dashboard.
- E2E `tests/e2e/exam-leave-guard-v108.spec.mjs` (đỏ trước): bấm tab Hôm nay
  khi thi thật → hộp thoại cảnh báo đồng hồ vẫn chạy → huỷ ở nguyên bài
  (đáp án, hash, focus) → rời lại + xác nhận → thẻ Hôm nay có thời gian còn
  lại → bấm thẻ quay lại đúng bài/đáp án; nút quay lại trình duyệt cũng hỏi;
  Escape = ở lại; bài Luyện rời không hỏi và đồng hồ dừng; thẻ hết giờ chỉ
  còn đường nộp, không tiếp tục; kiểm tra 360/390/768/1440 không tràn ngang
  và axe không lỗi nghiêm trọng ở hộp thoại/thẻ.
- Cập nhật test e2e cũ rời bài thi thật sang Thống kê (v58) để xác nhận hộp
  thoại theo hành vi mới — không xoá test.
- `npm run check`, coverage, e2e liên quan kiểu CI (`CI=true`, channel
  chromium) nếu browser có sẵn; ghi lệnh/kết quả/giới hạn trong backlog.
- Chưa kiểm chứng được ở bước chuẩn bị: thiết bị thật, đăng nhập thật,
  production (chưa phát hành).

---

# v108 (chuẩn bị) — Điện thoại/Hôm nay, nút "Tôi chưa chắc", không gọi AI khi chưa hỏi

Trạng thái: **bản chuẩn bị trên branch `prep/v108`, nền v104**. Chưa bump version,
chưa release notes, chưa PR/merge/deploy. Phạm vi E+F+G của rà soát v103
(QUANG duyệt "nâng cấp tất cả" ngày 2027-01-01); các mục A–D nằm ở bản chuẩn bị
khác, không thuộc spec này.

Đối tượng ưu tiên: người học đã đăng nhập, đang học, cả PC lẫn điện thoại
(`docs/BACKLOG.md`, `.impeccable.md`: một hành động học rõ ràng, khích lệ không
trừng phạt, không guilt/FOMO).

## E. Điện thoại / Hôm nay

### E1. Nút chính thấy được ở 360×740 không cần cuộn
- Ở bề rộng ≤720px, thẻ phiên hôm nay đưa hàng nút Bắt đầu/Tiếp tục lên ngay
  dưới tiêu đề thẻ (trước danh sách bước, dòng "Vì sao bước này?", dự báo và
  cài đặt phiên). Nội dung không bị xoá, chỉ đổi thứ tự thị giác trên điện
  thoại; thứ tự DOM/bàn phím giữ nguyên như cũ trên mọi bề rộng (nút vẫn sau
  nội dung trong DOM — xem giới hạn ở cuối).
- Masthead trên điện thoại gọn lại (padding, cỡ tiêu đề, khoảng cách) để phần
  đầu trang không đẩy hành động chính xuống dưới màn hình; không ẩn chữ hay
  nút nào.
- Nghiệm thu: e2e 360×740, nút `[data-session-begin]` hoặc nút tiếp tục nằm
  trọn trong viewport (trên thanh tab dưới) khi chưa cuộn; kiểm thêm
  390/768/1440, sáng/tối, không tràn ngang.

### E2. Đã xong phiên hôm nay thì nói đã xong
- Nếu phiên hôm nay đã `finishedAt` (cùng ngày địa phương) và không còn phiên
  đang dở: tiêu đề là "Đã xong phiên hôm nay", kèm kết quả phiên vừa xong
  (số câu đúng/đã trả lời khi có), thay cho "Sẵn sàng cho hôm nay" lặp lại.
- Vẫn học thêm được: nếu kế hoạch còn bước, nút chính là "Học thêm một phiên"
  (bắt đầu phiên mới như cũ); hết bước thì giữ hành động kế tiếp hiện hành.
- Phiên đang dở giữ nguyên "Tiếp tục phiên học"; chưa học hôm nay giữ nguyên
  "Sẵn sàng cho hôm nay".

### E3. Số câu khớp thực tế, tách hai khái niệm
- Dòng ôn ưu tiên trước đây viết "X mục phiên sẽ giao" nhưng X là toàn bộ kế
  hoạch ôn hôm nay (`planReviewLoad().offered`, tới hạn mức ngày), trong khi
  phiên học chỉ giao một phần theo ngân sách phút. Nay viết rõ hai số:
  "…trong K mục kế hoạch ôn hôm nay; phiên này giao S mục ôn" với S đếm mục ôn
  duy nhất thật có trong các bước của phiên đang hiển thị (câu hỏi, thẻ gợi
  nhớ, bước hán tự/ngữ pháp/từ vựng; bài học và đề thật không tính là mục ôn).
- Dòng dự báo ghi rõ là kế hoạch ôn: "Kế hoạch ôn: hôm nay K mục · ngày mai…".
- Không đổi cách lập kế hoạch/phiên, chỉ đổi chữ và số hiển thị.

### E4. Thanh "Câu tiếp theo" dính dưới
- Nút chuyển câu dùng chung `.review-next` (phiên học, Ôn tập, sổ lỗi/clinic,
  luyện hán tự/ngữ pháp/từ vựng gồm cặp dễ nhầm) dính ở đáy vùng nhìn trên
  ≤1099px, nằm trên thanh tab dưới cộng `env(safe-area-inset-bottom)`, có nền
  và bóng để đọc được trên nội dung cuộn qua.
- Không che giải thích: vùng chứa câu hỏi có đệm đáy đủ để cuộn phần cuối giải
  thích lên trên thanh; `scroll-margin-bottom` cho nút/giải thích khi điều
  hướng bằng bàn phím. Nút vẫn ≥44px, focus nhìn thấy được.
- Ngoài phạm vi: thi thật (không đổi luồng thi), bài học dạng danh sách câu
  (không có nút chuyển câu), nghe chép (nút chấm riêng).

### E5. Summary "Lịch sử ôn cũ" ≥44px
- `details.context-review-list > summary` có `min-height: 44px` và vùng chạm
  đủ, như các summary khác.

### E6. Skip link
- Đầu `body` có liên kết "Bỏ qua tới nội dung chính" tới `#app`, chỉ hiện khi
  nhận focus bàn phím, đích có `tabindex="-1"` sẵn. Không đổi thứ tự tab còn
  lại.

## F. Nút "Tôi chưa chắc" (đoán) cho trắc nghiệm FSRS

### Quyết định tín hiệu (ghi rõ theo yêu cầu)
- Đúng nhưng tự đánh dấu chưa chắc → **grade `hard`**, không phải `again`:
  người học vẫn nhận diện được đáp án trong các lựa chọn, coi là quên hoàn
  toàn sẽ xoá tiến bộ thật và gây nản (`.impeccable.md`).
- Nhưng `hard` thuần FSRS vẫn giãn quá sớm ở thẻ trưởng thành: ví dụ thẻ
  S=30 ngày, D=5, trả lời đúng lúc đến hạn, `hard` cho khoảng ~44 ngày (so với
  ~90 ngày của `good`) — đoán trúng mà hẹn 44 ngày sau là mất dấu mục yếu.
  Vì vậy kèm **trần không giãn**: khoảng hẹn của câu đoán không vượt khoảng
  hẹn trước đó của chính mục đó (và không vượt khoảng `hard` tính ra). Câu
  đoán đầu tiên: `hard` khởi tạo S≈1,18 → hẹn 1 ngày (so với 3 ngày của
  `good`). Trả lời sớm khi chưa đến hạn: giữ nguyên lịch như quy tắc cũ
  "đúng không kéo hẹn về sớm", chỉ ghi sổ lỗi.
- Scheduler cũ (tắt FSRS): đúng+đoán giữ nguyên khoảng hẹn trước (không ×2,2),
  lần đầu 1 ngày.
- Không đổi công thức FSRS, trọng số, hay lịch của câu không đánh dấu.

### Ghi nhận "cần ôn lại"
- Bản ghi ôn mang cờ `guessed: true` cho lần trả lời gần nhất. Lần trả lời chắc
  chắn sau đó xoá cờ. Từ v113 cờ đi theo tài khoản, nằm trong cột `fsrs` sẵn có
  (`docs/V113_SPEC.md` mục A7); v108–v111 chỉ giữ trên máy.
- Chuỗi đúng liên tiếp của thẻ FSRS (`run`) về 0 khi đoán đúng, để mục không
  tự coi là "đã thuộc" nhờ một câu đoán; `run` đồng bộ trong thẻ FSRS nên máy
  khác cũng thấy.
- Sổ lỗi sai: đúng+đoán **ghi mục vào sổ** (chuỗi 0, chưa thuộc, không cộng
  lượt sai) như một mục cần ôn lại; ba lần đúng chắc chắn liên tiếp mới ra sổ
  như cũ. Mục sổ lỗi đồng bộ theo tài khoản như hiện hành, nên trạng thái cần
  ôn lại đi theo người học dù cờ `guessed` chỉ ở máy này.
- Ôn ưu tiên hôm nay coi mục `guessed` là còn yếu.
- Đúng/sai, độ chính xác, `lapses`, điểm thi không đổi: câu đoán đúng vẫn là
  đúng. Sai vẫn là `again` như cũ dù có đánh dấu hay không.

### Bề mặt áp dụng (nhất quán trắc nghiệm có lịch FSRS)
Nút bật/tắt "Tôi chưa chắc" (`aria-pressed`, ≥44px) hiện **trước khi chọn đáp
án** trên: phiên học (bước câu hỏi), Ôn tập (mini-test), câu trắc nghiệm trong
bài học, luyện sổ lỗi/clinic (dạng chọn), luyện theo dạng đề thật, và luyện
hán tự/ngữ pháp/từ vựng dạng chọn (các dạng chọn này vốn đã grade `hard`; đánh
dấu đoán thêm trần không giãn + ghi sổ + reset chuỗi). Sau khi trả lời đúng mà
đã đánh dấu, dòng kết quả nói rõ đã ghi chưa chắc và sẽ ôn lại sớm hơn.
Ngoài phạm vi: thi thật (không đổi), kiểm tra đầu vào và luyện thêm/cram
(không ghi lịch), câu gõ/xây dựng (không phải đoán trắc nghiệm), thẻ lật gợi
nhớ (đã có Chưa nhớ/Đã nhớ/Dễ), câu luyện AI trong gia sư (không ghi lịch FSRS).

### Tương thích dữ liệu cũ
- Bản ghi cũ không có `guessed` đọc như chưa đoán; không migration, không đổi
  schema/sync. Client cũ bỏ qua cờ lạ trên máy; thẻ FSRS và sổ lỗi vẫn hợp lệ.
- Đánh dấu rồi trả lời sai, hoặc bật rồi tắt trước khi chọn: không để lại dấu
  vết nào ngoài kết quả sai thông thường.

## G. Không gọi AI khi người học chưa hỏi

Thay đổi chính sách (QUANG duyệt 2027-01-01, thay quy tắc feedback #2/#4 cũ
"thiếu giải thích soạn sẵn thì AI tự phân tích"): **AI chỉ chạy khi người học
chủ động bấm hỏi.**

- Mở Gia sư (tab/trang) với lịch sử trống: không tự gửi lời mở đầu/thử thách
  đầu tiên. Hiện trạng thái trống mời hỏi, kèm nút rõ ràng theo ngữ cảnh
  ("Hỏi gia sư giải thích câu này" khi đang xem một câu, hoặc gợi ý bắt đầu)
  — bấm nút mới gọi AI. Xoá lịch sử cũng về trạng thái trống này, không tự
  gọi lại.
- Ngoại lệ có chủ đích: bấm nút "Hỏi gia sư về lỗi này" (sổ lỗi, bài học, đề
  thi, luyện tập) **là** hành động hỏi, nên lời giải thích mở đầu được gửi
  ngay khi tấm gia sư mở, không bắt bấm lần hai. Cờ ý định `askFirst` chỉ do
  các nút hỏi tường minh đặt và bị tiêu thụ ngay lần mở đầu; mở lại tab hay
  xoá lịch sử không tự hỏi lại.
- Trả lời đúng/sai mà thiếu giải thích soạn sẵn: hiện nút "Hỏi gia sư giải
  thích" thay cho vùng AI tự tải; chỉ khi bấm mới gọi `tutor.explain`. Đường
  lỗi giữ nguyên: chưa đăng nhập, dự trữ quota cho hỏi tay, lỗi mạng có nút
  Thử lại.
- Giải thích soạn sẵn hiện ngay như cũ và AI không giải thích lại (không nút
  hỏi thêm trong vùng giải thích). Câu đơn giản đúng vẫn gọn, không giải
  thích; câu đơn giản sai chỉ có đáp án in vẫn có nút hỏi gia sư.
- Test kỳ vọng cũ về tự gọi AI được cập nhật theo chính sách mới, ghi rõ trong
  test/backlog; không xoá test để qua.
- Ngoài phạm vi: làm mới bộ nhớ gia sư sau khi người học đã trò chuyện, tạo
  câu luyện khi bấm nút, luyện nói — đều bắt đầu từ hành động của người học.

## Kiểm thử
- Test đơn vị mới `tests/v108-*.test.mjs`: lịch câu đoán (mới/trưởng thành/
  sớm/scheduler cũ), sổ lỗi, chữ số câu Hôm nay, trạng thái đã xong, nút hỏi
  gia sư thay vùng tự tải, skip link/summary/sticky CSS.
- Cập nhật test cũ kỳ vọng tự gọi AI (`explain-v96`, `feedback-v93`,
  `answer-explanation-v61`, e2e liên quan) theo chính sách G.
- E2E mới `tests/e2e/v108-*.spec.mjs`: 360×740 nút chính trong viewport,
  360/390/768/1440 sáng/tối không tràn ngang, thanh dính dưới không che giải
  thích, skip link bằng bàn phím, gia sư mở không gọi AI (đếm request),
  câu thiếu giải thích chỉ gọi AI sau khi bấm.
- `npm run check`, `npm run test:coverage`, e2e liên quan; không nới ngân sách
  dung lượng/chất lượng.

## Giới hạn đã biết
- Chưa kiểm chứng máy thật (safe-area iOS, bàn phím ảo, Safari standalone).
- Thứ tự thị giác nút chính trên điện thoại khác thứ tự DOM: người dùng bàn
  phím/screen reader trên điện thoại vẫn gặp nút sau nội dung thẻ như trước;
  đổi cả DOM sẽ xáo trộn bố cục PC đã ổn định, để dành quyết định riêng.
- Ở v108–v111 cờ `guessed` không đồng bộ; trạng thái cần ôn lại chỉ đồng bộ qua
  sổ lỗi + `run` của thẻ FSRS. v113 đã sửa, không cần thêm cột.
- Ảnh chụp màn hình e2e lưu ngoài repo khi chạy; headless Linux không đại diện
  Safari/iOS hay Chrome Android.

## Ngân sách dung lượng

Tính năng v108 cộng ~13,4 KB vào app shell, vượt trần 2,95 MB và CSS gzip 70 KB. Không nới trần: cắt cơ học chỉ trong file thuộc phạm vi E/F/G, giữ nguyên hành vi — bỏ blank line, nén/rewrap/rút comment dài, nối import nhiều dòng, bỏ `export` không dùng ngoài file, helper `flipGuess` dùng chung. File ngoài phạm vi không chạm. Kết quả shell và CSS gzip đều dưới trần (test `sw-caching`, `phone-light-v62`, `quality-budgets-v60` xanh).
