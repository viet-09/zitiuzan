# v99 — Đồng bộ câu luyện AI tạo giữa PC và điện thoại

Nguồn: daily upgrade 2026-12-28, GitHub issue #15. Production v98, không
feedback mới; QUANG xác nhận ngày 2026-12-28 tiếp tục xử lý repo như v96–v98
(chạy git/test/build local).

## Hiện trạng

- Sổ lỗi sai (v86), câu đã lưu + nhại theo (v85), nghe chép, luyện theo dạng,
  bookmark, clinic + cặp dễ nhầm (v98) và cài đặt đã đi theo tài khoản qua
  document sync (`js/study-state-sync.js`, server `merge_study_state` generic
  theo key: key `^[a-z][A-Za-z0-9]{0,31}$`, tối đa 32 key, 40.000 byte/key,
  cả document tối đa 65.536 byte; key set vượt 40.000 byte bị server cắt còn
  các item mới nhất trong 39.000 byte, không lỗi).
- Còn một kho học tập chỉ trên một máy: `n2_ai_practice_v1` (v58) — tối đa 60
  câu luyện do gia sư AI viết mà người học giữ lại, hiện ở mục riêng trong Sổ
  lỗi sai. Tạo câu trên PC thì điện thoại không thấy, xóa câu sai trên một máy
  thì máy kia vẫn còn. Copy hiện tại nói rõ "chỉ nằm trên máy này: không đồng
  bộ" ở hai chỗ (mục Sổ lỗi, thông báo của gia sư).
- Mỗi câu bị chặn kích thước ngay khi lưu (`js/ai-practice.js`): prompt ≤ 400
  ký tự, tối đa 4 lựa chọn × 120, giải thích ≤ 400, `about` ≤ 120. Trường hợp
  xấu nhất 60 câu đầy chữ Nhật (3 byte/ký tự) vẫn tới ~250 KB — vượt xa trần
  40.000 byte/key và 65.536 byte/document, nên payload đồng bộ phải tự chặn,
  không dựa vào server cắt.
- Kho này đã thuộc `USER_SCOPED_STORAGE_KEYS` (xóa khi đăng xuất/đổi tài
  khoản) nhưng chưa có trong xuất/nhập dữ liệu (`js/data-transfer.js`), và
  thêm/xóa câu chưa phát `STUDY_STATE_CHANGED_EVENT` như các kho đồng bộ khác.

## Phạm vi

1. **Adapter `aiPractice`** (set, tombstone, intrinsic time) trong
   `js/study-state-adapters.js`, theo mẫu `clinicPlan` của v98:
   - Mỗi câu là một item, id là id sẵn có của câu (`aip-…`), `t` là thời điểm
     giữ câu suy từ `addedAt` — câu cũ seed lên tài khoản với thời gian thật.
   - `v=[prompt, options, answerIndex, explanationVi, lessonId, about]`
     (mảng gọn như clinic; `addedAt` khôi phục từ `t`, `source:'ai'` ngầm
     định). Apply dựng lại đúng dạng entry local hiện tại.
   - **Chặn byte:** `readItems` chỉ đưa lên các câu mới nhất vừa trong
     24.000 byte JSON (tính cả id + `{t,v}`), câu mới nhất luôn được đưa.
     24.000 < trần client 36.000 byte/key (`KEY_BYTES_LIMIT`), trần server
     40.000 byte/key và để chỗ cho các key khác trong trần document 65.536
     byte. Câu điển hình vài trăm byte nên thường cả 60 câu đều vừa; chỉ khi
     nhiều câu dài mới nhất mới có câu cũ nhất ở lại một máy — và như trần 60
     câu local, câu bị đẩy khỏi cửa sổ đồng bộ sẽ bị tombstone khỏi máy kia
     (hành vi đã ghi ở `MINED_LIMIT`: mục bị loại khỏi tập đồng bộ coi như đã
     xóa khắp nơi). Hai máy cùng gửi cửa sổ riêng, hợp nhất trên server vẫn
     bị cắt còn item mới nhất trong 39.000 byte như mọi key set.
   - Xóa câu → tombstone lan sang máy khác; tombstone cũ hơn `addedAt` của
     bản local không xóa được bản local mới hơn. Bản local chưa có trên tài
     khoản (hoặc mới hơn) được giữ và đánh dấu `ahead` để gửi lên lượt sau,
     không bị coi là đã thấy.
   - Trùng câu (cùng prompt + lựa chọn, khác id vì giữ trên hai máy): apply
     giữ một bản, không nhân đôi; đọc local cũng chỉ đưa một bản mới nhất.
   - Dữ liệu hỏng (thiếu prompt/lựa chọn, `answerIndex` ngoài khoảng, id quá
     dài/lạ, `addedAt` không đọc được) bị bỏ khi đọc và khi apply, như các
     adapter khác; trường dài bị cắt về đúng trần của `add()`.
   - Apply hợp nhất rồi sắp mới nhất trước, trần 60 câu như local.
2. **Copy hết cũ:** ghi chú mục "Câu luyện do AI tạo" và thông báo "đã thêm"
   của gia sư bỏ "chỉ trên máy này / không đồng bộ", nói câu đồng bộ theo tài
   khoản, vẫn không vào lịch ôn, không phải câu của sách, sai thì xóa. Cập
   nhật comment đầu `js/ai-practice.js` tương ứng.
3. **Thêm/xóa câu phát `announceStudyStateChange`** như exam-drill/learning-
   prefs, để đồng bộ gửi đi sau vài giây thay vì chờ lần kiểm tra kế tiếp.
4. **Xuất/nhập dữ liệu:** thêm `n2_ai_practice_v1` ("Câu luyện do AI tạo",
   mảng) vào `js/data-transfer.js` như clinic ở v98: nhập gộp theo id, giữ
   bản mới nhất theo `addedAt`, khử trùng câu, trần 60; hoàn tác nhập xóa
   đúng câu đã nhập và lần đồng bộ sau tombstone chúng khỏi tài khoản.
   `account-storage.js` giữ nguyên (đã user-scoped).
5. `docs/MARKET_REFERENCES.md` thêm cập nhật 2026-12-28, `docs/BACKLOG.md`
   thêm v99, bump version bằng `scripts/bump-version.mjs`, chuông báo bản mới
   thêm ghi chú v99 (cơ chế hiện có yêu cầu khi người học nhận ra thay đổi).

## Ngoài phạm vi

- Không đổi FSRS, lịch ôn, sổ lỗi, chấm điểm, quota AI, quy tắc giải thích,
  schema, Edge Function. Câu luyện AI vẫn không vào lịch ôn, không tính là
  câu của sách.
- Không đồng bộ diagnostics (v67) và cram — giữ nguyên quyết định cũ, copy
  "chỉ trên máy này" của chúng giữ nguyên.

## Hiệu năng / tương thích / rollback

- Một key mới trong document (tổng 18/32 key), tối đa 24.000 byte từ một máy
  theo chặn ở trên. Không thêm file vào shell ngoài code adapter; không nới
  ngân sách shell/CSS — nếu vượt, rút gọn code/comment chứ không nới.
- App cũ bỏ qua key lạ trong document (adapter list cố định phía client,
  server generic) nên máy chưa cập nhật vẫn chạy; câu trên máy đó giữ nguyên
  local và copy cũ của nó vẫn đúng với máy đó.
- Offline: thay đổi nằm trong hàng đợi pending như các key khác, gửi khi có
  mạng; preview không đồng bộ (hành vi hiện có).
- Riêng tư: câu luyện AI (prompt/lựa chọn/giải thích do AI viết theo lỗi sai)
  giờ đi theo tài khoản của chính người học như sổ lỗi, thay vì chỉ một máy.
- Rollback: revert commit v99 rồi bump version; key thừa trong document bị
  app cũ bỏ qua, dữ liệu local không đổi.

## Test viết trước / nghiệm thu

- `tests/ai-practice-sync-v99.test.mjs` đỏ trước: adapter tồn tại trong
  `SYNCED_KEYS`; seed giữ thời gian thật từ `addedAt`; apply từ máy khác +
  tombstone xóa, tombstone cũ không undo bản local mới hơn, `ahead`; trùng
  câu khác id không nhân đôi; dữ liệu hỏng bị bỏ khi đọc/apply; 60 câu cỡ
  tối đa vẫn trong chặn 24.000 byte và chỉ câu mới nhất đi; trần 60 khi
  apply; captureChanges ghi pending đúng key; thêm/xóa phát sự kiện đồng bộ;
  copy mới không còn "chỉ trên máy này".
- Cập nhật kỳ vọng cũ: `tests/tutor-context.test.mjs` (copy mục câu luyện),
  e2e `tests/e2e/ai-tutor-v58.spec.mjs` (copy), data-transfer nếu kỳ vọng
  xuất/nhập đổi.
- `npm run check` xanh (gồm validate + version), coverage, e2e liên quan nếu
  có Chrome local (không có thì CI chạy).
- PR → CI xanh → merge → xóa branch → production phục vụ v99
  (`n2-journal-v99`, assets `?v=99`) → đóng issue #15 kèm bằng chứng.
- Chưa kiểm chứng được: hai thiết bị thật đăng nhập cùng tài khoản trên
  production (ghi rõ trong báo cáo).
