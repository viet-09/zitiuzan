# v74 — Sentence mining giữ ngữ cảnh (local, tách FSRS giáo trình)

Trạng thái: triển khai trên `codex/v67-v76-upgrades` sau v73. Ưu tiên người học đã đăng nhập PC + điện thoại; không migration/Edge Function, không AI tự chạy.

## Quyết định dữ liệu (trước code)

- **Không gộp vào FSRS giáo trình.** `cardIdentity`/khóa ôn của giáo trình gắn với câu hỏi in sẵn, đồng bộ qua server và readiness; nhét thẻ tự do vào đó cần migration + quy tắc merge mới, rủi ro làm sai lịch ôn thật. v74 dùng kho riêng local account-scoped `n2_mined_sentences_v1`, lịch nhắc lại đơn giản của riêng nó, và nói rõ trên UI: **chưa đồng bộ PC↔điện thoại**; v75 export/import là đường chuyển máy. Trùng mục giáo trình không sao: thẻ mined là ngữ cảnh cá nhân, không thay thẻ sách.
- **Identity xác định:** `mined:<hash>` của `kind|lessonId|câu đã chuẩn hóa|từ` (FNV-1a, cùng đầu vào → cùng id trên mọi máy, nên import v75 không nhân đôi). Lưu lại cùng câu/từ → báo đã có, không tạo bản sao, không reset lịch.
- Giới hạn: 500 thẻ, câu ≤300 ký tự, từ ≤40; đầy thì báo rõ và không tự xóa thẻ cũ. Xóa từng thẻ có hoàn tác ngay trong phiên xem. Bài nguồn đổi nội dung: thẻ giữ câu gốc đã lưu + `lessonId`, không phụ thuộc vị trí trong bài.

## Phạm vi

1. Lưu từ **nghe hiểu**: nút “Lưu câu” ở mỗi câu lời thoại (câu gốc có furigana, bài, track, id câu, đoạn ước lượng nếu biết độ dài) và “Lưu từ này” trong popover từ (từ, cách đọc xác định từ furigana, câu chứa từ). Lưu từ **đọc hiểu**: nút “Lưu câu” cạnh dòng đoạn văn tiếng Nhật đủ dài. Không bịa nghĩa: các bề mặt này không có nghĩa xác định kèm theo nên trường nghĩa chỉ có khi nguồn cung cấp; cách đọc giữ nguyên trong furigana/reading.
2. Mục “Câu đã lưu” trong Sổ lỗi sai (kể cả khi sổ trống, không nav mới): số thẻ/đến hạn, danh sách gần nhất, mở bài gốc, nghe đoạn audio bài nghe nếu có track (phát khi bấm, dùng URL bài học sẵn có, không audio thi), xóa + hoàn tác.
3. Ôn riêng an toàn: thẻ đến hạn theo ngày local; mặt trước câu gốc (từ được nêu riêng nếu là thẻ từ), hiện ngữ cảnh/nguồn, tự đánh giá “Chưa nhớ” (mai) / “Đã nhớ” (khoảng nhân đôi từ 3, tối đa 30 ngày). Không ghi `recordReview`, không notebook/activity/streak/readiness — test e2e khóa snapshot.
4. `js/sentence-mining.js` optional shell, tải khi mở sổ lỗi/bài đọc hoặc bấm lưu; core chỉ móc nhỏ + bù byte.

## Ngoài phạm vi

Mining ngoài app, AI chọn câu/dịch tự động, nhập Anki, furigana theo từ chưa biết, đồng bộ server (cần spec migration riêng nếu làm), đổi FSRS/đáp án/identity giáo trình.

## Lỗi, a11y, hiệu năng

Storage hỏng/bị chặn → kho rỗng trong bộ nhớ, không chặn bài học. Nút có nhãn chữ/aria-label, trạng thái đã lưu bằng chữ, tiếng Nhật `lang="ja"`, không tràn 360/390/768/1440. Nút lưu trong đoạn văn là link nhỏ để không phá nhịp đọc; nút chính ≥44px.

## Rollback

Revert v74: mất thẻ mined local, mọi dữ liệu học khác nguyên vẹn.

## Test plan / nghiệm thu

- Đỏ trước: module chưa tồn tại. Unit: identity xác định + chống trùng không reset lịch, giới hạn 500/độ dài, normalize dữ liệu hỏng, lịch nhắc lại (chưa nhớ/đã nhớ/trần 30), đến hạn theo ngày, xóa/khôi phục, account-scoped, ngoài core, không `recordReview`/AI/server.
- E2E fake backend 4 viewport: lưu câu lời thoại (lưu lại không trùng), sổ lỗi hiện thẻ + nguồn, ôn một thẻ, snapshot FSRS/notebook không đổi, xóa + hoàn tác; bài đọc có nút lưu câu. `npm run check`, ngân sách không nới.
