# v76 — Hiệu năng vòng 2 (audit byte) và gói offline theo tuần

Trạng thái: triển khai trên `codex/v67-v76-upgrades` sau v75. Không có số đo thiết bị thật v67 (chưa deploy), nên v76 **không bịa LCP/INP**; phần hiệu năng là audit byte/route đo được trong repo + tối ưu chứng minh bằng test ngân sách.

## Audit xuất phát (đo 2026-12-21, không nén)

- First screen (đồ thị tĩnh `js/app.js`): 66 module, 1.035.180 byte; lớn nhất Supabase vendored 215.837, `study-state-sync` 61.353, `review-migrations` 57.307 (dữ liệu migration FSRS — không động), dashboard 43.779, sync 37.980, **`kanji-study` 37.427**.
- Route lười (byte thêm ngoài first screen): lesson 400.980, notebook 204.439, review 197.738, session 182.356, stats 161.641, exam 143.615, grammar-drills 133.345, voice 131.604, vocab-drills 108.095, profile 99.460, tutor 88.429, kanji-drills 53.651.
- Điểm đau sửa được an toàn: dashboard kéo `kanji-study` (model drills + chỉ mục Hán tự) chỉ vì `study-session` cần `dueKanjiWordReviews`. Tiền lệ `vocab-due.js`/`grammar-due.js` đã tách đúng việc này. v76 tách `js/kanji-due.js` (`cleanWord`, `isDueKanjiCard`, `dueKanjiWordReviews`; `kanji-study` re-export để không đổi API), `study-session`/`review` nhập từ đó. Mục tiêu: `kanji-study` ra khỏi first screen, test khóa.
- Icon PNG nén lại không mất dữ liệu (cùng pixel). Không viết lại framework, không nới ngân sách; ngân sách hiện hành giữ nguyên và số thật ghi vào backlog (siết ngân sách test để bản sau không còn chỗ là việc của chủ dự án, không tự khóa cứng ở đây).

## Gói offline theo tuần

1. Cài đặt → Học ngoại tuyến (`js/offline-packs.js`, optional): chọn tuần 1–8. Gói = dữ liệu sách app thật sự đọc (manifest + file kỹ năng/enrichment + timings nghe; sách đóng gói theo kỹ năng chứ không theo tuần nên UI nói rõ phần dữ liệu dùng chung, tải một lần) + audio bài nghe của các bài nghe trong tuần đó (track chính + intro, qua `audio-cache.js` v65). **Không audio thi, không ảnh quét trang hàng loạt, không tự tải.**
2. Trước khi tải: nút kiểm tra dung lượng dùng `HEAD` từng file (không tải nội dung), hiện tổng ước tính + số file/track, phần chưa biết dung lượng nói rõ. Mạng di động/save-data/2G/3G (`navigator.connection` nếu có) → cảnh báo Wi-Fi và phải bấm xác nhận lần hai; không có API thì vẫn nhắc Wi-Fi.
3. Trạng thái **kiểm tra cache thật** (`caches.match` dữ liệu + `audioCacheStatus`), không tin cờ đã lưu — eviction của trình duyệt hiện đúng là thiếu. Xóa audio của tuần, xóa riêng dữ liệu sách đã tải. Lỗi từng file: báo số file chưa tải được, phần đã tải giữ nguyên, bấm lại để bù.
4. **Vá lỗi v65 phát hiện khi test thật:** CSP `connect-src` thiếu `github.com`/`*.githubusercontent.com` nên nút tải audio offline bị trình duyệt chặn dù `media-src` phát được; sửa cả `index.html` và `vercel.json`, khóa bằng test. CORS của GitHub Release trên production vẫn cần kiểm chứng khi deploy.
5. Offline thật: dữ liệu vào đúng `n2-data` mà service worker đọc khi mất mạng, audio vào `n2-audio-v1` v65. Resume: phiên học/thi giữ cơ chế sẵn có; e2e chứng minh trạng thái gói còn đúng sau reload.

## Ngoài phạm vi

Precache toàn bộ sách/ảnh mặc định, tải nền qua di động, đổi service worker strategy, số đo thực địa bịa, giảm chất lượng audio/ảnh sách.

## A11y / rollback

Nút ≥44px, trạng thái bằng chữ + số, không tràn 360/390/768/1440. Rollback revert v76: `kanji-study` về first screen (hành vi như cũ), cache dữ liệu/audio đã tải vẫn hợp lệ với bản cũ.

## Test plan / nghiệm thu

- Đỏ trước: `kanji-due`/`offline-packs` chưa tồn tại, `kanji-study` còn trong first screen. Unit: due Hán tự giữ nguyên hành vi (test cũ chạy qua re-export), first screen không có `kanji-study` và nhỏ đi; gói tuần đúng bài/track, không audio thi, dung lượng HEAD, cảnh báo mạng, tải/trạng thái cache thật/xóa bằng fake Cache Storage, lỗi từng phần.
- E2E fake backend 4 viewport: Cài đặt → chọn tuần → xem dung lượng → tải (audio giả) → trạng thái đủ → reload vẫn đủ → xóa audio. `npm run check`, coverage cuối cụm, ngân sách không nới.
