# v98 — Đồng bộ clinic + cặp dễ nhầm giữa PC và điện thoại

Nguồn: daily upgrade 2026-12-25, GitHub issue #13. Production v97, không
feedback mới, không PR/issue mở trước bản này.

## Hiện trạng

- Sổ lỗi sai (v86), câu đã lưu + nhại theo (v85), nghe chép, luyện theo dạng,
  bookmark và cài đặt đã đi theo tài khoản qua document sync
  (`js/study-state-sync.js`, server `merge_study_state` generic theo key:
  key `^[a-z][A-Za-z0-9]{0,31}$`, tối đa 32 key, 40.000 byte/key).
- Còn hai kho học tập chỉ trên một máy, giới hạn đã ghi từ v68/v71 và được nêu
  là ứng viên tiếp theo ở v96:
  - `n2_leech_clinic_v1`: kế hoạch hạ nhịp/tạm gác/ẩn gợi ý phiên sửa mục cứng
    đầu. Gác trên PC thì điện thoại vẫn gợi ý mục đó.
  - `n2_confusable_evidence_v1`: `{pairId:{n,lastDay}}`. Nhầm một cặp trên
    điện thoại thì PC không biết, nhãn cá nhân (n ≥ 2) chậm xuất hiện.
- Cả hai kho đều nhỏ (clinic trần 200 mục, cặp duyệt tay 28 cặp), vừa document
  hiện có; không cần migration hay Edge Function.

## Phạm vi

1. **Adapter `clinicPlan`** (set, tombstone, intrinsic time) trong
   `js/study-state-adapters.js`:
   - Mỗi mục là một item: `v=[until, mode]`, `t = until − thời lượng mode`
     (slow 7 ngày, shelve 14 ngày) — đúng thời điểm người học bấm, suy ra từ
     dữ liệu đã lưu, nên kế hoạch cũ seed lên tài khoản với thời gian thật
     thay vì `t=1`.
   - Ẩn gợi ý là item dành riêng `__hide`: `v=[hideUntil,'hide']`,
     `t = hideUntil − 14 ngày`. Bỏ ẩn/giữ lịch xóa item → tombstone lan sang
     máy khác.
   - Apply hợp nhất theo `t`: bản mới hơn thắng, tombstone mới hơn xóa, mục
     local mới hơn bản trên tài khoản được giữ và đánh dấu `ahead` để gửi lên
     lượt sau (không bị coi là đã thấy).
   - Dữ liệu hỏng (mode lạ, `until` không phải số, key quá 160 ký tự) bị bỏ
     khi đọc và khi apply, như các adapter khác.
2. **Adapter `confusableEvidence`** (set, không tombstone, intrinsic time):
   - Mỗi cặp là một item: `v=[n,lastDay]`, `t = đầu ngày lastDay + n`
     (n ≤ 999 nên tăng trong cùng ngày vẫn mới hơn).
   - Apply lấy `n` lớn hơn (bằng chứng không bao giờ giảm), `lastDay` của bản
     thắng; local lớn hơn thì `ahead` để gửi lên. Hai máy cùng tăng từ một
     mốc có thể đếm thiếu một lần — chấp nhận được cho nhãn gợi ý, không bịa
     số; ghi rõ giới hạn.
   - Thay đổi riêng tư so với v71: bằng chứng giờ đi theo tài khoản của chính
     người học (chỉ pairId + số lần + ngày, không câu hỏi/đáp án), như sổ lỗi.
3. **Copy Sổ lỗi** bỏ "trên máy này / chưa đồng bộ" ở hai chỗ tương ứng
   (cặp dễ nhầm, hạ nhịp/tạm gác); các chỗ "trên máy này" khác (cram) giữ nguyên.
4. `docs/MARKET_REFERENCES.md` thêm cập nhật 2026-12-25, `docs/BACKLOG.md`
   thêm v98, bump version bằng `scripts/bump-version.mjs`. Chuông báo bản mới:
   thêm ghi chú v98 nếu cơ chế hiện có yêu cầu (kiểm tra khi code).

## Ngoài phạm vi

- Không đổi FSRS, lịch ôn, sổ lỗi, chấm điểm, quota AI, schema, Edge Function.
- Không đồng bộ diagnostics (v67, số đo tổng hợp một máy), cram count, bản ghi
  shadowing, câu luyện AI — giữ nguyên quyết định cũ.
- FSRS-6 theo Anki: chờ cổng dữ liệu hiệu chỉnh v72, không đổi mô hình lịch
  ôn trong bản này. Giải thích soạn sẵn cho đề thi thật: đợt riêng.

## Hiệu năng / tương thích / rollback

- Hai key mới trong document (tổng vẫn dưới trần 32 key); mỗi key vài KB tối
  đa, dưới trần 40.000 byte. Không thêm file vào shell ngoài code adapter;
  không nới ngân sách shell/CSS — nếu vượt, rút gọn code chứ không nới.
- App cũ bỏ qua key lạ trong document (adapter list cố định phía client,
  server generic) nên máy chưa cập nhật vẫn chạy; kế hoạch/bằng chứng trên
  máy đó giữ nguyên local.
- Offline: thay đổi nằm trong hàng đợi pending như các key khác, gửi khi có
  mạng; preview không đồng bộ (hành vi hiện có).
- Rollback: revert commit v98 rồi bump version; hai key thừa trong document
  bị app cũ bỏ qua, dữ liệu local không đổi.

## Test viết trước / nghiệm thu

- `tests/clinic-confusable-sync-v98.test.mjs` đỏ trước: adapter tồn tại trong
  `SYNCED_KEYS`; seed clinic giữ thời gian thật; apply từ máy khác (gác, ẩn,
  tombstone bỏ gác/bỏ ẩn); local mới hơn không bị ghi đè và `ahead`; bằng
  chứng lấy max không giảm; dữ liệu hỏng bị bỏ; captureChanges ghi pending
  đúng hai key.
- `npm run check` xanh (gồm validate + version), coverage, e2e liên quan
  (notebook/sync) xanh; kiểm tra trực quan nếu copy đổi làm tràn ở 360px.
- PR → CI xanh → merge → xóa branch → production phục vụ v98
  (`n2-journal-v98`, assets `?v=98`) → đóng issue #13 kèm bằng chứng.
- Chưa kiểm chứng được: hai thiết bị thật đăng nhập cùng tài khoản trên
  production (ghi rõ trong báo cáo).
