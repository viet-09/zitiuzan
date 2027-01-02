# v113 — sửa lỗi và nâng cấp từ bản rà soát v111

Trạng thái: **làm local trên `main`, base v112 (95f65ec)**; rà và sửa trên v111, rồi
ghép với v112 ngày 2027-01-02. Không push, merge, deploy hay chạy migration khi chủ dự
án chưa đồng ý. Phần cần production nằm ở mục "Chờ chủ dự án quyết" và không nằm trong v113.

Nguồn: bản rà soát v111 ngày 2027-01-01. Mỗi mục đã được kiểm lại trên code
trước khi sửa; chỗ bản rà soát nói chưa đúng được ghi rõ ở cuối mục.

Người dùng ưu tiên: người học đã đăng nhập, đang học trên PC và điện thoại.
Không đổi công thức FSRS/readiness, cách chấm, điểm thi, quota AI. Không nới
ngân sách core (2.450.000 B), toàn shell (2.950.000 B), CSS (370.000 B),
first-screen JS (975.000 B).

## A — Lỗi

### A1. Cỡ chữ đổi ngay, không chạy transition

- `transition: all` (18 chỗ trong `css/styles.css`) thay bằng biến `--press`, chỉ
  gồm màu, nền, viền, transform, opacity. Cỡ chữ và kích thước không nằm trong đó.
- Rule `prefers-reduced-motion` chung đã có sẵn trong `css/styles.css`, không thêm.
- Nghiệm thu: không file CSS nào còn `transition: all`; đổi `data-text` và đọc
  cỡ chữ trong cùng một nhịp cho giá trị mới.

### A2. Câu ví dụ

1. Câu ví dụ là một câu trọn vẹn: có 。！？ ở cuối, không số phương án, không
   （注N）, không ô bảng/placeholder, không nửa dấu ngoặc, không phải câu hỏi đọc hiểu.
   Câu tốt chỉ dính số hoặc （注N） thì bỏ phần dính, không bỏ câu.
2. Câu phải dùng đúng từ của mục: phần sau của mẫu (果たして〜だろうか) phải có
   trong câu; từ kana không khớp với đuôi động từ (読みにくい) hay từ dài hơn
   (ついに); số đứng trước là của từ (3番線); đáp án in không furigana chỉ dùng
   khi chữ đó có một cách đọc trong sách (気味 きみ/ぎみ).
3. Nghĩa thì luật không tự biết: người duyệt ghi quyết định vào
   `scripts/example-review.json` (`use` là câu khác trong kho, hoặc `null`).
   Bộ dựng dừng với lỗi nếu quyết định trỏ sai từ hoặc câu không còn.
4. Furigana sai sửa ở dữ liệu gốc (`data/book`, `data/content`), rồi dựng lại
   `jp-readings.json`, hai file ví dụ, `near-miss-index.json` và
   `js/review-migrations.js`. Chữ người học nhìn thấy không đổi, trừ hai chỗ dữ liệu chép
   sai sách: 守らざるをえない (thiếu ら) và 体がもたない (chép thành 体を).
5. So 3.217 cách đọc của từ đầu mục với bộ phân tích tiếng Nhật của Windows, xem trang
   sách cho chỗ lệch: 12 mục chép sai (水気 みずけ, 全般 ぜんぱん, 生存 せいぞん, 毛皮 けがわ,
   大皿 おおざら, 小皿 こざら, 革製 かわせい, 県境 けんざかい, 日独 にちどく, 体がもたない, 疑った,
   以外に方法). 極 "very/extremely" đọc ごく (trang 103), không phải きわめる. Thẻ ôn của các
   mục này giữ nguyên nhờ `cardIdentity`.
6. Ghép với 256 câu viết tay của v112: câu viết tay chỉ lấp ô trống, kể cả ô v113 vừa
   bỏ câu sai. Bốn câu của v112 được sửa (hai câu chép theo cách đọc sai ở trên, hai câu
   nghĩa chưa ổn: thêm ghế thì hội trường rộng ra, và quán giảm vé vào cửa), viết thêm 34
   câu cho ô vừa trống. Tổng 290 câu.

Kết quả: từ vựng 567/1.478 (v112: 566), từ ghép Hán tự 785/2.107 (v112: 823, 38 câu sai
bị bỏ), gợi ý gần đúng 176/3.703 (v112: 211). Từ không có câu ví dụ hiển thị như trước
v109, không báo lỗi.

### A3. Gợi ý "Gần đúng"

- Hai từ chỉ "gần" khi còn chung ít nhất một chữ Hán, hoặc đọc giống nhau.
  段/札, 甘い/辛い không còn gợi ý; 億/奥 thành "đọc giống nhau".
- 今日 có hai cách đọc nên không đoán khi thiếu furigana. Năm nghĩa tiếng Việt
  sai hoặc dễ hiểu nhầm được sửa (余裕, 防虫剤, 首脳, 発売, 発行).
- Phương án dài quá 20 ký tự là cả câu, không đem so như một từ.
- Nghiệm thu: không gợi ý nào in cách đọc trái với giải thích ngay bên dưới.

### A4. Kết quả câu thi thử chế độ Luyện

- Chỉ dòng "Đúng/Sai" mang màu và in đậm; giải thích dùng chữ thường, màu chữ chính.

### A5. Đọc tính giờ

- Dưới 15 giây hoặc trên 1.500 ký tự/phút: báo "có vẻ bấm nhầm nên chưa tính tốc
  độ" và mời đọc lại. Không lưu gì, như v110.

### A6. Trang lỗi tự hồi phục

- Khi một trang không mở được vì mất mạng, app nghe sự kiện `online`, hỏi máy chủ
  một lần bằng `HEAD` (không qua cache), rồi tải lại trang **một lần**. Vẫn lỗi
  thì dừng, nút "Thử lại" còn đó. Không tải lại khi đang làm bài, đang gõ, đang
  nghe hay ở chế độ xem thử.
- `offline.html` và lần khởi động hỏi mạng bằng `HEAD` để service worker không trả
  lời thay máy chủ.
- `offline.html` ít khi hiện là đúng thiết kế v110: có `index.html` trong cache
  thì mở app.
- `scripts/bump-version.mjs` đóng dấu `?v=N` cho cả `offline.html`. Trước đây bỏ sót, nên từ
  v112 trang này gọi file của v111, không có trong cache: nút "Thử lại" không làm gì và
  trang mất kiểu chữ.

### A7. "Tôi chưa chắc" theo tài khoản

- Cờ `guessed` đi cùng dữ liệu FSRS đã đồng bộ sẵn (không đổi schema). Máy khác
  thấy "Đúng nhưng chưa chắc" và ưu tiên ôn như máy gốc.
- Bản ghi cũ không có cờ vẫn đọc được; app bản cũ bỏ qua cờ.
- Cách chấm giữ nguyên (Hard).

### A8. Trò chuyện bằng giọng

- **Lỗi nặng tìm thấy khi kiểm lại:** token Live của `mint-live-token` có
  `bidiGenerateContentSetup` nhưng không có `fieldMask`, nên Google bỏ qua toàn bộ
  thiết lập app gửi khi mở cuộc gọi: chủ đề, sửa lỗi, luật chỉ nói tiếng Nhật, độ
  nhạy micro. Đã xác nhận trên Live API thật. Token nay gửi
  `fieldMask: 'model,generationConfig,tools'`: máy chủ vẫn khoá model, định dạng trả
  lời và cấm công cụ; phần còn lại theo app. Lời dặn AI vẫn do app gửi như trước, nên người
  đã đăng nhập có thể tự đổi; giới hạn vẫn là đăng nhập, quota AI, 10 token mỗi 5 phút, mỗi
  token dùng một lần và hết hạn sau 15 phút. **Cần deploy lại `mint-live-token`.**
- Ngưỡng micro tự chỉnh theo tiếng ồn nền: thấp nhất 0,012, cao nhất vẫn 0,035
  (thay luật "không nâng/hạ 0,035" của V106). Khi AI đang nói và 0,5 giây sau đó
  dùng 0,035 để không bắt tiếng loa. Tiếng dưới 0,035 vẫn được gửi cho AI nghe, nhưng chỉ
  tính là người học đang nói khi kéo dài từ 0,25 giây và không bao giờ tắt tiếng AI, nên
  tiếng ho hay tivi không cắt mất đầu câu trả lời. Vạch trên thanh mức micro chỉ đúng ngưỡng đang
  dùng; trước đây CSP chặn `style="…"` trong HTML nên vạch chưa bao giờ đúng chỗ.
- Nghe không rõ thì gia sư nói 「すみません、もう一度言ってください。」, không im lặng.
- Lời cho người học không còn tên nhà cung cấp, model hay giao thức; khi cuộc gọi
  không mở được thì nói việc cần làm, lý do kỹ thuật ghi ở console.
- Chưa kiểm được trên micro thật: xem `docs/DEVICE_VERIFICATION.md`.

## B — Nâng cấp

### B2. Ôn tập khi không có câu đến hạn

- Người đã có lịch ôn thấy ngày ôn tới, số mục của ngày đó và nút "Luyện thêm"; lời
  cho người mới chỉ hiện khi chưa có mục nào trong lịch.
- Người chưa từng sai vẫn có thẻ "Luyện thêm" ở Sổ lỗi sai trống, để nút trên
  không dẫn vào trang cụt.

### B3. Thống kê nói một lời

- Ba kỹ năng chung một điểm Kiến thức ngôn ngữ thì con số viết một lần.
- "Câu khó · sai từ 8 lần" và "Mục cứng đầu (sai từ 4 lần, hoặc 3 lần và gần đây
  vẫn sai)" ghi rõ tiêu chí. Hai ngưỡng giữ nguyên theo V68.
- Bộ đếm phiên luyện giữ số câu đã hứa: `Câu 1/5 · còn 1 câu hỏi lại`, rồi `Hỏi lại`.
- Chuỗi ngày trong báo cáo tuần theo máy chủ như ô trên cùng (trước đây có lúc ô
  trên ghi 1 ngày, báo cáo tuần ghi 3 ngày).
- Các tỉ lệ khác nhau vì đo thứ khác nhau, v110 đã ghi nhãn; phần "Ước tính thế nào"
  thêm một dòng vì sao số ở Hôm nay thường cao hơn.

### B4. Bài nghe

- Nút tải từng track nằm trong một mục gấp dưới "Tải cả bài", theo thứ tự trong bài; tải
  cả bài xong thì từng track cập nhật theo.
- "Tải cả bài" chỉ bấm được khi phần xử lý đã tải xong (trước đây bấm sớm thì không có gì
  xảy ra).
- Tải lỗi hay máy hết chỗ thì báo bằng tiếng Việt, không còn "Failed to fetch".
- Mỗi câu lời thoại có mốc đầu, cuối đo từ audio (1.007 câu, 102 track), thay cho ước
  lượng theo độ dài dòng (lệch giữa 4,2 giây trên 30 lượt thoại). Highlight, "▶ nghe từ
  câu", lặp câu khi nói theo và nghe chép đều dùng mốc này.
  - `scripts/align-listening-lines.py`: hai mô hình Whisper chạy trên máy nghe từng track,
    lời nghe được khớp bằng kana với lời in, rồi đầu và cuối câu đặt vào khoảng lặng thật
    của âm thanh. Phần audio đọc mà sách không in (số câu, lời dẫn) được bỏ qua.
  - `data/book/listening.timings.json` giữ `d` (độ dài), `h` (dấu của lời thoại) và `t`
    (mốc từng câu): 28 KB còn 12 KB. Phần đoán theo khoảng lặng của v54 không còn cần nên
    đã xoá. Sửa lời thoại mà quên căn lại thì test báo lỗi.
  - Không có file này, hoặc audio dài khác, thì app ước lượng như cũ và ghi rõ là ước lượng.
  - Kiểm chứng: cắt từng câu theo mốc rồi cho máy nhận giọng đọc lại đoạn cắt. Trên cùng 83
    câu, cửa sổ phát cũ chỉ có 12 đoạn khớp lời từ 80%, mốc mới có 77. Trên 331 câu lấy đều
    (cứ ba câu lấy một), 305 khớp từ 80% và 325 từ 60%; phần còn lại chủ yếu do máy viết chữ
    khác. 130 câu kém chắc nhất cũng đã đọc lại.
  - Ba từ ngắn máy không nghe ra trong cả track (ví dụ của cd1/02, câu ⑤ của cd1/12, lựa
    chọn 1 của cd1/61) được đặt tay, sau khi cho máy nghe riêng từng đoạn âm. Câu nào sau này
    không nghe ra thì script in tên câu đó.
- Nghe chép không còn đòi gõ phần sách in thêm mà audio không nói: các lựa chọn hoặc giải
  nghĩa sau dấu ＊ (l1d5), dòng "質問1・質問2" (l2d6), ghi chú "（選択肢3）…" (l4d5). Trang bài
  vẫn hiện đủ. Điểm nghe chép cũ giữ nguyên (lưu theo số dòng); dấu "Nghe khó" cũ trên 6 câu
  đổi chữ vẫn ở Sổ lỗi sai, chỉ nút ở trang bài không còn sáng.
- 故郷 trong câu ② của l1d1 đọc こきょう như kana in cạnh và như audio (trước ghi ふるさと).
- **Chưa sửa:** nút tải audio không tải được trên trình duyệt thật vì GitHub không gửi
  header CORS. Xem "Chờ chủ dự án quyết".

### B5. Điện thoại

- Gia sư AI: mọi nút và ô chọn ngôn ngữ nằm trên một hàng; "Xóa hội thoại" và "Cài
  đặt" còn biểu tượng, có tên cho trình đọc màn hình và `title`. Câu hỏi trước khi
  xóa vẫn viết đủ chữ. Khi hỏi về một câu cụ thể thì giữ hai hàng như cũ.
- "Cài đặt" ở trang luyện nói nằm một dòng; chữ "Luyện nói" ở trang gia sư nằm giữa nút.
- Thú cưng ẩn khi nút "Câu tiếp theo" đang dính ở đáy; mở app từ trang luyện nói thì
  nó vẫn đậu đúng chỗ.

### B6. Đáp án tham khảo ngữ pháp (実戦問題)

- 29 câu đối chiếu lệch: giải độc lập hai lượt, so chữ với trang sách, sửa đáp án
  tham khảo sai và chữ gõ sai. Nhãn vẫn là "Đáp án tham khảo (chưa đối chiếu sách)":
  `answerSource` giữ `unverified` vì 別冊 ngữ pháp không có trong PDF.
- Bản rà soát nói 72/34/3 câu "không có đáp án" là hiểu nhầm: đó là câu sắp xếp,
  nhiều đáp án và câu viết, đáp án nằm ở `answerOrder`/`answerIndices`/`answerText`.

### B8. Tải lần đầu

- Đo lại với mạng 1,6 Mbps, máy chậm 4 lần: các module tải song song theo 5 tầng, không
  nối tiếp. Băng thông và CPU mới là giới hạn.
- `modulepreload` đã thử: lần vẽ đầu chậm thêm khoảng 1,5 giây, nội dung không sớm hơn.
  Không dùng.
- Tải phông chữ sau sự kiện `load` đã thử: nội dung sớm hơn khoảng 2 giây ở lần mở đầu,
  nhưng chữ đổi phông đúng lúc người học đang chạm, 8/40 lần chạy test tra từ bấm trượt
  (v111: 0/40). Không đưa vào.
- Phần giảm thật (so với v112, đã trừ code mới): JS của màn hình đầu −27 KB, cả vỏ app −20 KB (B9).

### B9. Dọn phần v108–v110 cắt để tiết kiệm byte

- Comment bị ép dòng/cắt dở, thụt lề sai và doc comment nhầm hàm được trả lại; CSS
  không còn ai dùng bị xoá.
- Giảm dung lượng thật: bảng chuyển lịch ôn đóng gói gọn (−16 KB), thư viện
  Supabase bỏ passkey và ví điện tử (−14 KB). Giữ phần quản trị của thư viện vì
  `signOut()` dùng tới nó.

### B11. Thiết bị thật

- `docs/DEVICE_VERIFICATION.md` có dòng cho v104–v113. Mọi ô vẫn "Chưa test" cho tới
  khi có người thử trên máy thật.

## Chờ chủ dự án quyết (không làm trong v113)

- Push, deploy v113.
- B1: chuỗi ngày theo múi giờ người học — cần migration, chuẩn bị riêng ở v114.
- B4a: tải audio để nghe khi mất mạng — cần một Vercel Function nhỏ chuyển tiếp file từ
  GitHub (tốn băng thông Vercel khi người học bấm tải), vì GitHub chặn CORS.
- A8: deploy lại `mint-live-token`.
- B7: 203 câu Nghe của đề thi thật chưa có giải thích trên production.
- A7: có chấm nặng hơn khi đoán đúng hay không.
- B6: quét 別冊 ngữ pháp, hoặc chấp nhận chấm theo đáp án tham khảo.

## Trạng thái lỗi và tương thích

- Bản ghi ôn, sổ lỗi và khoá FSRS cũ đọc được nguyên vẹn; `reviewFingerprint` tính
  trên chữ không furigana nên việc sửa furigana không làm lạc lịch ôn.
- Rollback: về v112 chỉ mất các sửa đổi này; cờ `guessed` trong cột `fsrs` được bản
  cũ bỏ qua.

## Tiêu chí nghiệm thu

1. Test mới của từng mục đỏ trước, xanh sau.
2. `npm run check`, `npm run test:coverage`, `npm run test:e2e` đạt.
3. Kiểm tra trực quan 360, 390, 768, 1440 px, sáng/tối, bàn phím, màn hình thấp.
4. Shell, CSS, first-screen JS không vượt ngân sách; shell và first-screen JS nhỏ hơn v112.
