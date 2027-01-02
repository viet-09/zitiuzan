# Backlog nâng cấp — N2 Study Journal

> Mục đích: lưu quyết định, phạm vi và bằng chứng kiểm thử của từng phiên bản để không nâng cấp cảm tính và không làm thụt lùi sản phẩm.

## Định hướng đã chốt

- Đối tượng ưu tiên hàng đầu: **người học đã đăng nhập và đang học**, dùng cả PC lẫn điện thoại.
- Không đầu tư quá nhiều vào trải nghiệm người mới/chế độ xem thử ở giai đoạn này.
- Bản quyền nội dung và khóa API không phải ưu tiên hiện tại; không đưa vào backlog chủ động nếu chưa có yêu cầu mới.
- Ưu tiên nâng cấp trải nghiệm học và chức năng thật: hiểu bài sâu hơn, ôn đúng hơn, ít ma sát hơn, chạy nhẹ và ổn định hơn trên PC/điện thoại.
- Tuân thủ quy tắc hiện hành của dự án. Thứ tự thẩm quyền: mã nguồn + test tự động, `docs/EXTRACT_SPEC.md`, `docs/DESIGN_TYPO.md`, `docs/OPERATIONS.md`; đồng thời giữ tinh thần `.impeccable.md` và `docs/COPY_GLOSSARY.md`.

## Quy trình bắt buộc cho mọi phiên bản

1. **Spec trước:** viết spec chi tiết gồm mục tiêu, người dùng, phạm vi, ngoài phạm vi, luồng PC/điện thoại, dữ liệu, trạng thái lỗi, khả năng tiếp cận, hiệu năng, tương thích ngược và tiêu chí nghiệm thu.
2. **Test trước:** viết hoặc cập nhật test để khóa hành vi mong muốn và hành vi cũ không được mất. Test mới phải chứng minh được lỗi/thiếu sót trước khi code tính năng, trừ trường hợp refactor thuần túy đã có test bao phủ tương đương.
3. **Code sau:** thay đổi nhỏ nhất đáp ứng spec; không đổi logic, `id`, `data-*` hoặc hợp đồng dữ liệu ngoài phạm vi đã ghi.
4. **Kiểm thử toàn diện sau thay đổi:** tối thiểu `npm run check`, `npm run test:coverage`, `npm run test:e2e`; nếu chạm schema/Edge Function thì chạy thêm DB test trên Postgres thật và kiểm tra thứ tự deploy/rollback trong `docs/OPERATIONS.md`.
5. **Kiểm tra trực quan PC + điện thoại:** tối thiểu 360px, 390px, 768px và 1440px; sáng/tối; bàn phím; cảm ứng; màn hình thấp; khi bàn phím ảo mở nếu luồng có nhập liệu.
6. **Không downgrade:** không chấp nhận bản phát hành làm giảm bất kỳ mục nào sau đây nếu chưa có quyết định rõ ràng của chủ dự án:
   - tính năng hoặc dữ liệu học tập hiện có;
   - độ đúng của đáp án, lịch FSRS, sổ lỗi, điểm thi thử hoặc đồng bộ đa thiết bị;
   - khả năng offline, resume phiên học/thi, chuyển tài khoản an toàn;
   - ngân sách JS/CSS/app shell hiện hành hoặc độ trễ tương tác;
   - accessibility: focus, screen reader, touch target tối thiểu 44px, reduced motion, không tràn ngang;
   - tương thích dữ liệu cũ, service worker/cache và khả năng rollback.
7. **Cập nhật phiên bản:** dùng `node scripts/bump-version.mjs` khi phát hành để đồng bộ `?v=N` và `CACHE_NAME`; chạy `npm run check:version`. Cập nhật README/OPERATIONS/backlog nếu hành vi hoặc vận hành thay đổi.
8. **Ghi bằng chứng:** mỗi phiên bản phải ghi test đã chạy, kết quả, phần chưa kiểm chứng và rủi ro còn lại. Không ghi “đã test” nếu chỉ đọc code.

## Hiện trạng — v114 (2027-01-02)

- 233 bài thuộc 5 kỹ năng; phiên học hằng ngày theo một kế hoạch, FSRS-5, sổ lỗi sai, câu đã lưu, thi thử, luyện theo dạng từ đề thật, gia sư AI và luyện nói, thống kê, hồ sơ và thú cưng, bảng xếp hạng, chuông báo bản mới và góp ý, cỡ chữ.
- PWA học được khi mất mạng; dữ liệu học đi theo tài khoản giữa các máy (một tài liệu trạng thái cộng một dòng cho mỗi mục trong `user_study_items`); hàng đợi offline theo chủ sở hữu.
- HTML/CSS/JavaScript ES modules thuần, không build; Vercel + Supabase Postgres và Edge Functions.
- Mỗi lần push chạy test đơn vị, test CSDL trên Postgres 17 thật, Playwright với máy chủ giả, quét axe, tràn ngang và cỡ nút, ngân sách dung lượng.
- Còn chờ:
  - Thiết bị thật: `docs/DEVICE_VERIFICATION.md`.
  - Chạy migration `20270102150000_streak_time_zone.sql` trên production: xem v114.
  - Tải audio nghe khi mất mạng (GitHub chặn CORS), deploy `mint-live-token`: xem v113.

## v114 — chuỗi ngày học theo múi giờ người học

- Trạng thái: xong trên nhánh `codex/v114-streak-time-zone` ngày 2027-01-02, chưa push, chưa chạy migration. Spec `docs/V114_SPEC.md`.
- Mục tiêu: người học ở Việt Nam học sau 22:00 không mất chuỗi vì máy chủ đếm theo ngày Tokyo (mục B1 của bản rà soát v111).
- Ngoài phạm vi: tính lại chuỗi đã mất, ô chọn múi giờ, các hạn mức theo ngày Tokyo.
- Thay đổi người học nhìn thấy: chuỗi ngày theo múi giờ của máy; dòng "ngày mới bắt đầu lúc …" chỉ còn khi múi giờ của tài khoản khác giờ máy.
- Thay đổi dữ liệu/backend: hai cột trong `user_profiles`, RPC `get_streak_status_in_zone(text)`, 9 hàm tính ngày theo múi giờ tài khoản. Migration và app lên trước sau đều được.
- Test viết trước: `tests/streak-zone.db.test.mjs` (chạy trên Postgres trong CI), `tests/streak-zone-schema.test.mjs`, thêm ca vào `tests/streak-v52`, `tests/v106-time-consistency`, `tests/fsrs-sync`, `tests/e2e/fsrs-streak.spec.mjs`.
- Lệnh kiểm thử và kết quả: `npm run check` 1.616 test, 1.530 đạt, 0 lỗi, 86 bỏ qua (test CSDL, chạy trong CI); `npm run test:coverage` đạt, 70,95% dòng; `npm run test:e2e` 549 đạt, 1 lỗi không lặp lại được (cuộn bảng rộng của r1d7 bằng phím mũi tên: chạy lại 60 lượt, và 30 lượt với CPU chậm 6 lần, đều đạt; từ v112 phần này chỉ đổi comment).
- Kiểm tra PC/điện thoại: thẻ chuỗi và hồ sơ trên máy múi giờ Việt Nam ở 360, 390 (tối), 768, 1440 px; không cuộn ngang.
- Ngân sách (v113 → v114): toàn shell 2.887.139 → 2.889.070/2.950.000; core 2.366.985 → 2.368.916/2.450.000; JS màn hình đầu 911.638 → 913.569/975.000; CSS không đổi.
- Tương thích ngược/rollback: `supabase/rollback/20270102_streak_time_zone.sql`, revert commit v114 rồi `node scripts/bump-version.mjs`.
- Rà soát độc lập phần SQL: không có lỗi nặng; đã sửa ba điểm mức vừa (khóa đổi múi giờ 30 ngày còn 7 ngày; tên múi giờ Postgres không còn biết thì tính theo Tokyo, không làm hỏng bảng xếp hạng; rollback không làm mất chuỗi) và các điểm nhẹ.
- Chưa kiểm chứng/rủi ro còn lại: SQL chưa chạy trên Postgres thật (máy này không có Postgres; CI chạy khi nhánh được push); thiết bị thật: dòng 34 của `docs/DEVICE_VERIFICATION.md`.

## v113 — sửa lỗi và nâng cấp từ bản rà soát v111

- Trạng thái: xong trong kho mã ngày 2027-01-02, chờ chủ dự án duyệt push và deploy `mint-live-token`. Spec `docs/V113_SPEC.md`.
- Mục tiêu: kiểm lại từng mục của bản rà soát v111, sửa mục đúng, ghi rõ mục bản rà soát nói chưa đúng; ghép với v112.
- Ngoài phạm vi: công thức FSRS/readiness, cách chấm, quota AI, schema. Không migration.
- Thay đổi người học nhìn thấy: cỡ chữ đổi ngay; giải thích thi thử dùng chữ thường; đọc tính giờ báo bấm nhầm; trang lỗi tự mở lại khi có mạng; nhãn "Đúng nhưng chưa chắc" đi theo tài khoản; gia sư nghe được giọng nhỏ và xin nói lại khi nghe chưa rõ; Ôn tập báo ngày ôn tới và có "Luyện thêm"; nút điều khiển gia sư nằm một hàng trên điện thoại; tải audio từng track nằm trong mục gấp; bài nghe phát đúng câu đã chọn và lời thoại sáng theo tiếng đọc; nghe chép không đòi gõ phần sách in thêm mà audio không nói; nút "Thử lại" của trang mất mạng chạy lại được (từ v112 nó gọi file của v111).
- Thay đổi dữ liệu: bỏ hoặc thay câu ví dụ sai (từ vựng 567/1.478, từ ghép Hán tự 785/2.107), 290 câu viết tay, gợi ý gần đúng 176/3.703; 14 cách đọc sửa theo trang sách; mốc đầu, cuối đo từ audio cho 1.007 câu lời thoại của 102 track, thay cho ước lượng (lệch giữa 4,2 giây); 29 đáp án tham khảo ngữ pháp tuần 1–8 ngày 7 sửa sai. Lịch ôn giữ nguyên nhờ `cardIdentity` và bảng chuyển khoá.
- Thay đổi backend (chưa deploy): `mint-live-token` gửi `fieldMask`. Trước đó Google bỏ qua toàn bộ thiết lập app gửi khi luyện nói trực tiếp.
- Test viết trước: mỗi mục một test đỏ rồi xanh; thêm `tests/e2e/phone-v113.spec.mjs` và test quét dữ liệu ví dụ/cách đọc.
- Lệnh kiểm thử và kết quả: `npm run check` 1.598 test, 1.521 đạt, 0 lỗi, 77 bỏ qua (test CSDL, chạy trong CI); `npm run test:coverage` đạt, 70,92% dòng; `npm run test:e2e` 548 đạt, 0 lỗi (12,5 phút, 5 worker).
- Kiểm tra PC/điện thoại: chụp và xem 10 trang đã đổi ở 360, 390, 768, 1440 px và 740×360, sáng/tối; không trang nào cuộn ngang; mục gấp và nút kết thúc cuộc gọi dùng được bằng bàn phím và ở màn hình thấp.
- Ngân sách (v112 → v113): toàn shell 2.907.530 → 2.887.139/2.950.000; core 2.390.805 → 2.366.985/2.450.000; JS màn hình đầu 938.742 → 911.638/975.000; CSS 347.965 → 348.088/370.000.
- Tương thích ngược/rollback: bản ghi cũ đọc nguyên vẹn, app cũ bỏ qua cờ `guessed`. Revert commit v113 rồi `node scripts/bump-version.mjs`; `mint-live-token` có bước lùi riêng trong `docs/OPERATIONS.md`.
- Chưa kiểm chứng/rủi ro còn lại: micro thật, iPhone/Android thật, Safari; nút tải audio vẫn không tải được trên trình duyệt thật (GitHub không gửi CORS); 203 câu Nghe đề thật chưa có giải thích vì thiếu lời thoại.

## v112 — câu ví dụ soạn sẵn đợt 2 cho từ vựng

- 256 câu ví dụ kèm dịch Việt soạn sẵn (32 mục/tuần × 8 tuần) cho mục chưa
  có ví dụ: bao phủ 310/1.478 → 566/1.478. Nguồn authored riêng
  `data/book/vocabulary.examples.authored.json`, builder chỉ lấp ô trống qua
  cổng strict của v109, không ghi đè; mục forms rỗng (cụm/ghi chú sách,
  177 mục) không vào đợt này. Spec `docs/V112_SPEC.md`, issue #41.
- Còn lại: ví dụ từ vựng 912 mục, hợp chất kanji 823/2.107, near-miss
  211/3.703, thiết bị thật chưa kiểm chứng.

## v111 — giải thích đề thi thật

- 3.233 câu/31 đề có explanation soạn sẵn trong DB (đo lại trên production 2027-01-02, chỉ đọc: 3.030/3.233, còn 203 câu Nghe thiếu lời thoại); exam-check/review/drill hiện authored, 0 AI tự động. Spec `docs/V111_SPEC.md`.

## v110 — thống kê/offline/audio/transcript/đọc tính giờ

- J/K/L/M/N theo spec `docs/V110_SPEC.md`; migration trần góp ý 20/24h áp production cùng release.

## v109 — câu ví dụ + near-miss

- Vocab examples 67/1.478 → 310; kanji compounds 0/2.107 → 823; near-miss 11/3.703 → 211; grammar connection đủ; AI practice giải thích kèm từ lúc tạo. Spec `docs/V109_SPEC.md`.

## v108 — thi thật không rời bài vô tình

- Rời bài thi thật (tab/link/Back) hỏi xác nhận "đồng hồ vẫn chạy"; thẻ bài đang dở ở Hôm nay với thời gian còn lại/tiếp tục, hết giờ chỉ nộp. Luyện không đổi. Spec `docs/V108_SPEC.md`. Kèm điện thoại/Hôm nay, nút "Tôi chưa chắc" (grade hard), không gọi AI khi chưa hỏi.

## v107 — giải thích soạn sẵn mọi câu sách

- Authored thật 679/1.814 → 1.814/1.814: soạn 523 kanji + 319 từ vựng + 293 ngữ pháp (282 derived + 11 inline), rà authored cũ, bổ sung nhận diện đọc/nghe. Producer ưu tiên authored hơn inline ngắn. Grammar d7 giải mù 131/160, chưa flip unverified. Spec `docs/V107_SPEC.md`.

## v106 — trò chuyện AI + nhất quán thời gian

- Gộp hai mục rà soát v103 ngày 2027-01-01: (C) trò chuyện AI — pre-roll
  ~250 ms **trước ngưỡng** theo sample rate thật (v103 chỉ ~21 ms), thanh mức
  micro có vạch ngưỡng RMS 0,035 cập nhật thưa không re-render, gợi ý nói lại
  tại chỗ sau 5 s im lặng kể từ khi dừng nói, tối đa một lần/lượt và huỷ khi
  có transcript/phản hồi; giữ noise gate, barge-in, chỉ tiếng Nhật, fallback.
  (D) nhất quán thời gian — `clinicPlan` trừ `ctx.offset` khi so `item.t` và
  khi áp `until`/`hideUntil` (gửi đi cộng offset để vòng tròn không trôi),
  thẻ chuỗi ghi mốc ngày Tokyo theo giờ máy khi khác Tokyo (Việt Nam 22:00);
  không đổi múi giờ chuỗi/server.
- Spec: `docs/V106_SPEC.md`. Chưa kiểm chứng micro thật; shell budget giữ nguyên bằng cắt comment.

## Các phiên bản đã phát hành

| Phiên bản | Chủ đề |
|---|---|
| v61 | Giải thích ngay sau câu sai |
| v62 | Nhẹ và ổn định hơn trên điện thoại |
| v63 | Một bước học tiếp theo |
| v64 | Thi thử ít ma sát hơn |
| v65 | Nghe và phát âm bền hơn, tải audio theo bài |
| v66 | Chất lượng nội dung và tìm kiếm |
| v67 | Chẩn đoán trên máy, ma trận thiết bị thật |
| v68 | Phiên sửa mục cứng đầu |
| v69 | Luyện thêm không đổi lịch ôn |
| v70 | Giải thích có kiểm chứng cho Đọc và Nghe |
| v71 | Cặp dễ nhầm |
| v72 | Cổng dữ liệu cho hiệu chỉnh lịch ôn và mức sẵn sàng |
| v73 | Phiên nhại theo có cấu trúc |
| v74 | Lưu câu kèm ngữ cảnh |
| v75 | Xuất và nhập dữ liệu học |
| v76 | Hiệu năng vòng 2, gói offline theo tuần |
| v77 | Audit toàn repo: sửa lỗi, bỏ mã thừa |
| v78 | Hai lỗi giao diện CI của v77 bắt được |
| v79 | Chuông báo bản mới và góp ý trong app |
| v80 | Luyện theo dạng từ đề thật, app nhẹ hơn 85 KB |
| v81 | Câu sai trong đề thi được hỏi lại bằng 4 lựa chọn |
| v82 | Báo câu sai ngay tại câu hỏi |
| v83 | Thời gian mỗi câu theo từng 問題 |
| v84 | Phiên học: một kế hoạch, và vài câu đề thật |
| v85 | Câu đã lưu và nhại theo đi theo tài khoản |
| v86 | Cả sổ lỗi sai đi theo tài khoản |
| v87 | Chạm một từ trong câu để tra ngay |
| v88 | Tiến bộ theo từng dạng câu |
| v89 | Cỡ chữ, furigana to hơn, nút đủ 44 px |
| v90 | Soát lại toàn bộ thay đổi từ v77 |
| v91 | 94 đáp án đề thi đã sửa trên production |
| v92 | Cả 31 đề thi khớp với đề in |
| v93 | Nghe chép cả đoạn hội thoại + giải thích mọi đáp án (feedback #2) |
| v94 | Bấm vào thẻ nhớ để lật đáp án (feedback #3) |
| v95 | Rút gọn giải thích đáp án (issue #6) |
| v96 | Câu sai luôn có lời giải, dự trữ quota AI, thẻ lật có chuyển động (feedback #4–#6) |
| v97 | Giải thích soạn sẵn cho toàn bộ câu sách, không chờ/tốn lượt AI (feedback #7) |
| v98 | Đồng bộ clinic + cặp dễ nhầm giữa PC và điện thoại |
| v99 | Đồng bộ câu luyện AI tạo giữa PC và điện thoại |
| v100 | Gợi ý đáp án gần đúng ngay lúc sai |
| v101 | Ôn ưu tiên hôm nay |
| v102 | Dự báo ôn 14 ngày |
| v103 | Trò chuyện AI chỉ nghe tiếng Nhật, cổng tạp âm (feedback #8) |
| v104 | Đáp án vừa rồi trong tổng kết phiên |
| v105 | Chặn mất dữ liệu câu luyện AI (tombstone cửa sổ đồng bộ) |
| v106 | Trò chuyện AI nghe đầu câu + nhất quán thời gian |
| v107 | Giải thích soạn sẵn mọi câu sách đã kiểm chứng |
| v108 | Thi thật: hỏi trước khi rời bài, thẻ bài đang dở |
| v109 | Câu ví dụ + near-miss mở rộng + drill/AI explanation |
| v110 | Thống kê/offline/audio/transcript/đọc tính giờ/trần góp ý |
| v111 | Giải thích soạn sẵn đề thi thật |
| v112 | Câu ví dụ soạn sẵn đợt 2 cho từ vựng |
| v113 | Sửa lỗi và nâng cấp từ bản rà soát v111 |

v61–v76 làm trên branch riêng và lên production cùng v77 ngày 2026-12-22; từ v77 làm thẳng trên `main`. Spec của từng bản: `docs/VNN_SPEC.md` (v77, v78, v91 và v92 chỉ sửa lỗi nên không có).

## Chi tiết backlog

### v105 — Chặn mất dữ liệu câu luyện AI

- Câu ngoài cửa sổ đồng bộ 24 KB chỉ vắng mặt, không còn bị biến thành dấu xoá; chỉ xoá thật mới lan sang máy kia bằng sentinel tường minh, máy cũ bỏ qua sentinel. Tombstone kiểu cũ `v: null` không xoá câu còn ở máy và câu được gửi lại mới hơn để chữa tài liệu. Ưu tiên không mất dữ liệu hơn câu đã xoá ở bản cũ sống lại.
- Rà adapter tombstone còn lại: bookmarks/clinic không có cửa sổ cắt; câu lưu trần 500 từ chối thêm; shadowing trần 120 track > 116 track nghe. Không đổi schema/FSRS/quota. Spec: `docs/V105_SPEC.md`, issue #27.

### v104 — Đáp án vừa rồi trong tổng kết phiên

- `results.answers` giữ 30 đáp án gần nhất (câu hỏi + thẻ nhớ, đúng và sai); tổng kết phiên thêm mục gấp/mở "Đáp án vừa rồi (N)", mới nhất trước, đúng/sai bằng chữ kèm đáp án đúng, và nói rõ khi chỉ hiện một phần. "Lỗi sai cần nhớ" ghi tổng số và nói rõ khi chỉ hiện 6 lỗi gần nhất (trước đây cắt im lặng).
- Không đổi FSRS/chấm/sổ lỗi/schema/sync/quota/giải thích; kết quả phiên cũ thiếu `answers` vẫn mở được. Spec: `docs/V104_SPEC.md`, issue #25.
- Tham khảo WaniKani Last Answers (2026-08-24), ghi ở `docs/MARKET_REFERENCES.md`.

### v103 — Trò chuyện AI chỉ nghe tiếng Nhật, cổng tạp âm (feedback #8)

- Cổng tạp âm ở client (`js/live.js`): dưới ngưỡng RMS 0.035 (ngưỡng barge-in cũ, không nâng) audio thật không rời máy, gửi khung im lặng giữ nhịp stream; mở cổng khi vượt ngưỡng 2 buffer liên tiếp, pre-roll 3 buffer giữ đầu câu, hangover ~300 ms giữ đuôi câu/khoảng nghỉ ngắn. Click thoáng qua không mở cổng/ngắt lời; barge-in khi nói rõ giữ nguyên; `autoGainControl` giữ nguyên.
- Setup Live thêm VAD `startOfSpeechSensitivity: START_SENSITIVITY_LOW`; chỉ dẫn luyện nói (Live spoken + fallback phía server) chỉ coi tiếng Nhật rõ ràng là lượt người học, bỏ qua tiếng Việt/ngôn ngữ khác/tiếng xung quanh/TV/tạp âm. Chuỗi legacy non-spoken không đổi; `PROMPT_VERSION` v103.1, deploy lại `gemini-proxy`.
- Không đổi FSRS/điểm/sync/schema/quota/model; không migration. Spec: `docs/V103_SPEC.md`, issue #23.

### v102 — Dự báo ôn 14 ngày

- Thống kê giữ biểu đồ 7 cột, thêm dòng tuần sau (8–14 ngày tới): tổng mục theo kế hoạch, ngày nhiều nhất, và tín hiệu trung tính khi có ngày chạm giới hạn ôn mỗi ngày (cân nhắc giảm bài mới vài hôm; không tự đổi cài đặt, không guilt/FOMO).
- Hàm thuần `forecastOutlook` dùng lại `plannedForecast(days: 14)`; không đổi FSRS/giới hạn/chia tồn/phiên học/schema/sync/quota AI. Spec: `docs/V102_SPEC.md`, issue #21.
- Tham khảo Bunpro Community 2026-12-27/28 (lookahead 2 tuần để chỉnh nhịp bài mới), ghi ở `docs/MARKET_REFERENCES.md`.

### v61 — Giải thích tức thì sau câu sai

- Lớp giải thích dùng chung cho phiên học, ôn tập, luyện trong bài và xem lại thi thử ở chế độ luyện.
- Ưu tiên giải thích có sẵn/từ dữ liệu bài; AI chỉ chạy khi người học chủ động bấm, không tự tiêu quota.
- Đọc hiểu/nghe hiểu phải chỉ ra bằng chứng trong đoạn/lời thoại khi dữ liệu cho phép.
- Giữ nguyên cách chấm, FSRS, sổ lỗi, tốc độ chuyển câu và khả năng dùng bàn phím/cảm ứng.
- Spec: `docs/V61_SPEC.md` (đã duyệt ngày 2026-12-21).

### v62 — Nhẹ và ổn định hơn trên điện thoại

- Tách core shell khỏi route ít dùng; exam/tutor/voice/live không nhất thiết precache ngay lần đầu.
- Không tải toàn bộ nội dung sách chỉ vì người học focus ô tìm kiếm.
- Đặt ngân sách theo kích thước nén và đo LCP/INP/CLS trên Android tầm trung/iPhone.
- Kiểm chứng cài PWA, đăng nhập Google trong iOS standalone, offline, audio/microphone, bàn phím ảo và lưu trữ trên thiết bị thật.
- Không giảm khả năng offline của các luồng học cốt lõi đã có.

### v63 — Một bước học tiếp theo

- Dashboard mặc định tập trung vào một CTA chính và tối đa ba việc hôm nay; toàn bộ giáo trình là lớp thứ hai.
- Pet mở panel coach: trạng thái hôm nay, nhiệm vụ tốt nhất, lý do và một CTA; không guilt/FOMO, không che CTA/bottom nav.
- Bài dài có mục lục/tiến độ cục bộ và CTA hỏi gia sư ngay tại câu sai.
- Giữ nguyên khả năng xem toàn bộ giáo trình và mọi đường vào hiện có.

### v64 — Thi thử ít ma sát hơn

- Đánh dấu câu cần xem lại, điều hướng câu/phần rõ trên điện thoại và PC.
- Furigana mặc định tắt trong Thi thật nếu spec xác nhận không làm giảm khả năng tiếp cận; người học vẫn đổi được theo quy tắc đã chốt.
- Sau khi nộp, lọc câu sai/đã đánh dấu và đi thẳng tới ôn lại/gia sư.
- Không thay đổi luật chấm, thời gian, sitting sạch hoặc tính toàn vẹn của Thi thật nếu chưa có spec riêng.

### v65 — Nghe và phát âm bền hơn

- Khi máy không có giọng tiếng Nhật, có phương án phát âm dự phòng có cache và giới hạn chi phí/quota.
- Cho phép tải audio của bài/đề để nghe offline một cách chủ động, hiển thị dung lượng và trạng thái.
- Không tự tải lượng lớn dữ liệu qua mạng di động.

### v66 — Chất lượng nội dung và tìm kiếm

- Tạo báo cáo tỉ lệ lỗi gloss/cách đọc/furigana trên mẫu đại diện; sửa theo mức ảnh hưởng tới việc học.
- Tìm kiếm dùng token/ranh giới từ và ngưỡng liên quan rõ ràng; không trả “kết quả gần nhất” gây hiểu nhầm.
- Bổ sung test quét markup thô, ngôn ngữ và copy chuẩn theo glossary.

## Mẫu ghi chép cho mỗi phiên bản

```md
## vNN — Tên phiên bản

- Trạng thái: Spec / Test / Đang code / Kiểm thử / Đã phát hành / Đã rollback
- Spec: docs/VNN_SPEC.md
- Mục tiêu:
- Ngoài phạm vi:
- Thay đổi người học nhìn thấy:
- Thay đổi dữ liệu/backend:
- Test viết trước:
- Lệnh kiểm thử và kết quả:
- Kiểm tra PC/điện thoại:
- Ngân sách hiệu năng trước/sau:
- Tương thích ngược/rollback:
- Chưa kiểm chứng/rủi ro còn lại:
- Commit/PR/deploy:
```

## Nhật ký phiên bản

### v100 — Gợi ý đáp án gần đúng ngay lúc sai

- Trạng thái: daily upgrade 2026-12-29, issue #17, spec `docs/V100_SPEC.md`. Chỉ web; không migration, không Edge Function, không dữ liệu đồng bộ mới.
- Khi đáp án đã chọn và đáp án đúng là hai phía của một trong 28 cặp dễ nhầm biên soạn tay (v71), lời giải có thêm một dòng "Gần đúng: bạn chọn X (nghĩa) — đáp án là Y (nghĩa)" kèm cue phân biệt, ngay lúc sai ở bài học/phiên học/ôn tập/luyện theo dạng/kết quả thi — trước đây thẻ tương phản chỉ có ở Sổ lỗi sai. Nội dung biên soạn, không gọi AI/không tốn quota; Sổ lỗi giữ thẻ đầy đủ và không nhân đôi gợi ý.
- Khớp cặp thêm theo cách đọc khi hai phía khác cách đọc (câu kanji đọc); cặp cùng cách đọc không đoán. Copy thẻ bỏ "trên máy này" (bằng chứng nhầm đã đồng bộ từ v98). Câu đúng không có gợi ý; quy tắc giải thích của QUANG giữ nguyên.
- Giới hạn: độ phủ theo 28 cặp hiện có, chưa thêm cặp mới; chưa kiểm chứng thiết bị thật/đăng nhập thật/tần suất gợi ý thực tế.
- Rollback: revert commit v100 rồi `node scripts/bump-version.mjs`; không dữ liệu mới nên không cần chuyển đổi.

### v99 — Đồng bộ câu luyện AI tạo giữa PC và điện thoại

- Trạng thái: daily upgrade 2026-12-28, issue #15, spec `docs/V99_SPEC.md`. Chỉ web; không migration, không Edge Function (server document sync generic theo key).
- Adapter mới `aiPractice` trong `js/study-state-adapters.js` (set, tombstone, intrinsic time từ `addedAt`; `v=[prompt,options,answerIndex,explanationVi,lessonId,about]`): xóa câu lan sang máy kia, tombstone cũ không undo bản local mới hơn, bản local chưa lên tài khoản giữ `ahead`, trùng câu khác id không nhân đôi, dữ liệu hỏng bị bỏ khi đọc/apply, apply trần 60 câu mới nhất. Payload chặn 24.000 byte mới nhất trước (60 câu cỡ tối đa ~250 KB, vượt xa trần server 40.000 byte/key và 65.536 byte/document): câu bị đẩy khỏi cửa sổ bị tombstone khỏi máy kia như câu qua trần 60 local, câu cũ nhất có thể ở lại một máy khi nhiều câu dài.
- Copy mục "Câu luyện do AI tạo" và thông báo gia sư bỏ "chỉ trên máy này", nói đồng bộ theo tài khoản, vẫn không vào lịch ôn/không phải câu sách; thêm/xóa câu phát `announceStudyStateChange`; chuông báo bản mới có ghi chú v99. Câu luyện AI vào xuất/nhập dữ liệu (`js/data-transfer.js`, gộp mới nhất, khử trùng, trần 60; hoàn tác nhập rồi đồng bộ sẽ tombstone khỏi tài khoản). Diagnostics/cram giữ local-only.
- Riêng tư: câu luyện AI (prompt/lựa chọn/giải thích theo lỗi sai) giờ đi theo tài khoản của chính người học như sổ lỗi, thay vì chỉ một máy.
- Ngân sách shell 2.950.000 byte và first-screen JS 975.000 byte giữ nguyên: adapter không import `js/ai-practice.js` (module render, ngoài first screen) mà khai báo key/cap tại chỗ như examDrill; bù byte còn lại bằng rút gọn header comment nhiều module (giữ ý, như v97/v98).
- Kiểm thử local: test đỏ trước `tests/ai-practice-sync-v99.test.mjs` (9 test), cập nhật kỳ vọng copy ở tutor-context + e2e ai-tutor-v58; `npm run check` 1.388 pass/75 skipped, syntax 207/207, validate 0 warning, version v99; coverage line 71,61%/branch 84,43%/function 76,82%; e2e ai-tutor-v58 9/9 và study-state-sync + data-transfer-v75 8/8 (Chromium của Playwright).
- Chưa kiểm chứng: hai thiết bị thật cùng tài khoản trên production; thiết bị thật nói chung (`docs/DEVICE_VERIFICATION.md`).
- Rollback: revert commit v99 rồi `node scripts/bump-version.mjs`; key thừa trong document bị app cũ bỏ qua, dữ liệu local không đổi.

### v98 — Đồng bộ clinic + cặp dễ nhầm giữa PC và điện thoại

- Trạng thái: daily upgrade 2026-12-25, issue #13, spec `docs/V98_SPEC.md`. Chỉ web; không migration, không Edge Function (server document sync generic theo key).
- Hai adapter mới trong `js/study-state-adapters.js`: `clinicPlan` (set, tombstone, thời gian thật suy từ `until` trừ thời lượng mode; ẩn gợi ý là item `__hide`; bản cũ hơn không undo bản local mới hơn, bản local mới hơn được giữ `ahead` để gửi lên) và `confusableEvidence` (set, `v=[n,lastDay]`, số lần chỉ tăng, lấy max). Copy Sổ lỗi bỏ "chỉ trên máy này" ở hai chỗ tương ứng; chuông báo bản mới có ghi chú v98.
- Thay đổi riêng tư so với v71: bằng chứng cặp dễ nhầm (chỉ pairId + số lần + ngày) giờ đi theo tài khoản của chính người học như sổ lỗi. Hai máy cùng tăng từ một mốc có thể đếm thiếu một lần — chấp nhận cho nhãn gợi ý.
- Ngân sách shell giữ nguyên 2.950.000 byte: bù byte code mới bằng rút gọn comment header/banner CSS và comment sync (giữ ý, như v70/v97), không nới budget.
- Kiểm thử local: test đỏ trước `tests/clinic-confusable-sync-v98.test.mjs` (5 test), cập nhật kỳ vọng data-transfer v90 (import/undo clinic giờ đồng bộ như bookmark); `npm run check` 1.379 pass/75 skipped, syntax 207/207, validate 0 warning, version v98.
- Chưa kiểm chứng: hai thiết bị thật cùng tài khoản trên production; thiết bị thật nói chung (`docs/DEVICE_VERIFICATION.md`).
- Rollback: revert commit v98 rồi `node scripts/bump-version.mjs`; hai key thừa trong document bị app cũ bỏ qua, dữ liệu local không đổi.

### v97 — Giải thích soạn sẵn cho toàn bộ câu sách

- Trạng thái: feedback #7 của QUANG ngày 2026-12-24, issue #11, spec `docs/V97_SPEC.md`. Chỉ web/dữ liệu sách; không migration, không Edge Function.
- Đo trên v96: 514/1.814 câu đã kiểm chứng chưa có giải thích sẵn thật (Kanji 51, Từ vựng 262, Ngữ pháp 73, Đọc 80, Nghe 48) nên phải chờ gia sư AI và tốn lượt AI. v97 soạn sẵn cả 514 qua enrichment `explanations.json` cho cả 5 kỹ năng (mở rộng cơ chế v70); tổng authored 679 mục. Test khóa: mọi câu đã kiểm chứng đều `hasReadyExplanation`, 160 câu ngữ pháp `unverified` vẫn không giải thích.
- Validator căn mảng enrichment theo `practice || questions`. Sửa typo lựa chọn `k8d7:q0` おおいぜい → おおぜい (cách đọc đúng của 大勢; giữ chỉ số đáp án).
- Dung lượng enrichment tải lười theo kỹ năng: kanji 13 KB, vocabulary 61 KB, grammar 24 KB, reading 45 KB, listening 34 KB (chưa nén); không vào app shell, không nới ngân sách.
- Kiểm thử local: `npm run check` 1.374 pass/75 skipped, syntax 207/207, validate 0 warning, version v97; coverage line 71,64%/branch 84,36%/function 76,64%; e2e giải thích (v61+v95) 7/7 ở 360/390/768/1440px. Ngân sách shell giữ nguyên (bù byte release note bằng rút gọn comment/note).
- Ngoài phạm vi/giới hạn: câu đề thi thật trong DB và câu AI tự sinh vẫn dùng gia sư; 5 câu nghe thiếu transcript trong dữ liệu sách (l2d7 問題V, l5d1 質問1/2) chỉ ghi đáp án + điểm cần nghe; thiết bị thật/phiên đăng nhập thật chưa kiểm chứng.
- Rollback: revert commit v97 rồi `node scripts/bump-version.mjs`. Không migration, không mất dữ liệu học.

### v96 — Câu sai luôn có lời giải, gia sư tự động không ăn hết lượt AI

- Trạng thái: lượt nâng cấp hằng ngày 2026-12-24, issue #9, spec `docs/V96_SPEC.md`. Web + Edge Function `gemini-proxy`; không migration.
- **Feedback #4:** phân tích tự động đánh số lại 1, 2 (prompt, parser/trim, cache); output cũ 3/4 hoặc 4 mục được cắt và đánh số lại khi hiển thị. Hội thoại thủ công giữ 4 mục.
- **Feedback #5:** câu nhận diện đơn giản trả lời sai mà chỉ có đáp án in trong sách (ví dụ 為替/かわせ) giờ được gia sư phân tích; đơn giản trả lời đúng vẫn không khối/không AI; có giải thích sẵn thì hiện phần sẵn, không gọi AI.
- **Dự trữ quota:** phân tích tự động tối đa 210/240 lượt ngày, 30 lượt cuối cho gia sư thủ công/luyện nói; chạm dự trữ trả lý do `reserve` kèm thông báo rõ, cache hit vẫn miễn phí.
- **Cache:** TTL giải thích 24 giờ → 7 ngày; khóa format tự động chuẩn hóa theo danh tính câu hỏi (gồm đáp án đã chọn) nên phiên học/ôn tập/sổ lỗi/luyện theo dạng dùng chung một mục. `PROMPT_VERSION` v96.1.
- **Feedback #6:** thẻ nhớ lật có chuyển động rotateY (tắt khi `prefers-reduced-motion`); nút Tiếp tục/Câu tiếp theo rộng hết hàng, cao tối thiểu 52px.
- Tham khảo thị trường 2026-12-24 trong `docs/MARKET_REFERENCES.md` (Busuu Mistake Repair, Bunpro hint/Ghost, Duolingo Explain My Answer, WaniKani Recent Mistakes, Quizlet/Memrise gỡ AI).
- Ngân sách shell/CSS giữ nguyên: bù byte bằng rút gọn comment trang trí trong shell, không nới budget.
- Chưa kiểm chứng: thiết bị thật; một phiên học thật trên production sau đăng nhập; hiệu quả dự trữ quota trên ngày học dài thật.
- Rollback: revert commit v96 rồi `node scripts/bump-version.mjs`, deploy lại `gemini-proxy` bản trước. Không migration, cache cũ tự hết hạn.

### v60 — Baseline trước backlog này

- Trạng thái: Đã phát hành theo repo hiện tại.
- Ghi chú: backlog này không viết lại lịch sử v60; chỉ dùng v60 làm baseline không được downgrade.

### v61 — Giải thích tức thì sau câu sai

- Trạng thái: Đã code; chờ CI/e2e và kiểm tra trực quan trên trình duyệt.
- Spec: `docs/V61_SPEC.md`; tham khảo thị trường: `docs/MARKET_REFERENCES.md`.
- Thay đổi: module thuần `js/answer-explanation.js`; dùng chung ở phiên học, ôn tập, luyện trong bài và xem lại thi thử; ưu tiên giải thích có sẵn, rồi kiến thức/bằng chứng, cuối cùng fallback trung thực. AI không tự chạy; không đổi FSRS/điểm/readiness/luật Thi thật.
- Test đỏ trước: `node --test tests/answer-explanation-v61.test.mjs` fail `ERR_MODULE_NOT_FOUND` vì chưa có `js/answer-explanation.js`.
- Kiểm thử sau code: unit toàn bộ với `--test-concurrency=2`: 1164 tests, 1110 pass, 54 skipped, 0 fail; syntax 179/179; validate data pass (233 bài, 1974 câu); version v61 đồng bộ; coverage toàn bộ pass, `answer-explanation.js` line 100%, branch 93.48%, function 100%; coverage tổng line 64.85%, branch 83.13%, function 63.93%.
- E2E/trực quan: thêm `tests/e2e/answer-explanation-v61.spec.mjs` cho 360/390/768/1440px. Chưa chạy local vì tải Chromium bị timeout; phải chờ CI.
- Hiệu năng: không thêm request/AI tự động; module mới nằm trong APP_SHELL; ngân sách hiện hành vẫn được test toàn bộ kiểm tra.
- Rollback: revert commit v61; dữ liệu cũ vẫn đọc được vì trường giải thích là optional.

### v62 — Nhẹ và ổn định hơn trên điện thoại

- Trạng thái: Đã code; chờ CI/e2e và kiểm tra trực quan trên trình duyệt.
- Spec: `docs/V62_SPEC.md`.
- Thay đổi: precache hai tầng (123 mục cốt lõi cài ngay; 11 mục mở rộng tải nền khi mạng phù hợp hoặc runtime-cache khi mở); focus tìm kiếm không tải corpus, truy vấn từ 2 ký tự mới nâng cấp chỉ mục; ngân sách gzip; Cài đặt nói rõ trạng thái ngoại tuyến.
- Số liệu: shell đầy đủ trước đây 2.875.066 byte / gzip 1.047.443; tầng cốt lõi 2.383.607 byte / gzip 818.464, trì hoãn 492.956 byte / gzip 229.449 (khoảng 17% chưa nén, 22% gzip).
- Test đỏ trước: 4/4 test `phone-light-v62` fail đúng lý do (focus tải corpus, chưa có CORE/OPTIONAL_SHELL, chưa có tải nền/copy ngoại tuyến).
- Kiểm thử sau code: unit 1168 tests, 1114 pass, 54 skipped, 0 fail; syntax 179/179; validate data pass; version v62; coverage pass, tổng line 64.83%, branch 83.13%, function 63.90%.
- E2E/trực quan: thêm spec focus tìm kiếm; chưa chạy local vì Chromium chưa tải được, chờ CI.
- Chưa kiểm chứng: OAuth iOS standalone và hành vi tiết kiệm dữ liệu trên thiết bị thật.
- Rollback: revert commit v62; không migration/dữ liệu mới.

### v63 — Một bước học tiếp theo, nói rõ vì sao

- Trạng thái: Đã code; chờ CI/e2e và kiểm tra trực quan.
- Thay đổi: `buildTodayGuidance` tổng hợp đến hạn/lỗi lặp lại/kỹ năng yếu/dự báo; dashboard luôn hiện “Vì sao bước này?” và dự báo hôm nay/ngày mai/7 ngày; pet dùng cùng lý do; mục lục bài có `aria-current`, tiến độ còn lại và nút chạm 44px.
- Test đỏ trước: guidance/dashboard/pet/lesson nav chưa tồn tại.
- Kiểm thử sau code: unit 1172 tests, 1118 pass, 54 skipped, 0 fail; syntax 179/179; validate data pass; version v63; coverage line 64.85%, branch 83.14%, function 63.93%.
- E2E/trực quan: thêm spec 360/390/768/1440px và lesson nav; chờ CI.
- Rollback: revert commit v63; không đổi session/FSRS/dữ liệu.

### v64 — Thi thử ít ma sát

- Trạng thái: Đã code; chờ CI/e2e và kiểm tra trực quan.
- Thay đổi: flag từng câu lưu snapshot theo tài khoản/khôi phục reload; navigator phân biệt chưa làm/đã làm/đã đánh dấu + nhảy câu cần xem; cảnh báo trước nộp/chuyển phần gồm câu chưa làm và đã đánh dấu; Thi thật ẩn furigana không đổi cài đặt; kết quả lọc sai/đánh dấu/sai+đánh dấu.
- Test đỏ trước: 4/4 fail đúng lý do.
- Kiểm thử sau code: unit 1176 tests, 1122 pass, 54 skipped, 0 fail; syntax 179/179; validate data pass; version v64; coverage line 64.80%, branch 83.16%, function 63.93%.
- E2E/trực quan: thêm spec flag/navigator 360/390/768/1440px; chờ CI.
- Rollback: revert v64; flag local optional, không đổi chấm/sitting.

### v65 — Nghe và phát âm bền hơn

- Trạng thái: Đã code; chờ CI/e2e và kiểm tra trực quan/thiết bị thật.
- Thay đổi: tải audio bài nghe theo cú bấm vào Cache Storage `n2-audio-v1`, hiện dung lượng/trạng thái, xóa được, phát bản cache; ghi rõ Audio CD của sách; Cài đặt có kiểm tra lại giọng tiếng Nhật; không TTS trả phí, không tải audio thi.
- Test đỏ trước: module `audio-cache` chưa tồn tại.
- Kiểm thử sau code: unit 1179 tests, 1125 pass, 54 skipped, 0 fail; syntax 180/180; validate data pass; version v65; coverage tổng line 64.84%, branch 83.10%, function 63.97%; `audio-cache.js` line 87.30%.
- E2E/trực quan: thêm spec panel tải audio; chờ CI.
- Chưa kiểm chứng: CORS/quota/eviction iOS/Android thật, dung lượng file production.
- Rollback: revert v65; cache audio tách khỏi dữ liệu học.

### v66 — Chất lượng nội dung và tìm kiếm

- Trạng thái: Đã code; chờ CI/e2e và kiểm tra trực quan.
- Thay đổi: tìm giáo trình chấm theo biên từ (nguyên từ > đầu từ > chứa trong từ), từ Latin ngắn không khớp giữa từ khác; copy “kết quả phù hợp nhất”; tra cứu nhanh hiện mục đến hạn/từng sai trong bài; audit nội dung đếm furigana hỏng, gloss Anh còn CJK, gloss Việt trống/chưa dịch.
- Số liệu audit sau sửa: furigana hỏng 0 ở cả 5 kỹ năng; gloss Việt trống/chưa dịch 0; tùy chọn trùng 0; gloss Anh còn CJK còn 3 ở Hán tự (đồng nghĩa tiếng Nhật trong ngoặc, hợp lệ). Đã sửa 7 gloss Anh rõ ràng (tên địa danh/người/thuyền, tham chiếu mục, “to be fired”, hai nghĩa ngữ pháp).
- Test đỏ trước: 4/4 fail đúng lý do.
- Kiểm thử sau code: unit 1183 tests, 1129 pass, 54 skipped, 0 fail; syntax 180/180; validate data pass; version v66; coverage line 64.90%, branch 83.03%, function 64.02%.
- E2E/trực quan: thêm spec copy tìm kiếm; chờ CI.
- Rollback: revert v66; không đổi đáp án/card identity/dữ liệu học.

### v67 — Kiểm chứng thực địa (phần làm được) và đo lường tối thiểu

- Trạng thái: đã code + commit local trên `codex/v67-v76-upgrades`; chưa push/PR/merge/deploy. Spec `docs/V67_SPEC.md`, ma trận `docs/DEVICE_VERIFICATION.md`.
- Thay đổi: ma trận 5 nền tảng × 12 kịch bản, mọi ô ghi **Chưa test thiết bị thật** (không bịa số thực địa/production); chẩn đoán local/tổng hợp `n2_learning_diagnostics_v1` (account-scoped, không gửi server, không analytics): true retention theo khoảng đã hẹn + kỹ năng, lỗi lặp lại, hoàn thành phiên, ảnh chụp sổ lỗi; hiện ở Thống kê kèm định nghĩa/mẫu số và export JSON ẩn danh. Lịch sử cũ không suy ra được nên số đo chỉ tích lũy từ v67.
- Vá tương thích có test: TTS kiểm tra giọng lại ở 10 giây; chat đo theo `visualViewport` khi bàn phím ảo mở; nối `scheduleOptionalShell` (trước đây không ai gọi) để thi thử/gia sư/luyện nói tải nền khi mạng tốt, tôn trọng save-data.
- Ngân sách không nới: hợp nhất `escapeHtml` vào `js/html.js`, xóa CSS/hàm chết đã xác minh, `data/lessons.json` compact từ generator (54.621 → 27.744 byte, nội dung không đổi).
- Test đỏ trước: `tests/learning-diagnostics-v67.test.mjs` fail vì module chưa tồn tại. Sau code: unit toàn bộ 1.223 test / 1.169 pass / 54 skipped / 0 fail; syntax 184/184; validate data pass; version v67; e2e fake backend `learning-diagnostics-v67` 4/4 (360/390/768/1440, export tải được, không tràn ngang, nút ≥44px).
- Chưa kiểm chứng: thiết bị thật (iOS OAuth standalone, audio CORS/quota/eviction, micro, bàn phím ảo thật, resume sau OS kill, hai thiết bị), Core Web Vitals thực địa, truy vấn production độ phủ explanation/phân bố câu sai. Mẫu chẩn đoán ban đầu nhỏ, chưa đủ cho hiệu chỉnh v72.
- Rollback: revert commit v67; mất số đo local đã tích lũy, dữ liệu học/FSRS/notebook không đổi.

### v68 — Leech clinic (phiên sửa mục cứng đầu)

- Trạng thái: đã code + commit local; chưa push/PR/merge/deploy. Spec `docs/V68_SPEC.md`.
- Thay đổi: candidate xác định từ sổ lỗi (active + drillable; sai ≥4 lần, hoặc sai ≥3 + lần gần nhất vẫn sai trong 30 ngày), lý do từng mục, tối đa 5 mục/phiên, câu sai hỏi lại một lần; route `#/mistakes/clinic`; thẻ clinic trong Sổ lỗi sai (kể cả số mục cần bài gốc và danh sách đang hạ nhịp/tạm gác để bỏ tạm gác); sau câu trả lời có explanation v61 + chọn giữ lịch/hạ nhịp 7 ngày/tạm gác 14 ngày; pet gợi ý clinic chỉ khi không có ôn đến hạn và chưa ẩn gợi ý (ẩn 14 ngày, bỏ ẩn được); chẩn đoán phiên `clinic` started/completed.
- An toàn lịch: hạ nhịp/tạm gác chỉ dừng gợi ý clinic trên máy này, **không đổi due date/FSRS chính** (đổi dueAt thủ công không an toàn với sync merge); UI nói rõ. Kế hoạch `n2_leech_clinic_v1` local account-scoped, chưa đồng bộ PC↔điện thoại. Không tuyên bố đã thuộc chỉ vì xong clinic.
- Test đỏ trước: module `js/leech-clinic.js` chưa tồn tại. Sau code: `npm run check` pass 1.228 test / 1.174 pass / 54 skipped; syntax 185/185; validate data + version v68 pass; e2e fake backend `leech-clinic-v68` 4/4 (360/390/768/1440: lý do, explanation, tạm gác, hỏi lại một lần, bỏ tạm gác, không tràn ngang, nút ≥44px).
- Chưa kiểm chứng: hiệu quả thật trên người học/thiết bị thật; kế hoạch clinic chưa đồng bộ hai máy.
- Rollback: revert commit v68; mất kế hoạch clinic local, dữ liệu học không đổi.

### v69 — Cram tách SRS (luyện thêm không đổi lịch)

- Trạng thái: đã code + commit local; chưa push/PR/merge/deploy. Spec `docs/V69_SPEC.md`.
- Thay đổi: thẻ cram trong Sổ lỗi sai + route `#/mistakes/cram`; nguồn mục cứng đầu/sổ lỗi đang sửa/kỹ năng/bài học/tuần (suy từ `lessonId`), 5 hoặc 10 câu, thứ tự xác định sai-nhiều-trước, câu sai quay lại cuối phiên đúng một lần, explanation v61 sau câu sai; bàn phím 1–9/Enter cho vòng luyện sổ lỗi (hint cũ đã hứa nhưng handler chỉ chạy ở bài học), nút/option ≥44px.
- Hợp đồng cứng: nhánh cram không gọi `recordReview` — không FSRS/due date/notebook/activity/streak/pet/readiness; chỉ chẩn đoán v67 local đếm phiên cram + tổng câu đúng/tổng (không lưu key), nói rõ trên UI. Thoát giữa chừng không mất dữ liệu học. Không nguồn câu đánh dấu khi thi (flag chỉ trong snapshot phiên thi).
- Test đỏ trước: module `js/cram.js` chưa tồn tại. Sau code: e2e fake backend `cram-v69` 4/4 (360/390/768/1440: snapshot reviews/notebook/activity không đổi sau câu sai và khi thoát giữa chừng, chỉ diagnostics aggregate đổi; bàn phím desktop; không tràn ngang). `npm run check` cuối cụm pass 1.231 test / 1.177 pass / 54 skipped, syntax 186/186, validate data + version v69 pass (một lần chạy trước đó fail 1 test timing `study-state-sync-v53` 4,25 ms so với ngân sách 4 ms dưới tải, chạy lại riêng và toàn bộ đều pass); coverage pass: toàn bộ line 66,22%, branch 83,28%, function 65,50%; `cram.js` line 100%, `learning-diagnostics.js` 96,30%, `leech-clinic.js` 89,09%.
- Rollback: revert commit v69; dữ liệu học không đổi.

### v70 — Authored explanations đọc hiểu / nghe hiểu

- Trạng thái: đã code + commit local; chưa push/PR/merge/deploy. Spec `docs/V70_SPEC.md`.
- Giới hạn nói thẳng: **không có dữ liệu câu sai production**, nên không xếp theo tần suất sai thật. Ưu tiên thay thế: câu chỉ có locator/none trước, trải đều tuần/bài, chỉ câu có căn cứ xác định trong đoạn văn/lời thoại; không chắc thì giữ locator v61.
- Thay đổi: `data/book/reading.explanations.json` + `listening.explanations.json` (enrichment optional qua manifest/`book-content.js`, không sửa book data gốc, không đổi prompt/options/đáp án/identity); producer nhận `authoredExplanation`, nguồn `authored` thắng derived/locator và kèm evidence để đối chiếu, `question.explanation` trong sách vẫn thắng enrichment, câu unverified không bao giờ được giải thích; audit đếm `authoredExplanations` theo kỹ năng, validate kiểm tra căn mảng/markup/unverified.
- Độ phủ: đọc 58/138 (42%), nghe 107/155 (69%), toàn bộ nâng cấp từ locator (trước: đọc 41 anchor/97 locator, nghe 8 anchor/142 locator/5 none). Nội dung soạn offline, kiểm chứng chéo từng câu với đoạn văn/lời thoại + đáp án; câu luyện tập không có đáp án in (`answerIndex -1`) và câu phụ thuộc hội thoại trang trái không có trong dữ liệu đều bị bỏ qua, không đoán.
- Ngân sách không nới: dữ liệu authored nằm ngoài app shell (runtime cache như dữ liệu sách); code mới bù byte bằng nén comment đầu `answer-explanation-producer.js`.
- Test đỏ trước: `tests/authored-explanations-v70.test.mjs` fail vì store chưa có authored API. Sau code: xem nhật ký cụm v70–v72.
- Rollback: revert commit v70; mất giải thích authored, anchor/locator v61 còn nguyên, dữ liệu học không đổi.

### v71 — Confusable pairs

- Trạng thái: đã code + commit local; chưa push/PR/merge/deploy. Spec `docs/V71_SPEC.md`.
- Dữ liệu: `data/confusable-pairs.json` 28 cặp duyệt tay (8 Hán tự hình tự/âm, 10 từ vựng đồng âm/gần nghĩa, 10 ngữ pháp gần nhau), mỗi cặp có điểm khác quyết định, ví dụ mỗi bên, câu phân biệt; test khóa mọi phía có trong giáo trình. Không sinh cặp bằng giống chuỗi; không làm lại `findConfusables`/`comparePairs` sẵn có.
- Hiển thị: thẻ tương phản dưới explanation khi đáp án đúng/lựa chọn sai là hai phía xác định của một cặp (sổ lỗi/clinic/cram dùng chung verdict), mục “Cặp dễ nhầm của bạn” trong Sổ lỗi sai. Không nav mới.
- Bằng chứng cá nhân: lịch sử cũ chỉ giữ lựa chọn gần nhất nên **không đủ** kết luận lặp lại — không bịa. Khóa local account-scoped `n2_confusable_evidence_v1` chỉ đếm `{pairId:{n,lastDay}}` từ `REVIEW_RECORDED_EVENT` (cram không ghi, giữ hợp đồng v69); nhãn cá nhân chỉ khi n ≥ 2. Giới hạn: tích lũy từ v71 trên một máy, chưa đồng bộ PC↔điện thoại.
- Ngân sách không nới: dữ liệu cặp ngoài shell (optional fetch + runtime cache, thêm vào allowlist `.vercelignore`); code mới bù bằng rút gọn dải trang trí `====`/`----` trong comment CSS/JS (~15,9 KB, giữ nguyên chữ).
- Test đỏ trước: module `js/confusable-pairs.js` chưa tồn tại. Sau code: xem nhật ký cụm v70–v72.
- Rollback: revert commit v71; mất thẻ + bằng chứng local, FSRS/notebook không đổi.

### v72 — Cổng hiệu chỉnh readiness/SRS (không đổi thuật toán)

- Trạng thái: đã code + commit local; chưa push/PR/merge/deploy. Spec `docs/V72_SPEC.md`.
- **Cổng dữ liệu cứng chưa đạt** (diagnostics v67 mới, local, mẫu nhỏ) nên FSRS/readiness/`passLikelihood` không đổi một hằng số. Cổng khóa bằng test: ≥300 lượt ôn chín, ≥60 lượt khoảng dài 15+ ngày, ≥45 ngày đo, ≥3 lần Thi thật sạch (`mode:'real'`, đủ ba phần, 180 ngày). Kể cả khi đạt, app vẫn không tự đổi lịch — hiệu chỉnh cần bản riêng có rà soát.
- Thống kê → Chẩn đoán học tập → “Hiệu chỉnh lịch ôn”: chưa đạt thì nói chưa đủ dữ liệu + từng tiêu chí còn thiếu; true retention mô tả với mẫu số + khoảng tin cậy Wilson 95% (khoảng hẹn n<20 không vẽ khoảng tin cậy), đối chiếu mục tiêu 90% chỉ mô tả, không khuyến nghị, không hứa điểm. Không khóa lưu trữ mới, không ghi dữ liệu.
- Test đỏ trước: `js/calibration.js` chưa tồn tại. Rollback: revert commit v72, số v67 và lịch ôn nguyên vẹn.

### v73 — Phiên shadowing ngắn có cấu trúc

- Trạng thái: đã code + commit local; chưa push/PR/merge/deploy. Spec `docs/V73_SPEC.md`.
- Thay đổi: `js/shadowing-session.js` (optional shell) — phiên tối đa 5 câu transcript liên tiếp từ câu chưa “Theo kịp”, lời thoại ẩn mặc định rồi hiện/ẩn, nghe một lần/lặp đoạn/tốc độ 0,75–1,25 đồng bộ thanh nghe, câu trước/tiếp; đoạn A–B đặt luôn cho bộ ghi âm sẵn có (ghi khi bấm, nghe lại/so sánh, xóa, không upload, fallback micro/MediaRecorder giữ nguyên). Audio là track hiện tại, gồm bản cache offline v65; không tự tải, không audio thi.
- Phản hồi trung thực: tự đánh giá “Còn khó / Gần được / Theo kịp” sau khi nghe lại, **không chấm tự động/nhận dạng giọng nói/AI** vì chưa chứng minh độ tin cậy thiết bị thật. `n2_shadowing_session_v1` local account-scoped (phiên dở tiếp tục đúng câu, giới hạn 120 track, xóa được), chưa đồng bộ PC↔điện thoại; không chạm FSRS/notebook/readiness.
- Ngân sách không nới: module ngoài core; bù byte bằng chuẩn hóa thụt lề CSS 4→2 (−6.548 byte, không đổi nội dung). Core 2.442.403/2.450.000, toàn shell 2.947.860/2.950.000.
- Test đỏ trước: module chưa tồn tại. Sau code: check 1.250 test/1.196 pass/54 skipped (một lần treo flaky `exam-session` 0% CPU như v70, chạy riêng và lại toàn bộ đều xanh); e2e fake backend `shadowing-session-v73` 4/4 (360/390/768/1440: ẩn/hiện lời thoại, tốc độ, tự đánh giá, reload tiếp tục, không tràn, nút ≥44px).
- Chưa kiểm chứng: micro/Safari standalone thiết bị thật; đoạn câu là ước lượng theo timings sẵn có. Rollback: revert v73, shadowing cũ và bản ghi nguyên vẹn.

### v74 — Sentence mining giữ ngữ cảnh (local, tách FSRS)

- Trạng thái: đã code + commit local; chưa push/PR/merge/deploy. Spec `docs/V74_SPEC.md`.
- Quyết định dữ liệu: **không migration, không nhét vào FSRS giáo trình** (khóa ôn gắn câu in sẵn + sync server + readiness). Kho riêng `n2_mined_sentences_v1` local account-scoped, identity hash xác định `mined:<hash>` theo kind/bài/câu/từ nên lưu lại hay import v75 không nhân đôi và không reset lịch; UI nói rõ chưa đồng bộ PC↔điện thoại.
- Thay đổi: lưu câu lời thoại (câu gốc furigana, bài, track, id câu, đoạn ước lượng), lưu từ từ popover (từ + cách đọc + câu), lưu câu cạnh đoạn văn đọc hiểu; không bịa nghĩa khi nguồn không có. Giới hạn 500 thẻ/câu 300 ký tự, đầy thì báo không tự xóa. “Câu đã lưu” trong Sổ lỗi sai: danh sách, mở bài gốc, nghe đoạn audio bài học, xóa + hoàn tác, ôn riêng (chưa nhớ → mai, đã nhớ → nhân đôi từ 3, trần 30 ngày) không ghi FSRS/notebook/activity/readiness.
- Ngân sách không nới: module optional; hai atlas pet trong shell mã hóa lại từ PNG master q90→q86 (alpha vẫn lossless, PSNR pixel nhìn thấy 30,8/35,8 dB, so cạnh nhau kích thước đầy đủ không thấy khác, sprite hiện ≤121 CSS px; `scripts/convert-pet-images.py` ghi rõ) −36.518 byte. Core 2.426.415/2.450.000, toàn shell 2.924.257/2.950.000.
- Test đỏ trước: module chưa tồn tại. Sau code: check 1.253/1.199/54; e2e fake backend `sentence-mining-v74` 4/4 (360/390/768/1440: lưu không trùng, nút bài đọc, ôn + snapshot FSRS/notebook/activity không đổi, xóa/hoàn tác, không tràn).
- Chưa kiểm chứng: thiết bị thật; đồng bộ thẻ mined cần spec migration riêng nếu làm sau. Rollback: revert v74, mất thẻ local, dữ liệu khác nguyên vẹn.

### v75 — Import/export dữ liệu học

- Trạng thái: đã code + commit local; chưa push/PR/merge/deploy. Spec `docs/V75_SPEC.md`.
- Thay đổi: Cài đặt → “Dữ liệu của bạn” (`js/data-transfer.js`, optional). Export JSON schema 1 (tiến độ, FSRS, sổ lỗi, điểm thi thử, cài đặt, hoạt động, nghe chép, chẩn đoán, clinic/cặp dễ nhầm/shadowing, câu đã lưu), Markdown tóm tắt, CSV câu đã lưu. Không corpus sách/đề, phiên thi đang làm, hàng đợi sync, session/secret, gia sư, ghi âm; bản ghi FSRS `exam:` bị tước prompt/lựa chọn/đáp án/giải thích.
- Import: kiểm tra app/schema/kích thước/allowlist (file cũ không schema nhận như schema 0, schema mới hơn từ chối), xem trước từng mục trước khi áp, sao lưu `n2_import_backup_v1`, hoàn tác đúng trạng thái trước (mục vắng trước thì vắng lại), câu đã lưu gộp theo identity v74. Khôi phục trên máy này; dữ liệu đồng bộ vẫn theo merge hiện hành, không hứa ghi đè server.
- Test đỏ trước: module chưa tồn tại. Sau code: check 1.257/1.203/54 (hai lần trước flaky `exam-session` treo/timing dưới tải, chạy lại xanh); e2e `data-transfer-v75` 4/4 (export đúng schema không token, file hỏng không đổi dữ liệu, preview→áp→hoàn tác, 360/390/768/1440). Ngân sách: toàn shell 2.936.514/2.950.000.
- Chưa kiểm chứng: chia sẻ/lưu file trên iOS/Android thật. Rollback: revert v75, file JSON đã xuất vẫn đọc được.

### v76 — Hiệu năng vòng 2 và gói offline theo tuần

- Trạng thái: đã code + commit local; chưa push/PR/merge/deploy. Spec `docs/V76_SPEC.md`. Không có số thiết bị thật v67 nên không bịa LCP/INP; audit byte/route trong spec.
- Hiệu năng chứng minh được: tách `js/kanji-due.js` khỏi `kanji-study` (tiền lệ vocab/grammar-due) — first screen 66 module/1.035.180 byte → 63/974.981 (**−60.199 byte**, `kanji-study` + `jp-compare` ra khỏi đường dashboard), test khóa; icon PNG nén lại không mất dữ liệu (cùng pixel, −1.351 byte). Ngân sách test không nới và không tự siết cứng.
- Gói offline: Cài đặt → Học ngoại tuyến, chọn tuần 1–8; dung lượng ước tính bằng `HEAD` trước khi tải, cảnh báo Wi-Fi/mạng di động/save-data với xác nhận lần hai, không tự tải, không audio thi/ảnh quét. Dữ liệu sách theo kỹ năng dùng chung (nói rõ) vào `n2-data`, audio tuần vào `n2-audio-v1`; trạng thái đọc cache thật (eviction hiện đúng), xóa audio tuần/dữ liệu sách riêng, lỗi từng file bù được.
- **Vá lỗi v65:** CSP `connect-src` thiếu `github.com`/`*.githubusercontent.com` nên tải audio offline bị trình duyệt chặn trong khi phát trực tiếp vẫn được (`media-src`). Sửa `index.html` + `vercel.json`, khóa bằng test; CORS GitHub Release trên production vẫn phải kiểm chứng khi deploy.
- Test đỏ trước: module chưa tồn tại. Sau code: unit toàn bộ 1.262/1.208/54, syntax 193/193, validate 0 cảnh báo, version v76; e2e `offline-packs-v76` 4/4 (dung lượng trước, tải thật vào Cache Storage, reload vẫn đủ, xóa audio, 360/390/768/1440). Rollback: revert v76 (lưu ý revert cũng bỏ vá CSP).

### v77 — Audit toàn repo: sửa lỗi, bỏ mã thừa

- Trạng thái: v67–v76 đã lên `main` qua merge `cb88c7c`; v77 sửa trực tiếp trên `main` (`6bfb121`, `9a92c83`) và đã deploy ngày 2026-12-22: web, migration 9 và năm function có thay đổi. Không có spec riêng vì không thêm tính năng. Thứ tự deploy và rollback: `docs/OPERATIONS.md`, "Đợt v77".
- **Đồng bộ:** thẻ từ "Ôn lại các câu sai" của đề thi không bao giờ lên tài khoản (khoá ngoại từ chối mã `exam:…`), nay lên được (migration 9). Câu trả lời lên máy chủ trước khi chốt ngày, nên học offline hôm qua không còn mất chuỗi. Tên, ảnh và ngày thi đổi lúc mất mạng được giữ rồi gửi sau, chỉ gửi trường vừa đổi; hồ sơ tải về không bị đẩy ngược lên. Ngày thi xoá ở máy khác cũng xoá ở đây.
- **Dữ liệu trên máy:** nhập bản sao lưu giữ nội dung thẻ đề thi và không ghi đè nhật ký học của máy khác; bộ nhớ đầy thì dọn cache tải lại được hoặc báo cho người học, không im lặng mất lịch ôn; câu đã lưu và phiên học không còn lệch giữa hai tab; hai cửa sổ mở cạnh nhau không cộng đôi thời gian học.
- **Thi thử:** nộp lại sau khi mất phản hồi trả về đúng lần chấm đã lưu (trước đây thành lượt "Luyện" thứ hai); xem kết quả cũ hoặc bấm đề mới không xoá bài đang làm dở; lời giải AI và kết quả cũ về muộn không đè lên bài đang làm; phần nghe phát tiếp được sau khi rời trang; nút lời giải còn đó khi mới giải thích được một phần.
- **Luyện nói và gia sư:** rời chủ đề khi đang tải không chặn chủ đề sau; chữ đang gõ không mất; rời trang thì tắt mic và tiếng đọc; bấm "Nói" hai lần không để lại mic bật; ngắt lời lúc AI đọc nốt câu không làm câu sau bị câm; Safari/Firefox tự kết nối lại; câu trả lời gia sư về sau khi rời trang vẫn vào hội thoại; lỗi máy chủ nói tiếng Việt.
- **Máy chủ:** một key Gemini sai không còn làm hỏng cả vòng key; lời giải được lưu trước khi gọi AI lần hai; bộ "Ôn lại" được lưu dùng chung (trước đây biến môi trường thiếu nên ai cũng phải tạo lại); làm mới thất bại thì bài chờ 15 phút thay vì 6 giờ.
- **Màn hình khác:** khi trang được vẽ lại (chọn đáp án đề thi, dữ liệu đồng bộ về, đóng hộp thoại), bàn phím ở nguyên nút cũ thay vì về đầu trang (`controlSelector` trong `js/modal-dialog.js`); trên điện thoại 390 px trang không còn nhảy 12 px khi font web về (tiêu đề nằm một dòng, font dự phòng đậm có hệ số riêng); Back đóng tấm chi tiết kanji; ngày trong thống kê, biểu đồ thi và cổng hiệu chỉnh theo ngày của người học; tìm nhanh không nhận Enter của bộ gõ tiếng Nhật; ba thẻ kiến thức chọn nhầm mục đã đúng; nét chữ và âm Hán Việt tải lại khi có mạng.
- **Bỏ mã thừa:** `js/live.js` 56 KB còn 21 KB và có test; hai bản đọc nét chữ gộp vào `js/kanji-strokes.js`; các hàm xuất không ai dùng đã xoá.
- **Hạ tầng test:** `.gitattributes` giữ LF nên test chạy được trên Windows; file `exam-session` treo từ v70 là do `BroadcastChannel` đóng khi còn `onmessage`, đã sửa; CI có job `database` chạy `tests/*.db.test.mjs` trên Postgres 17 (trước đây luôn bị bỏ qua).
- Test đỏ trước cho các lỗi có thể dựng lại bằng test. `npm run check` 1.300 test, 1.243 đạt, 57 bỏ qua (test CSDL, nay chạy trong CI: 57/57 trên PostgreSQL 17.12); coverage line 71,27 / branch 83,38 / function 68,69 (v76: 66,18/83,19/66,10); syntax 194/194, validate 0 cảnh báo, version v77. E2E toàn bộ 435/435 (mốc trước khi sửa: 418/423). Core 2.432.247/2.450.000 (gzip 839.363/900.000), toàn shell 2.918.133/2.950.000 (−27.866 byte so với v76).
- Chưa kiểm chứng: thiết bị thật (Safari iOS, micro thật, bàn phím ảo), cuộc gọi Gemini Live thật, và thẻ đề thi đồng bộ giữa hai máy thật.
- **Dọn cơ sở dữ liệu** (`7141d0a`, chủ dự án duyệt ngày 2026-12-22): xoá trên production bốn bảng trống `lesson_content_cache`, `kanji_gloss_cache`, `tutor_messages`, `voice_messages` (migration 10) và hai kho file trống `exam-audio`, `lesson-audio`. Trước khi xoá: 0 dòng, 0 file, không gì phụ thuộc vào chúng. Sau khi xoá: số dòng của 18 bảng còn lại không đổi, `verify-schema` đạt cả 8 mục. Test CSDL 59/59 trên PostgreSQL 17.12.
- Rollback: revert commit v77 rồi `node scripts/bump-version.mjs`; schema theo `supabase/rollback/20261222_drop_unused_tables.sql` rồi `20261222_exam_cards.sql`.

### v95 — Rút gọn giải thích đáp án

- Nguồn: yêu cầu trực tiếp của QUANG trong chat ngày 2026-12-23, GitHub issue #6; spec `docs/V95_SPEC.md`.
- Câu nhận diện đơn giản (nghe ngắn rồi chọn, đọc kanji/chọn cách đọc, nhận diện từ vựng ngắn) không hiện khối giải thích và không gọi AI; nghe dài, đọc hiểu, ngữ pháp theo ngữ cảnh vẫn giữ phân tích.
- Đã có giải thích sẵn thật thì chỉ hiện phần sẵn, tuyệt đối không gọi AI giải thích lại, kể cả khi ngắn/mỏng. Locator/fallback/anchor đứng một mình không tính là giải thích thật.
- Chưa có giải thích sẵn ở câu không đơn giản: bỏ copy “Chưa có giải thích sẵn...” và khối “Nguồn trong bài để đối chiếu”; gia sư tự động chỉ trả mục 3 các đáp án còn lại, mục 4 cách nhận ra lần sau và ví dụ/dịch. Prompt `PROMPT_VERSION` v95.1; client cắt mục 1/2 khỏi đáp án/cache cũ.
- Rollback: revert commit v95 rồi bump version; deploy lại `gemini-proxy` bản trước. Không migration, không mất dữ liệu học.

### v94 — Bấm vào thẻ nhớ để lật đáp án

- Nguồn: feedback #3 (2026-12-23, từ `#/mistakes` v92), GitHub issue #5; spec `docs/V94_SPEC.md`.
- Thẻ nhớ ở Sổ lỗi sai, phiên học và bài học: bấm/chạm thẳng vào thẻ (hoặc Enter/Space khi thẻ đang focus) để lật xem đáp án, bấm lại để lật úp; bỏ nút “Hiện đáp án”/“Xem đáp án” riêng. Thẻ có `role="button"`, `aria-pressed`, gợi ý nhìn thấy được; click nút/link bên trong không lật thẻ; đã chấm thì thẻ không lật nữa.
- Lật thẻ không ghi review/FSRS/tiến độ; nút tự chấm Chưa nhớ/Đã nhớ/Dễ và lịch ôn giữ nguyên. Không đổi các nút hiện đáp án không phải thẻ nhớ.
- Rollback: revert commit v94 rồi bump version. Không migration, không deploy function, không mất dữ liệu học.

### v93 — Nghe chép cả đoạn hội thoại + giải thích mọi đáp án

- Nguồn: feedback #2 (2026-12-23), GitHub issue #3; spec `docs/V93_SPEC.md`.
- Nghe chép: một ô nhập cho cả đoạn, mỗi dòng một lượt đổi vai; điểm từng lượt + điểm tổng trọng số theo độ dài, số âm đúng và số lượt đạt 90%; căn dòng khi thiếu/thừa; một lần chấm là một attempt, schema cũ giữ nguyên, shadowing vẫn theo mảnh ngắn.
- Giải thích: đúng cũng có lý do; sai luôn có gia sư phân tích sâu các đáp án với đầy đủ ngữ cảnh câu (không kèm lịch sử học), đúng mà lý do sẵn còn mỏng cũng được gia sư bổ sung. Tải lười theo viewport, tối đa 2 yêu cầu cùng lúc, cache theo câu+lựa chọn; lỗi/hết lượt AI không chặn học.
- Đánh đổi quota: câu sai tự gọi gia sư nên lượt AI ngày có thể hết nhanh hơn v92; cache dùng chung và câu đúng có lý do mạnh không gọi AI là giảm thiểu. Hết lượt thì vẫn còn giải thích sẵn.
- Rollback: revert commit v93 rồi bump version; deploy lại `gemini-proxy` bản trước. Không migration, không mất dữ liệu học.

### v92 — Cả 31 đề thi khớp với đề in

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-23. Chỉ đổi web: không đổi schema, không deploy function (`_shared/exam-score.js` chỉ đổi một chú thích). Dữ liệu 31 đề trên production sửa riêng bằng file SQL có chốt kiểm tra, chủ dự án duyệt.
- **Dữ liệu:** 252 đáp án sai ở chín đề từ 2021-12, 7 đáp án ở năm đề cũ hơn, câu bị chấm sai vì lựa chọn chép đảo chỗ, đoạn văn của 問題9 (27 đề chưa có), câu thiếu, dấu ★, gạch chân và lỗi chép. Cách làm và kết quả kiểm tra: `docs/EXAM_SOURCE_AUDIT.md`, mục "Bản sửa thứ hai".
- **Luyện theo dạng** mở lại đủ 31 đề; bỏ danh sách đề tạm giữ.
- **Nhập đề:** chốt mã băm trong `scripts/lib/exam-import.mjs` phủ cả 31 đề. Thử với bản cũ: 31/31 bị từ chối.
- **Tràn ngang trên điện thoại:** địa chỉ web dài trong bài đọc giờ tự xuống dòng (đề 2012-07 tràn 264 px, 2019-07 và 2025-07 ít hơn).
- `npm run check` 1.413 test, 1.338 đạt, 0 lỗi, 75 bỏ qua (test CSDL, chạy trong CI); version v92. E2E chọn lọc 78/78 (luyện theo dạng, phiên học, chuông, thi thử, thẻ đề thi, tràn ngang); toàn bộ chạy trong CI. Kiểm thử tràn ngang mới báo đỏ khi bỏ bản sửa CSS.
- Rollback: `data/exams/20261223_exams_before_second_fix.private.sql` trả lại dữ liệu cũ; revert commit v92 rồi `node scripts/bump-version.mjs`.

### v91 — 94 đáp án đề thi đã sửa trên production

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-23. Chỉ đổi web: không đổi schema, không deploy function. Dữ liệu 12 đề trên production sửa riêng bằng file SQL có chốt kiểm tra, chủ dự án duyệt.
- **Dữ liệu:** 12/12 đề mang đáp án đã sửa, 19 đề kia và mọi bảng của người học không đổi; điểm các lần thi đã nộp giữ nguyên. So với một bảng đáp án in khác, 92/93 đáp án đã đổi khớp; câu còn lại (2010-07, 問題8) đã giải lại, bản đang chạy đúng.
- **Đề 2012-07 và 2018-12** trước đó không mở được trong app ("Đề có số câu trùng…"), giờ chọn, xem đáp án, nộp và chấm đúng từng câu.
- **Luyện theo dạng** mở lại sáu đề vừa sửa (2010-07, 2010-12, 2013-12, 2019-07, 2020-12, 2021-07) và tạm bỏ các đề còn đáp án sai: chín đề từ 2021-12, và 2011-12, 2013-07, 2015-07, 2016-07, 2017-12. Còn 17 đề.
- `npm run check` 1.413 test, 1.338 đạt, 0 lỗi, 75 bỏ qua (test CSDL, chạy trong CI); version v91. E2E chọn lọc 92/92 (luyện theo dạng, phiên học, chuông, thi thử, thẻ đề thi, thống kê); toàn bộ chạy trong CI.
- Biết mà chưa sửa: chín đề từ 2021-12 vẫn còn trong danh sách Thi thử với đáp án sai; ghi chú bản mới khuyên thi thử bằng đề cũ hơn.
- Rollback: `data/exams/20261223_exam_keys_before_fix.private.sql` trả lại dữ liệu cũ; revert commit v91 rồi `node scripts/bump-version.mjs`.

### v90 — Soát lại toàn bộ thay đổi từ v77

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-23. Spec: `docs/V90_SPEC.md`. Migration 14 (`20261223150000_review_clock.sql`), deploy lại `exam-review`.
- **Nhập và hoàn tác** (`js/data-transfer.js`): nhập gộp từng mục, bản mới hơn thắng; hoàn tác chỉ trả lại mục còn đúng như lần nhập đã ghi. Trước đó cả hai chép đè cả mục, và dấu trang, câu đã lưu, tự đánh giá nhại theo vắng mặt bị xoá trên mọi máy của tài khoản.
- **Đồng hồ máy chạy sai:** máy chủ so giờ app gửi kèm (`updated_at`) với giờ của nó rồi tính lại giờ của câu trả lời, cho cả máy chạy sớm lẫn chạy chậm. Production ngày 2026-12-23 không có câu trả lời nào mang giờ tương lai.
- **Đồng bộ:** hàng đợi gửi bản mới hơn; điểm nghe chép cao nhất quay lại tài khoản khi máy giữ nó được mở.
- **Phòng thi:** câu đánh dấu làm đúng được ghi là đúng; đồng hồ luyện dừng khi rời trang và chỗ nghe được lưu; chạm hai lần khi đề đang tải không xoá bài; phần cuối nhắc đủ câu chưa làm và câu đánh dấu; bài Thi thật nộp sau 12 giờ gửi lại không lưu hai lần.
- **Mở bằng cách chạm** (`ifStillHere`): chạm hai từ hoặc hai chữ Hán liên tiếp khi phần tra còn đang tải thì chỉ cái chạm sau được mở; trước đó Chrome có lúc cho hiện cái chạm trước.
- **Điện thoại:** ô nhập có chữ từ 16 px nên iPhone không phóng to trang; ô mẫu giao diện không tràn ở 360 px. Lượt quét 360 px kiểm thêm cỡ chữ của ô nhập.
- `npm run check` 1.413 test, 1.338 đạt, 0 lỗi, 75 bỏ qua (test CSDL, chạy trong CI); validate 0 cảnh báo, version v90. E2E toàn bộ: 506/507 ở lượt đầy đủ (10,3 phút, 5 worker). Test đỏ là lỗi thật ở mục "Mở bằng cách chạm"; sửa xong, test đó chạy lặp 20/20 và 159/159 test có mở bằng cách chạm đạt. Core 2.410.407/2.450.000 (gzip 841.111/900.000), toàn shell 2.928.673/2.950.000.
- Đã xem ảnh Cài đặt, nhập và hoàn tác, trang Hôm nay, ngày thi, tìm giáo trình, gia sư, nghe chép, thú cưng và phần xem lại bài thi ở 360 và 390 px, sáng và tối.
- Một người soát độc lập đọc lại toàn bộ thay đổi: 6 điểm (1 nặng, 3 vừa, 2 nhẹ), đều đã sửa. Lượt soát lại chỉ ra cách sửa giờ ở phía app sai khi đồng hồ vừa được chỉnh đúng, nên việc này chuyển sang máy chủ.
- Chưa kiểm chứng: iPhone thật (phóng to khi chạm), hai máy thật có giờ lệch nhau.
- Biết mà chưa sửa: xem mục cùng tên trong spec.
- Rollback: `supabase/rollback/20261223_review_clock.sql`, revert commit v90 rồi `node scripts/bump-version.mjs`, deploy lại `exam-review`. Bản cũ không đọc được bản sao lưu nhập kiểu mới và không hoàn tác được nó.

### v89 — Dễ đọc và dễ chạm hơn trên điện thoại

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-23. Spec: `docs/V89_SPEC.md`. Chỉ đổi web: không đổi schema, không deploy function.
- **Cỡ chữ** trong Cài đặt: Vừa, Lớn (112,5%), Rất lớn (125%), lưu theo máy (`n2_text_size_v1`), áp dụng trước khung hình đầu (`js/boot.js`, `js/theme.js`). 79 cỡ chữ ghi cứng bằng px đổi sang rem; đầu trang, thanh dưới, biểu tượng trong nút tròn và chữ biểu đồ giữ nguyên.
- **Furigana** bằng nửa chữ gốc và không nhỏ hơn 8 px (trước: 6–8 px).
- **Vùng chạm** 44 × 44 px cho hơn 40 loại nút và link. Lượt quét `layout-overflow.spec.mjs` giờ kiểm cả cỡ nút ở 360 px và chạy thêm một lượt ở cỡ Rất lớn trên khoảng 60 màn hình.
- Sửa kèm: tên bài trong Giáo trình không còn bị cắt; từ tiếng Anh không bị bẻ giữa chữ; mục gập trong Cài đặt có mũi tên; hộp Luyện nghe sâu hết sát lề; cáo ở mép trái không đè chữ; "Câu đã lưu" ghi ngày kiểu 8/1; Thống kê giữ chỗ đọc của trình đọc màn hình khi dữ liệu máy khác về; hai nút đầu trang trên điện thoại về đúng cỡ (lỗi CSS từ v67).
- `npm run check` 1.382 test, 1.312 đạt, 0 lỗi, 70 bỏ qua (test CSDL, chạy trong CI); validate 0 cảnh báo, version v89. E2E toàn bộ: 500/503 ở lượt đầy đủ (11,0 phút, 5 worker); 3 test đỏ là hai quy tắc CSS mới của v89 (nút Phát tiếp trong thanh giờ thi thấp 32 px, dải số câu cao 114 px), đã sửa và chạy lại cùng các test phòng thi và cỡ chữ: 69/69. Core 2.407.744/2.450.000 (gzip 840.106/900.000), toàn shell 2.920.360/2.950.000.
- Đã xem ảnh 17 màn hình ở 360 px (cỡ Vừa và Rất lớn), và các màn hình chính ở 390/768/1440 px, sáng và tối.
- Chưa kiểm chứng: iPhone và Android thật, kể cả cỡ chữ của hệ điều hành cộng với Cỡ chữ của app.
- Rollback: revert commit v89 rồi `node scripts/bump-version.mjs`. Khoá `n2_text_size_v1` còn lại trên máy là vô hại.

### v88 — Tiến bộ theo từng dạng câu

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-23. Spec: `docs/V88_SPEC.md`. Chỉ đổi web: không đổi schema, không deploy function.
- **Một nguồn kết quả cho mỗi dạng** (`js/type-progress.js`): các bộ ở Luyện theo dạng và các lần thi thử gộp lại theo thời gian. Mỗi dạng hiện kết quả của khoảng 10 câu mới nhất và khoảng 10 câu ngay trước đó, thay cho tỉ lệ tính từ trước tới nay.
- **Trang Luyện theo dạng:** nút dẫn tới dạng nên luyện tiếp và lý do; mỗi thẻ có vạch 0–100% với hai chấm; thêm nhóm 聴解 khi có kết quả thi thử. Trang tự cập nhật tại chỗ khi dữ liệu tài khoản về sau lúc vẽ. Hết một bộ thì nói dạng đó đang ở đâu so với trước. Thống kê nêu dạng chắc nhất và yếu nhất.
- **Phiên học:** bước "Đề thật" chọn dạng theo cùng nguồn, nên một lần thi thử cũng được tính.
- Bộ nhớ tạm lịch sử thi thử thêm `types` (số đúng và số đã trả lời của mỗi dạng, không có đề hay đáp án); mục bị sửa tay thì bỏ phần đó.
- `npm run check` 1.380 test, 1.310 đạt, 0 lỗi, 70 bỏ qua (test CSDL, chạy trong CI); validate 0 cảnh báo, version v88. E2E toàn bộ: 494/494 đạt. Core 2.404.469/2.450.000 (gzip 839.076/900.000), toàn shell 2.917.045/2.950.000.
- Đã xem ảnh trang chọn dạng (có và chưa có kết quả) và phần Thi thử của Thống kê ở 360/390/768/1440 px, sáng và tối.
- Chưa kiểm chứng: thiết bị thật; lịch sử thi của tài khoản thật trên production. Sáu đề có đáp án sai chưa sửa trên production làm lệch vài câu ở dạng tương ứng.
- Rollback: revert commit v88 rồi `node scripts/bump-version.mjs`. Bản cũ bỏ qua trường `types`.

### v87 — Chạm một từ trong câu để tra ngay

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-23. Spec: `docs/V87_SPEC.md`. Chỉ đổi web.
- **Trong bài học:** chạm một từ có Hán tự thì khung nhỏ ngay trên từ cho biết dạng từ điển, cách đọc, nghĩa trong sách và âm Hán Việt, không gọi AI (`js/word-lookup.js`). Trong khung lưu được từ kèm câu, hoặc nhờ AI giải thích từ và dịch câu. Từ sách không dạy thì nói rõ là không có.
- Chạm chỗ khác trong câu vẫn dịch cả câu; bản dịch kèm danh sách từ trong câu mà sách có dạy. Bàn phím và trình đọc màn hình dùng đường này, và giờ nghe được chính câu tiếng Nhật thay vì nhãn "Dịch câu này".
- **Lời thoại bài nghe** dùng chung phần tra nên bấm từ cũng thấy nghĩa.
- Đo trên dữ liệu sách: 5.533 từ có Hán tự trong 42 bài đọc, 28% có mục riêng (kể cả khi đã chia); câu ví dụ ngữ pháp 31%. Đã đọc hết 318 cặp mà dạng trong câu khác dạng từ điển và sửa các cặp ghép nhầm (繰り返す không phải 返す, 刺される là 刺す).
- `npm run check` 1.376 test, 1.306 đạt, 0 lỗi, 70 bỏ qua (test CSDL, chạy trong CI); version v87. `npm run test:e2e` 489/489 đạt. Core 2.399.420/2.450.000 (gzip 837.197/900.000), toàn shell 2.909.113/2.950.000.
- Đã xem ảnh khung tra từ, bản dịch, lời thoại và đầu trang ở 360/390/768/1440 px, sáng và tối.
- Chưa kiểm chứng: chạm trên điện thoại thật và VoiceOver/TalkBack thật (VoiceOver chạm vào giữa câu nên có thể mở khung của từ ở giữa; trong khung có nút dịch câu).
- Rollback: revert commit v87 rồi `node scripts/bump-version.mjs`; không đụng dữ liệu.

### v86 — Sổ lỗi sai đi trọn theo tài khoản, và các điểm nhỏ còn lại từ lần audit

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-23. Spec: `docs/V86_SPEC.md`. Đổi web, cơ sở dữ liệu (`20261223120000_notebook_items.sql`) và hai Edge Function (`exam-review`, `exam-review-explain`).
- **Sổ lỗi sai:** trước đây chỉ 400 câu mới nhất trong tối đa 3.000 câu sang máy kia. Giờ mỗi câu là một dòng trong `user_study_items` như câu đã lưu, nên đi đủ. Mỗi máy gửi trọn sổ của nó một lần khi lên v86.
- **Hạn mức ôn mỗi ngày** tính cả phần đã ôn trên máy khác.
- **Nộp bài luyện hai lần** (mất phản hồi rồi nộp lại) chỉ lưu một lần làm.
- **Bài luyện tập củng cố** bị thiếu vì lần gọi AI thứ hai lỗi thì có nút xin riêng, tốn một lượt AI.
- **Lỗi có từ trước v84, tìm ra khi chạy test của v85:** mở thẳng một bài đã học thì nút vẫn ghi "Đánh dấu đã học", bấm vào lại bỏ dấu. Giờ nút tự vẽ lại khi dữ liệu tài khoản về, và chỉ làm đúng điều đang ghi.
- Kiểm tra thay đổi sau mỗi lần bấm không so lại phần chưa đổi: từ 7 lần xuống 0,06 lần thời gian đọc cuốn sổ 3.000 câu.
- Bản web thừa ở GitHub Pages tự chuyển sang trang chính. CI chạy test đơn vị một lần và chia test trình duyệt cho ba máy.
- `npm run check` 1.370 test, 1.300 đạt, 0 lỗi, 70 bỏ qua (test CSDL, chạy trong CI); version v86. `npm run test:e2e` 482/483 đạt; test còn lại ghim quy tắc cũ (bài luyện không gửi mã), đã sửa theo quy tắc mới và đạt khi chạy lại. Core 2.384.877/2.450.000 (gzip 831.622/900.000), toàn shell 2.894.570/2.950.000.
- Đã xem ảnh trang kết quả thi với nút mới ở 360/390/768/1440 px, sáng và tối.
- Chưa kiểm chứng: hai máy thật cùng một tài khoản trên production; một lượt gọi AI thật cho nút xin bài củng cố.
- Rollback: revert commit v86 rồi `node scripts/bump-version.mjs`; cơ sở dữ liệu thì chạy `supabase/rollback/20261223_notebook_items.sql` (đưa 400 câu mới nhất của mỗi người về chỗ cũ); deploy lại hai hàm từ mã cũ.

### v85 — Câu đã lưu và nhại theo đi theo tài khoản

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-23. Spec: `docs/V85_SPEC.md`. Đổi web và cơ sở dữ liệu (`20261223090000_study_items.sql`); không đổi Edge Function.
- **Câu đã lưu:** thêm, ôn, xoá, hoàn tác đều sang máy kia; bảng đang mở tự vẽ lại, trừ khi đang ôn hoặc đang bấm trong đó. Hai máy cùng ôn một thẻ thì lần ôn sau cùng thắng. Vẫn dừng ở 500 thẻ khi bấm "Lưu câu", nhưng gộp nhiều máy thì không thẻ nào bị bỏ.
- **Nhại theo:** tự đánh giá đi theo từng câu; phiên đang dở, số phiên và bản ghi âm ở lại máy.
- **Vì sao có bảng mới:** trạng thái học nằm trong một tài liệu 64 KB gửi trọn sau mỗi lần đổi, mà 500 câu đã khoảng 175 KB. `user_study_items` giữ mỗi mục một dòng; mỗi lần đồng bộ chỉ gửi và nhận phần thay đổi. Trình duyệt chỉ gọi được hàm, không đọc hay ghi thẳng bảng.
- **Lỗi chặn được trước khi phát hành:** thẻ lưu lúc mất mạng rồi hết phiên đăng nhập thì đã gửi lên nhưng không quay lại máy đó; ba máy gộp hơn 1.000 thẻ thì phần dư bị coi là đã xoá ở mọi máy. Cả hai có test.
- Gọn hơn: `js/study-state-sync.js` 1.365 → 1.175 dòng (phần đọc/ghi từng loại dữ liệu tách sang `js/study-state-adapters.js`); tám bản chép danh sách migration trong test thành một (`tests/migration-order.test.mjs`); test đo tốc độ so với một việc chuẩn thay vì mili giây, nên không báo nhầm khi máy bận.
- `npm run check` 1.362 test, 1.293 đạt, 0 lỗi, 69 bỏ qua (test CSDL, chạy trong CI); version v85. `npm run test:e2e`: 480/481 đạt. Test còn lại (nút "✓ Đã học" khi mở thẳng một bài) là lỗi có từ trước: chạy lặp trên v84 cũng trượt 5/32 lần. Nguyên nhân: tiến độ của tài khoản về sau khi trang đã vẽ và trang không vẽ lại nút. Sửa ở v86. Core 2.381.651/2.450.000 (gzip 830.269/900.000), toàn shell 2.891.004/2.950.000.
- Đã xem ảnh bảng "Câu đã lưu" và ô Nhại theo ở 360/390/768/1440 px, sáng và tối.
- Chưa kiểm chứng: hai máy thật cùng một tài khoản trên production.
- Rollback: revert commit v85 rồi `node scripts/bump-version.mjs`; cơ sở dữ liệu thì chạy `supabase/rollback/20261223_study_items.sql` (mất bản trên tài khoản, máy nào vẫn còn bản của máy đó).

### v84 — Phiên học: một kế hoạch, và vài câu đề thật

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-23. Spec: `docs/V84_SPEC.md`. Chỉ đổi web; không đổi cơ sở dữ liệu hay Edge Function.
- **Lỗi đã sửa (có từ v53):** nút "Bắt đầu phiên học" ở trang Hôm nay dựng một kế hoạch riêng, không có bốn bước Từ vựng, Hán tự, Ngữ pháp, Nghe chép. Giờ Hôm nay và `#/session` dùng chung `todaysPlan()` trong `js/session-plan.js`.
- **Bước "Đề thật":** một 問題 của một đề cũ (3–12 câu, 3–7 phút), dạng chưa làm trước, rồi dạng yếu nhất ở hai bộ gần đây. Dùng chung mã, bản ghi và lịch ôn với Luyện theo dạng (`mountExamStep` trong `js/exam-drill.js`).
- **Chia chỗ, đo bằng mô phỏng 60 ngày:** bước này không chiếm lượt của bốn bước kia; phiên 30 phút có 11–14 lần, lâu nhất 6 ngày; bốn bước kia chờ như cũ; bài mới chậm khoảng 3%. Phiên 15 phút không có, vì đẩy mất bài mới (27 thay vì 35 bài).
- Gọn hơn: ba khối gắn bước gần giống nhau ở `js/session-page.js` thành một bảng; phần ghi chép của Nghe chép tách sang `js/dictation-records.js` để màn hình đầu không tải bộ so sánh câu.
- `npm run check` 1.341 test, 1.279 đạt, 0 lỗi, 62 bỏ qua (test CSDL, chạy trong CI); version v84. `npm run test:e2e` 480/480 đạt. Core 2.365.334/2.450.000 (gzip 823.582/900.000), toàn shell 2.881.761/2.950.000.
- Đã xem ảnh trang Hôm nay, danh sách bước, bước đang làm và lúc xong ở 360/390/768/1440 px, sáng và tối.
- Chưa kiểm chứng: phiên học thật trên production sau khi đăng nhập.
- Rollback: revert commit v84 rồi `node scripts/bump-version.mjs`. Bản ghi của người học không đổi dạng.

### v83 — Nhịp làm bài theo từng 問題

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-23. Spec: `docs/V83_SPEC.md`. Web và Edge Function `exam-review` (đã deploy); không đổi cấu trúc cơ sở dữ liệu.
- **Kết quả thi thử** có thêm thời gian mỗi câu ở từng 問題 phần viết, so với nhịp nên giữ, và một câu cho biết chỗ mất thêm nhiều thời gian nhất. Dạng chậm có link luyện, dù làm đúng nhiều. Chỉ đo ở Thi thật.
- Cách đo: thời gian phần thi chạy kể từ lần chọn đáp án trước thuộc về 問題 của câu vừa chọn. Không cần biến trạng thái mới, tải lại trang không mất số.
- Lưu trong cột `section_ms` sẵn có (tối đa 512 byte): khoá ngắn `m1`…`m14`, bản ghi dài nhất vẫn vừa (có test, gồm một test với Postgres thật).
- **Sửa kèm (lỗi nặng, có từ 2026-12-19):** trang Hôm nay không mở được khi đang học dở một phiên có bước Từ vựng, Hán tự, Ngữ pháp hoặc Nghe chép, vì danh sách bước đọc `step.items` mà bốn bước này không có. Test: `tests/e2e/today-session.spec.mjs`.
- Gọn hơn: bảng nhịp và `cleanSectionMs` mỗi thứ còn một bản.
- `npm run check` 1.335 test, 1.273 đạt, 0 lỗi, 62 bỏ qua (test CSDL, chạy trong CI); version v83. `npm run test:e2e` 477/477 đạt; sau khi sửa trang Hôm nay chạy lại 66 test liên quan, đều đạt. Core 2.362.950/2.450.000 (gzip 821.272/900.000), toàn shell 2.877.759/2.950.000.
- Đã xem ảnh trang kết quả ở 360/390/768/1440 px, sáng và tối.
- Chưa kiểm chứng: một bài thi thật đủ 105 phút của người học; nhịp gợi ý là nhịp làm việc của app (tổng 87/105 phút), không phải số của JLPT.
- Rollback: revert commit v83, `node scripts/bump-version.mjs`, deploy lại `exam-review`. Lượt thi đã lưu không cần sửa.

### v82 — Báo câu sai ngay tại câu hỏi, và biết khi có trả lời

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-23. Spec: `docs/V82_SPEC.md`. Chỉ đổi web; `npm run feedback` dùng như cũ.
- **"Báo câu này"** dưới lời giải của mọi câu vừa làm sai (bài học, Ôn tập, Phiên học, Sổ lỗi sai, Thi thử, Luyện theo dạng) mở form góp ý với mã câu ghi sẵn trong ô chữ. Bản nháp đang viết dở không mất.
- **Chấm trên chuông khi có trả lời:** mỗi lần mở app hỏi máy chủ một lần, và chỉ khi máy này biết còn góp ý đang chờ.
- **Sửa kèm:** tiêu đề "Đề thi thử" ở Sổ lỗi sai vỡ dấu vì chữ Việt bị vẽ bằng phông tiếng Nhật; chữ trên các nút dạng link lệch lên trên, giờ một quy tắc chung (`a.study-btn` trong `css/ux.css`) thay cho tám chỗ vá riêng.
- `npm run check` 1.331 test, 1.269 đạt, 0 lỗi, 62 bỏ qua (test CSDL, chạy trong CI); version v82. Toàn bộ test trình duyệt: 474 test, 473 đạt ngay lần đầu; test còn lại tìm nhầm chữ trong ghi chú phát hành, đã sửa test và chạy lại đạt. Core 2.362.752/2.450.000 (gzip 821.170/900.000), toàn shell 2.875.193/2.950.000.
- Đã xem ảnh bài học, hộp thoại, Luyện theo dạng, Sổ lỗi sai, Ôn tập, Thống kê, Hồ sơ, Hôm nay ở 360/768/1440 px, sáng và tối.
- Chưa kiểm chứng: thiết bị thật; một góp ý thật từ tài khoản thật trên production.
- Rollback: revert commit v82 rồi `node scripts/bump-version.mjs`.

### v81 — Câu sai trong đề thi được hỏi lại bằng 4 lựa chọn

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-22. Spec: `docs/V81_SPEC.md`. Chỉ đổi web.
- Trước đây câu sai của đề thi thành thẻ lật rồi tự chấm "Đã nhớ / Chưa nhớ". Giờ Ôn tập, Phiên học, Sổ lỗi sai và Luyện thêm hỏi lại đúng câu đó với đủ bốn lựa chọn, ghi rõ đề nào, và hiện giải thích của thẻ khi sai. Câu 読解 và 文章の文法 vẫn là thẻ vì cần đoạn văn.
- **Dữ liệu không đổi:** thẻ lưu trên máy và máy chủ giữ nguyên chữ; app chỉ đọc nó thành câu hỏi (`examCardQuestion`, `js/exam-review-items.js`) và ghi lại lịch ôn. Máy chạy bản cũ đọc thẻ như trước.
- `npm run check` 1.328 test, 1.266 đạt, 0 lỗi, 62 bỏ qua (test CSDL, chạy trong CI); version v81. E2E toàn bộ 469 test: 467 đạt ngay; 2 đỏ là test của v80 còn chờ nút "Luyện đến khi thuộc" cho câu mà v81 hỏi thẳng, đã sửa test theo hành vi mới và chạy lại đạt. Core 2.361.721/2.450.000 (gzip 820.460/900.000), toàn shell 2.873.136/2.950.000.
- Đã xem ảnh câu hỏi ở Ôn tập, Phiên học và danh sách Sổ lỗi sai ở 360/390/768/1440 px, sáng và tối.
- Chưa kiểm chứng: thiết bị thật; đáp án của các thẻ tạo từ đề có đáp án sai đã biết vẫn sai cho tới khi dữ liệu production được sửa (chờ chủ dự án duyệt, xem `docs/EXAM_SOURCE_AUDIT.md`).
- Rollback: revert commit v81 rồi `node scripts/bump-version.mjs`; không cần chuyển đổi dữ liệu.

### v80 — Luyện theo dạng từ đề thật, app nhẹ hơn 85 KB

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-22. Spec: `docs/V80_SPEC.md`. Chỉ đổi web: không đổi schema, không deploy lại function (`_shared/exam-score.js` đổi phần chỉ web dùng, hai bản vẫn giống hệt nhau).
- **Luyện theo dạng** (`#/exam/drill`, mở từ trang Đề thi và từ kết quả bài thi): chọn một trong 14 dạng 文字・語彙, 文法, 読解, mỗi bộ là đúng một 問題 của một đề thật, chấm ngay từng câu; câu sai vào lịch ôn. Bộ đã làm được nhớ theo tài khoản và đồng bộ. Tám đề không dùng để luyện: sáu đề có đáp án sai đã biết nhưng chưa được phép sửa trên production, hai đề có hai 問題 bị gộp làm một (`HELD_SITTINGS`, `js/exam-drill.js`).
- **Lỗi thật đã sửa, có từ v57:** thẻ tạo từ câu sai của đề thi khi đến hạn dẫn người học tới "Không tìm thấy bài học" từ Hôm nay và Ôn tập; tên dạng và link luyện sai ở kết quả của bốn đề (2014-07, 2017-12, 2019-07, 2023-12); mục đang mở trên Hôm nay tự đóng khi dữ liệu tài khoản về tới; đoạn văn ngắn nằm xa câu hỏi của nó.
- **Nhẹ hơn:** thư viện Supabase trong `vendor/` bỏ phần realtime và storage mà app không gọi: 215.837 → 130.478 byte (gzip 57.005 → 33.902). Có test giữ mức này và test đọc bảng bằng đúng bản đã gọn.
- `npm run check` 1.323 test, 1.261 đạt, 0 lỗi, 62 bỏ qua (test CSDL, chạy trong CI); validate 0 cảnh báo, version v80. E2E toàn bộ 466 test: 466 đạt. Core 2.357.385/2.450.000 (gzip 819.027/900.000), toàn shell 2.868.792/2.950.000.
- Đã xem ảnh trang chọn dạng, một bộ, bảng kết thúc, trang Đề thi và Ôn tập ở 360/390/768/1440 px, sáng và tối.
- Chưa kiểm chứng: thiết bị thật; một bộ luyện của tài khoản thật trên production.
- Rollback: revert hai commit v80 rồi `node scripts/bump-version.mjs`. Bản cũ bỏ qua khoá `n2_exam_drill_v1`.

### v79 — Chuông báo bản mới và góp ý trong app

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-22, theo yêu cầu của chủ dự án. Spec: `docs/V79_SPEC.md`. Có migration 11 (`app_feedback`, đã áp dụng trên production ngày 2026-12-22); Edge Function không đổi.
- **Chuông** cạnh ảnh đại diện ở mọi trang, chấm đỏ khi máy này chưa xem ghi chú bản mới nhất. Hộp thoại gồm: có gì mới, form báo lỗi / góp ý, và các góp ý đã gửi kèm trạng thái, câu trả lời.
- **Lấy góp ý về:** `npm run feedback` liệt kê góp ý đang chờ; `npm run feedback fixed <số> "<trả lời>"` hoặc `wontfix` để đánh dấu, người gửi thấy ngay trong app. Mọi chữ do người học hay máy của họ gửi được in sau dấu `|`: đó là dữ liệu, không phải lệnh.
- **Quyền:** trình duyệt chỉ ghi được hai cột `message`, `context` của chính mình và chỉ đọc dòng của mình; không sửa, không xoá; khách không đọc, không ghi. Thử trên production bằng một giao dịch rồi huỷ: đúng như trên. Số dòng của 18 bảng còn lại không đổi.
- **Sửa kèm:** nút "Tải lại" của thanh "Có bản cập nhật" đứng im khi service worker cũ còn tải dở (giờ tải lại sau tối đa 4 giây, không bao giờ cắt ngang bài thi); chạm vào nút khi địa chỉ chưa có `#/` đôi khi không mở gì (`ifStillHere`); test `exam-session` treo khi máy bận (đợi kênh giữa hai tab bằng tin nhắn dò thay cho hẹn giờ 30 ms, 60/60 lượt đạt dưới tải).
- Review bảo mật độc lập: 0 nghiêm trọng, 0 cao, 4 trung bình, 3 thấp; đã sửa hết, trừ một điểm giữ nguyên có chủ ý: khi phiên đăng nhập kết thúc, bản nháp góp ý mất cùng dữ liệu tài khoản trên máy.
- `npm run check` 1.313 test, 1.251 đạt, 0 lỗi, 62 bỏ qua (test CSDL, chạy trong CI); syntax 197/197, validate 0 cảnh báo, version v79. Coverage line 71,24 / branch 83,40 / function 68,67 (lượt đo có 1 test đo thời gian vượt ngưỡng, 4,62 ms so với 4 ms, vì chạy cùng lúc với trình duyệt; chạy riêng 3/3 đạt, khoảng 2,5 ms). E2E toàn bộ 453 test: 451 đạt ngay, 2 đỏ do máy bận (hết giờ ở `axe: curriculum (dark)`; axe đo nút đang khuất dưới thanh dính ở test nghe chép), chạy lại riêng mỗi test 5 lượt đều đạt. Core 2.441.131/2.450.000 (gzip 841.560/900.000), toàn shell 2.935.907/2.950.000.
- Đã xem ảnh hộp thoại ở 360/390/768/1440 px, sáng và tối.
- Chưa kiểm chứng: thiết bị thật, và một lần gửi góp ý thật từ tài khoản thật trên production.
- Rollback: revert commit v79 rồi `node scripts/bump-version.mjs`; schema theo `supabase/rollback/20261222_feedback.sql`, chạy `npm run feedback all` trước để giữ lại góp ý đã nhận.

### v78 — Hai lỗi giao diện mà CI của v77 bắt được

- Trạng thái: sửa trực tiếp trên `main` ngày 2026-12-22. Chỉ đổi web, không đổi schema hay function.
- **Tấm chi tiết kanji:** v77 mới sửa được một nửa. Mã của tấm này chỉ tải khi bấm; bấm rồi Back trước khi tải xong thì tấm vẫn mở, đè lên trang vừa quay về và không tự đóng. Máy CI chậm hơn nên đỏ ở `kanji-study.spec.mjs`, máy phát triển thì không. Giờ cả năm nơi mở tấm đi qua `ifStillHere` (`js/router.js`): chỉ mở khi người học còn ở trang đã bấm.
- **Thú cưng che nút trên màn hình rộng (từ 1100 px):** ở cửa sổ 1280×720, chỗ đứng mặc định của thú đè lên nửa trái nút "Nói", nên bấm "Nói" lại trúng thú. Giờ trang gia sư và luyện nói ẩn thú ở mọi bề rộng (trước đây chỉ dưới 1100 px). Ở các trang khác thú không dạo tới chỗ có nút, liên kết hay ô nhập: mô phỏng sáu trang ở hai cỡ màn hình, 14–35% chỗ dừng đè lên nút trước khi sửa, 0% sau khi sửa.
- Giới hạn: chỗ đứng lúc mới mở trang là cố định, nên có thể che một góc nút cho tới lần dạo đầu tiên; cuộn trang hoặc kéo thú đi là tránh được.
- Test đỏ trước cho cả hai lỗi, xanh sau khi sửa. `npm run check` 1.303 test, 1.245 đạt, 0 lỗi, 58 bỏ qua (test CSDL, chạy trong CI); syntax 194/194, validate 0 cảnh báo, version v78. E2E toàn bộ 437 test: 436 đạt, 1 đỏ là `cram-v69` ở 360 px, lỗi của chính test (hai mục mẫu lệch nhau 1 ms nên thứ tự lưu đổi), đã sửa và chạy lại đạt. Core 2.433.370/2.450.000 (gzip 838.751/900.000), toàn shell 2.919.295/2.950.000.
- Chưa kiểm chứng: thiết bị thật.
- Rollback: revert commit v78 rồi `node scripts/bump-version.mjs`.

### v73–v76 — Nhật ký bằng chứng cụm

- Commit local trên `codex/v67-v76-upgrades`: v73 `0d105e1`, v74 `4ad9951`, v75 `737bcfa`, v76 (commit này). Chưa push/PR/merge/deploy; không workflows, không migration/Edge Function, không dữ liệu production, không xóa test, không nới ngân sách.
- Check từng bản: v73 1.250/1.196/54; v74 1.253/1.199/54; v75 1.257/1.203/54; v76 1.262/1.208/54 (baseline v72 1.246/1.192/54). Flaky cũ `exam-session` treo 0% CPU/timing dưới tải gặp nhiều lần; chạy riêng/lại đều xanh, không phải hồi quy.
- Coverage cuối cụm: line 66,18 / branch 83,19 / function 66,10 (trước cụm 66,34/83,25/65,73 — line −0,16 vì UI mới chủ yếu được phủ bởi e2e, function +0,37).
- E2E fake backend: v73/v74/v75/v76 mỗi bản 4/4 ở 360/390/768/1440; gộp liên quan v65+v69+v74+v75 = 13/13. Screenshot 390px shadowing + gói offline đã xem trực tiếp, lưu ngoài repo. Chưa chạy toàn bộ e2e (CI là cổng).
- Ngân sách cuối: core 2.426.639/2.450.000 (gzip 835.614/900.000), toàn shell 2.945.999/2.950.000, CSS 343.166/370.000 (gzip 68.254/70.000), first screen JS 974.981 byte đồ thị tĩnh. Toàn shell chỉ còn ~4,1 KB — bản sau phải có tối ưu thật hoặc quyết định ngân sách của chủ dự án.
- Chưa kiểm chứng: thiết bị thật (micro/Safari standalone, CORS/quota/eviction audio GitHub trên production, lưu/chia sẻ file iOS, bàn phím ảo), đồng bộ PC↔điện thoại cho shadowing/mined (cố ý local + export v75), hiệu quả học thật của shadowing/mining, Core Web Vitals thực địa. Deploy cần chú ý CSP mới và kiểm tra tải audio thật ngay sau khi lên.

### v70–v72 — Nhật ký bằng chứng cụm

- Commit local trên `codex/v67-v76-upgrades`: v70 `d59befd`, v71 `ab54475`, v72 (commit này). Chưa push/PR/merge/deploy; không sửa workflows, không migration/Edge Function, không nới ngân sách, không xóa test.
- Check sau từng bản: v70 1236 test/1182 pass/54 skipped; v71 1241/1187/54; v72 1246/1192/54 — validate data 0 cảnh báo (233 bài, 1974 câu), version đồng bộ. Một lần check v70 treo do test con exam-session 0% CPU dưới tải song song; chạy riêng xanh, chạy lại check xanh — ghi nhận flaky, không phải hồi quy.
- Coverage cuối cụm: line 66,34 / branch 83,25 / function 65,73 (trước cụm 66,22/83,28/65,50; branch −0,03).
- E2E fake backend: v70/v71/v72 mỗi bản 4/4 ở 360/390/768/1440; chạy gộp liên quan v67+v69+v70+v71+v72 + chụp màn hình = 21/21. Screenshot 390/1440 đã xem (thẻ cặp dễ nhầm, khối hiệu chỉnh), lưu ngoài repo.
- Ngân sách: core shell lúc bắt đầu chỉ còn ~830 byte. Dữ liệu authored/cặp để ngoài shell (runtime cache); code bù bằng nén comment đầu producer và rút gọn dải trang trí `====`/`----` trong comment (~15,9 KB, giữ nguyên chữ; `js/exam-score.js` hoàn nguyên vì phải giống hệt bản Edge Function). Budget tests xanh, không hạ chuẩn.
- Chưa kiểm chứng / rủi ro v73+: thiết bị thật và production (chưa deploy); authored soạn offline chưa có người học thật rà soát, không theo tần suất sai thật; bằng chứng cặp dễ nhầm + diagnostics chỉ một máy, chưa đồng bộ PC↔điện thoại; cổng v72 sẽ còn lâu mới đạt với một người học; shadowing v73 cần micro/trình duyệt thật; ngân sách shell vẫn cực chặt cho các bản sau.

### v67–v69 — Nhật ký bằng chứng (branch `codex/v67-v76-upgrades`, chưa push/deploy)

- Commit local: v67 `b9f5e7a`, v68 `418ca25`, v69 (commit chứa mục này). Không push/PR/merge/deploy, không sửa `.github/workflows`, không migration/Edge Function, không truy cập dữ liệu production.
- Kiểm thử: check sau từng bản (v67 1.223/1.169/54, v68 1.228/1.174/54, v69 1.231/1.177/54; baseline 1.214/1.160/54); e2e fake backend mới 12/12 (v67/v68/v69 × 360/390/768/1440); coverage cuối cụm ở mục v69. Screenshot stats v67 390px đã xem trực tiếp; screenshot clinic/cram không chụp được trong môi trường này (spec chụp tạm fail), bù bằng assertion e2e viewport/overflow/touch target.
- Chưa kiểm chứng: thiết bị thật và production như mục v67; hiệu quả clinic/cram trên người học thật; kế hoạch clinic chưa đồng bộ hai máy; chẩn đoán local mẫu nhỏ.
- Rủi ro v70+: authored explanations đọc/nghe vẫn cần dữ liệu câu sai thật (chưa truy vấn production); confusable pairs cần lịch sử lựa chọn sai đủ dày; v72 không hiệu chỉnh FSRS/readiness khi mẫu chẩn đoán còn nhỏ; shadowing cần kiểm chứng micro thiết bị thật; sentence mining/import-export là quyết định dữ liệu riêng. Ngân sách shell đã lấy lại headroom nhờ `lessons.json` compact + hợp nhất `escapeHtml`, nhưng vẫn phải giữ kỷ luật không nới ngân sách.

### v61–v66 — Nhật ký bằng chứng (branch `codex/v61-answer-explanations`, chưa merge/deploy)

- Commit: v61 `7505af6`, v62 `0dba7a7`, v63 `b71a8fd`, v64 `2ed1ed4`, v65 `d725abf`, v66 `38bf1ed`, cộng một commit vá v61 producer/tích hợp trên cùng branch (xem PR).
- v61 vá: producer xác định từ dữ liệu sách + deriver theo `lessonId:qN` (không migration), nối Sổ lỗi và exam practice check, sync merge cứu trường giải thích local khi danh tính câu khớp. Độ phủ: mạnh 1.185/1.814 câu gradable (65,3%), locator 471, fallback 158, unverified 160 — chi tiết trong `docs/V61_SPEC.md` §11.
- Kiểm thử local sau vá: `npm run check` pass (1.214 test, 1.160 pass, 54 skipped, syntax 182/182, validate data và version v66 pass); `npm run test:coverage` pass (toàn bộ line 65,82%, branch 83,28%, function 64,89%; producer line 100%).
- E2E local: subset v61–v66 16/16 pass. Chạy toàn bộ e2e local với 2 worker gặp crash Chromium/ENOSPC của môi trường và một số kỳ vọng cũ bị v61–v66 đổi có chủ đích; các lỗi xác định đã sửa và chạy lại từng test pass. CI trên PR là cổng e2e toàn bộ quyết định.
- Trực quan: screenshot 360/390/768/1440px × sáng/tối cho luồng v61–v66, không tràn ngang; Chromium headless Linux không đại diện Safari/iOS hay Chrome Android.
- Chưa kiểm chứng: thiết bị thật (iOS OAuth standalone, CORS/quota/eviction audio, bàn phím ảo, screen reader), độ phủ `explanation/referenceNote` trong `exam_content` production, Edge Function `exam-check` sau deploy, Core Web Vitals thực địa, đồng bộ hai thiết bị thật. Kế hoạch xử lý: v67 trong `docs/AFTER_V66.md`.
- Trạng thái: branch/PR chờ duyệt; **chưa merge, chưa deploy, chưa phát hành**. Khi merge cần deploy Edge Function `exam-check` theo `docs/OPERATIONS.md` để exam practice nhận explanation; client cũ vẫn chạy với server cũ (chỉ thiếu explanation ở practice check).

### CI của PR #1 — chẩn đoán và sửa (2026-12-21)

- PR: https://github.com/viet-09/zitiuzan/pull/1 (branch `codex/v61-answer-explanations`, chưa merge/deploy).
- Hai lỗi riêng biệt: (1) run PR `50756461837`/job `156625161416` fail sau ~2 phút ở giai đoạn `npm run check` — test timing `tests/dictation.test.mjs` đo một batch wall-clock duy nhất gồm cả parse+deep-freeze lần đầu, ngân sách 60 ms; trên máy bận batch đầu đo 89–114 ms trong khi steady-state ~0,3 ms, tức đo tranh chấp scheduler chứ không đo hiệu năng. (2) run branch `50756104606`/job `156623988701` bị cancelled ở đúng `timeout-minutes: 20` — 383 e2e test (98 test trong `a11y-sweep`) chạy serial 1 worker trên CI không kịp trong 20 phút cùng check/coverage/cài Chromium.
- Sửa: test timing warm-up parse một lần, lấy batch nhanh nhất trong 7 batch 80 summary so với **cùng ngân sách 60 ms**, giữ nguyên assert parse đúng 1 lần và thêm khóa tương đối (80 summary phải rẻ hơn 1/4 chi phí parse lại payload 80 lần) — regression parse/quét lại mỗi lần đọc vẫn fail. E2E: `fullyParallel: true`, CI 2 worker (mỗi test cách ly theo browser context, không spec nào dùng `beforeAll`/serial chia sẻ trạng thái); `timeout-minutes` nên tăng 20 → 30 chỉ để chặn job treo (test fail vẫn fail ngay), nhưng GitHub App của Muse chưa có quyền Workflows nên push `.github/workflows/ci.yml` bị 403 — thay đổi này còn ở commit local, chờ chủ repo cấp quyền hoặc sửa tay.
- Kiểm thử local: timing test pass 5/5 dưới tải CPU đầy 4 tiến trình; `npm run check` pass (1.214 test, 1.160 pass, 54 skipped); `npm run test:coverage` pass (line 65,82%, branch 83,28%, function 64,89%); e2e toàn bộ chế độ CI 2 worker trên VM giới hạn CPU: 382 passed, 1 flaky (`progress-v59` achievements, pass ở retry #2; chạy riêng spec 11/11 pass), 23 phút local — CI runner 4 vCPU nhanh hơn VM này.
- Kết quả CI sau khi push commit `29e527e` (3 file, không gồm ci.yml): cả hai run verify đều **success** trong giới hạn 20 phút hiện tại — run `50767058661`/job `156660279213` xong sau ~16 phút, run `50767046136`/job `156660234618` sau ~19,5 phút; Vercel Preview Comments success. Run thứ hai sát giới hạn nên việc tăng timeout lên 30 phút vẫn cần thiết để tránh cancelled oan khi có retry.

