# Kế hoạch sau v66 — N2 Study Journal

> Tài liệu kế hoạch, không phải cam kết lịch. Mỗi phiên bản dưới đây chỉ bắt đầu code khi spec riêng của nó (`docs/VNN_SPEC.md`) được viết và duyệt, test đỏ đã có, và điều kiện dữ liệu thật của nó (nếu có) đã đạt. Thứ tự có thể đổi khi dữ liệu thực địa nói khác — lý do đổi phải ghi vào `docs/BACKLOG.md`.

## Định hướng không đổi

- **Đối tượng ưu tiên hàng đầu: người học đã đăng nhập và đang học, trên cả PC lẫn điện thoại.** Mọi đề xuất dưới đây được chấm theo câu hỏi: "người đang học dở giáo trình, có FSRS/sổ lỗi/lượt thi thật, được gì ngay trong tuần này?"
- **Không đầu tư vào preview/người mới** ở giai đoạn này: không onboarding mới, không landing, không tối ưu chế độ xem thử ngoài việc không làm hỏng nó. Nếu một tính năng chỉ đẹp với tài khoản trống, nó xếp sau.
- **Bản quyền nội dung và khóa API không phải ưu tiên hiện tại** và không đưa vào backlog chủ động nếu chưa có yêu cầu mới của chủ dự án. (Vẫn giữ vệ sinh kỹ thuật sẵn có: không commit secret, AI không tự chạy tiêu quota — đó là quy tắc vận hành, không phải dự án riêng.)
- **Quy trình bắt buộc mỗi phiên bản** (theo `docs/BACKLOG.md`): spec chi tiết trước (mục tiêu, phạm vi/ngoài phạm vi, luồng PC/điện thoại, dữ liệu, lỗi, a11y, hiệu năng, tương thích ngược, tiêu chí nghiệm thu) → test đỏ trước khóa hành vi mới và hành vi cũ không được mất → code nhỏ nhất → `npm run check`, `npm run test:coverage`, `npm run test:e2e` (thêm DB test Postgres thật nếu chạm schema/Edge Function) → kiểm tra trực quan 360/390/768/1440px, sáng/tối, bàn phím/cảm ứng → bump version bằng script → ghi bằng chứng và rủi ro còn lại vào backlog.
- **Nghiêm cấm downgrade** nếu chưa có quyết định rõ ràng của chủ dự án: tính năng/dữ liệu học hiện có; độ đúng đáp án, lịch FSRS, sổ lỗi, điểm thi thử, đồng bộ đa thiết bị; offline, resume phiên/thi, chuyển tài khoản an toàn; ngân sách JS/CSS/app shell và độ trễ tương tác; accessibility (focus, screen reader, touch target ≥44px, reduced motion, không tràn ngang); tương thích dữ liệu cũ, service worker/cache, rollback được.
- **Đo cái đáng đo** (bài học từ `docs/MARKET_REFERENCES.md`): retention thật, hoàn thành phiên, quay lại sau nghỉ, lỗi lặp lại giảm hay không — không tối ưu chỉ cho streak hay thời gian trong app. Không hearts/league/guilt/FOMO. AI chỉ chạy khi người học chủ động bấm, trừ khi spec riêng chứng minh khác và được duyệt.

## Điểm xuất phát: giới hạn còn lại sau v66

Kế hoạch này bám vào những gì v61–v66 cố ý chưa làm hoặc chưa chứng minh được:

1. Giải thích v61 phần lớn là **suy ra xác định**; đọc/nghe ngoài neo duy nhất chỉ có locator, chưa có lập luận biên soạn. Độ phủ `explanation` trong `exam_content` production chưa biết.
2. **Chưa có bằng chứng thiết bị thật**: iOS OAuth standalone, CORS/quota/eviction audio, Safari/WebKit nói chung (CI là Chromium headless), LCP/INP/CLS thực địa, cập nhật service worker v60 → v66 trên máy người học thật.
3. FSRS chạy bằng tham số hiện hành; **chưa hiệu chỉnh bằng true retention** của chính người học. Readiness cố ý không nói "sẵn sàng" trên dữ liệu mỏng — và chưa có dữ liệu kết quả thật để biết nó đúng tới đâu.
4. Lỗi lặp lại đã được *nhìn thấy* (v63 guidance, sổ lỗi) nhưng chưa có **phiên sửa chuyên biệt** cho mục cứng đầu (leeches), chưa có **cram tách SRS**, chưa luyện **cặp dễ nhầm** một cách hệ thống.
5. Nghe đã có audio offline theo bài và transcript, nhưng **shadowing/speaking** chưa được chấm/phản hồi có cấu trúc; từ gặp trong bài đọc/nghe chưa **mine** thành thẻ giữ ngữ cảnh; dữ liệu học chưa **import/export** được.

## Lộ trình đề xuất

| Bản | Chủ đề | Phụ thuộc / cổng dữ liệu |
|---|---|---|
| v67 | Kiểm chứng thực địa + đo lường học tập tối thiểu | v61–v66 đã deploy; có thiết bị thật |
| v68 | Leech clinic — phiên sửa mục cứng đầu | Sổ lỗi/FSRS thật; không cần dữ liệu lớn |
| v69 | Cram tách SRS | v68 (dùng chung hàng mục khó) |
| v70 | Authored explanations cho đọc/nghe, theo tần suất sai | Số đo câu sai thật từ v67; quy trình duyệt nội dung |
| v71 | Confusable pairs — cặp dễ nhầm | Dữ liệu lựa chọn sai thật; danh sách cặp duyệt tay |
| v72 | Hiệu chỉnh readiness + SRS bằng true retention | **Cổng dữ liệu cứng** (xem dưới); có thể trượt |
| v73 | Shadowing/speaking có phản hồi | Kiểm chứng micro/Web Speech thiết bị thật ở v67 |
| v74 | Sentence mining giữ ngữ cảnh | Quyết định khóa thẻ/đồng bộ trong spec |
| v75 | Import/export dữ liệu học | Không; làm sớm hơn nếu người học yêu cầu |
| v76 | Hiệu năng thực địa vòng 2 + offline packs theo tuần | Số đo v67 + hành vi tải audio v65 thật |

Thứ tự này đặt *chứng minh bản đang chạy là đúng* (v67) trước *thêm vòng lặp học mới* (v68–v71), đặt việc cần dữ liệu tích lũy (v72) sau khi đã có thời gian tích lũy, và việc tốn công nội dung/kỹ thuật lớn (v70, v73, v74) ở nơi giá trị của chúng đo được thay vì đoán.

---

### v67 — Kiểm chứng thực địa và đo lường học tập tối thiểu

**Lý do.** Sáu phiên bản xanh trên Chromium headless với backend giả không phải bằng chứng trên iPhone/Android của người học. Mọi quyết định sau (calibration, authored explanations theo tần suất sai, offline packs) đều cần số thật mà hiện chưa có. Đây là phiên bản "trả nợ bằng chứng" trước khi xây tiếp.

**Phạm vi.**
- Ma trận thiết bị thật tối thiểu: một iPhone (Safari + PWA standalone), một Android tầm trung (Chrome + PWA), một PC. Kịch bản viết trước trong spec: cài PWA, đăng nhập Google trong standalone và quay lại app, cập nhật service worker từ bản cũ, học/ôn/thi offline rồi đồng bộ lại, tải/phát/xóa audio bài nghe (CORS, quota, eviction sau khi thiếu dung lượng), giọng tiếng Nhật TTS, micro, bàn phím ảo ở câu nhập liệu, chuyển tài khoản, resume phiên/thi sau khi hệ điều hành giết app.
- Đo hiệu năng thực địa: LCP/INP/CLS và thời gian tới tương tác đầu trên mạng di động thật cho dashboard, phiên học, bài học, thi thử; ghi số vào backlog làm baseline thực địa (bổ sung, không thay, ngân sách byte trong test).
- Truy vấn production (chỉ đọc, qua quy trình OPERATIONS): độ phủ `explanation/referenceNote` trong `exam_content` theo phần thi; phân bố câu sai theo kỹ năng/mondai từ dữ liệu đã có. Không thu thập dữ liệu cá nhân mới nếu dữ liệu hiện có trả lời được.
- Đo lường học tập tối thiểu *nếu* spec chứng minh dữ liệu hiện có không đủ: chỉ sự kiện tổng hợp phục vụ calibration (kết quả ôn theo khoảng, hoàn thành phiên), theo tài khoản đã đăng nhập, có ghi rõ trong spec là lưu gì, ở đâu, xóa thế nào. Không analytics bên thứ ba, không theo dõi hành vi ngoài học tập.
- Vá lỗi thiết bị thật tìm thấy, mỗi lỗi một test hồi quy khi tái hiện được trong test; lỗi chỉ tái hiện trên thiết bị thật thì ghi kịch bản kiểm chứng lại.

**Ngoài phạm vi.** Tính năng học mới; đổi luồng đăng nhập nếu thiết bị thật không chứng minh nó hỏng; redesign.

**Cổng đo lường / nghiệm thu.** Bảng ma trận thiết bị × kịch bản có kết quả thật (đạt/hỏng/chưa test được, không để trống); baseline LCP/INP/CLS thực địa ghi trong backlog; độ phủ explanation production có số; mọi lỗi chặn học (không đăng nhập được, mất tiến độ, không học offline được) đã vá hoặc có quyết định rõ của chủ dự án.

**Điều kiện dữ liệu thật.** v61–v66 đã merge + deploy (kể cả `exam-check`) và có ít nhất một tài khoản học thật trên mỗi loại thiết bị. Chưa deploy thì v67 chưa bắt đầu được phần thực địa.

### v68 — Leech clinic: phiên sửa mục cứng đầu

**Lý do.** Anki (leeches), WaniKani (Recent Mistakes/Extra Study), Bunpro (Ghost Reviews), Busuu (Mistake Repair), Memrise (Difficult Words) cùng chỉ một điểm: một nhóm nhỏ mục sai đi sai lại ăn phần lớn thời gian ôn, và ôn thường không sửa được chúng vì vấn đề là *hiểu nhầm hoặc nhầm với mục khác*, không phải thiếu lần lặp. v63 đã chỉ ra lỗi lặp lại; v68 cho nó một phiên sửa thật.

**Phạm vi.**
- Định nghĩa leech xác định, giải thích được trong spec (ví dụ ứng viên: sai ≥ N lần trong cửa sổ gần đây, hoặc lapses FSRS vượt ngưỡng, hoặc sai lại ngay sau khi vừa đúng) — ngưỡng chốt trong spec bằng phân bố dữ liệu thật từ v67, không bịa. Người học thấy vì sao mục vào clinic ("sai 4 lần trong 2 tuần"), không nhãn trừng phạt.
- Phiên clinic ngắn, chủ động bấm mới vào: xem lại kiến thức + giải thích v61, câu tương phản với lựa chọn từng chọn sai, một câu kiểm tra lại khác ngữ cảnh nếu dữ liệu có, và lựa chọn của người học: giữ lịch FSRS / hạ nhịp mục này / tạm gác (suspend có hạn) — mọi thay đổi lịch đều do người học chọn, hiện rõ hệ quả, đảo ngược được.
- Giới hạn nhân bản lỗi kiểu Bunpro ghost: clinic không tự sinh hàng đợi vô hạn; tối đa một số mục mỗi phiên, mục đã sửa phải "tốt nghiệp" bằng bằng chứng (đúng trong ôn thật sau đó), không phải bằng việc bấm xong clinic.
- Dashboard/pet chỉ gợi ý clinic khi có leech thật và tải ôn cho phép; không guilt, tắt gợi ý được.

**Ngoài phạm vi.** Đổi tham số FSRS toàn cục (v72); tự suspend không hỏi; AI sinh câu tương phản tự động (CTA gia sư hiện có vẫn là đường AI chủ động).

**Cổng đo lường.** Trước/sau trên dữ liệu thật: tỉ lệ leech sai lại trong ôn thật 2–4 tuần sau clinic so với trước; số leech đang mở theo thời gian; hoàn thành phiên clinic. Nếu không đo được cải thiện, spec phiên bản sau phải nói rõ giữ/sửa/bỏ — không giữ tính năng chỉ vì đã code.

**Điều kiện dữ liệu thật.** Không cần dữ liệu lớn: clinic có giá trị với từng người học có sổ lỗi thật. Nhưng ngưỡng leech phải kiểm tra trên phân bố thật (v67) để không rỗng với người học thường và không ngập với người học nặng.

### v69 — Cram tách SRS

**Lý do.** Bunpro Cram và WaniKani Extra Study tách luyện thêm khỏi lịch SRS chính thức: trước kỳ thi hoặc khi rảnh, người học muốn luyện nhiều mà không làm sai lịch nhớ, không bị phạt vì sai trong lúc luyện. Hiện tại zitiuzan chưa có chế độ này hoàn chỉnh; người học luyện thêm dễ vô tình bóp méo FSRS hoặc ngại luyện.

**Phạm vi.**
- Chế độ cram chủ động: chọn nguồn (kỹ năng/mondai yếu, leech v68, bài/tuần, câu đã đánh dấu v64, sổ lỗi), chọn độ dài phiên ngắn, phản hồi + giải thích v61 như thường.
- **Hợp đồng cứng: cram không ghi FSRS, không đổi lịch, không tính readiness, không phạt streak.** Kết quả cram chỉ lưu tổng hợp nhẹ nếu spec cần cho gợi ý (và nói rõ với người học), hoặc không lưu gì ngoài phiên. Test khóa hợp đồng này là test quan trọng nhất của phiên bản.
- Thứ tự trong cram thích ứng nhẹ trong phiên (câu sai quay lại cuối phiên một lần), không phải thuật toán SRS thứ hai.
- PC bàn phím đầy đủ; điện thoại phiên 3–5 phút dùng một tay, thoát giữa chừng không mất gì.

**Ngoài phạm vi.** Cram audio thi thử chạm luật nghe một lần; bảng xếp hạng cram; thông báo nhắc cram.

**Cổng đo lường.** Test chứng minh FSRS/sổ lỗi/readiness không đổi sau cram (cổng cứng, không phải số đo hành vi); người học thật có dùng lại cram lần hai không; cram không làm giảm hoàn thành phiên ôn chính thức.

**Điều kiện dữ liệu thật.** Không có cổng cứng; nguồn cram theo điểm yếu tốt hơn khi có dữ liệu v67–v68, nhưng cram theo bài/tuần chạy được ngay.

### v70 — Authored explanations cho đọc hiểu / nghe hiểu

**Lý do.** Khoảng trống nội dung lớn nhất của v61: locator chỉ nói "căn cứ ở đoạn này", trong khi kỹ năng đọc/nghe cần lập luận — vì sao đáp án đúng khớp đoạn văn, lựa chọn sai sai ở chi tiết nào (phủ định, chủ thể, thời gian, điều kiện). Duolingo/Busuu cho thấy giải thích ngắn ngay lúc sai là vòng lặp giá trị cao; nhưng biên soạn toàn bộ là việc lớn, nên làm **theo tần suất sai thật**, không theo thứ tự bài.

**Phạm vi.**
- Hàng đợi nội dung từ dữ liệu v67: câu đọc/nghe sai nhiều nhất + câu chỉ có locator, ưu tiên giao của hai tập. Mỗi giải thích authored: đáp án đúng vì sao (1–3 câu tiếng Việt), trích căn cứ ngắn tiếng Nhật, và khi khả thi, bẫy của lựa chọn sai phổ biến nhất.
- Quy trình soạn + duyệt ghi trong spec: ai/cái gì soạn nháp, kiểm tra chéo với đoạn văn/lời thoại và đáp án thế nào, tiêu chí loại bỏ. Nội dung không chắc thì giữ locator v61 — **không hạ chuẩn "không đoán" của v61 để tăng độ phủ**. Nếu dùng AI soạn nháp, đó là việc offline có duyệt, không phải AI chạy lúc học.
- Dữ liệu authored đi qua đúng hợp đồng v61 (nguồn `authored` thắng derived/locator), optional, không đổi đáp án/card identity; audit v66 mở rộng để đếm độ phủ authored theo kỹ năng và bắt markup hỏng trong giải thích mới.
- Đề thi thử: nếu v67 cho thấy `exam_content` thiếu explanation, spec quyết định riêng việc bổ sung cho đề (đường ghi production, duyệt, bí mật đáp án) — không mặc định gộp vào v70 nếu rủi ro vận hành lớn.

**Ngoài phạm vi.** Viết lại gloss toàn giáo trình; giải thích authored cho Hán tự/từ vựng/ngữ pháp nơi derived đã mạnh (chỉ vá điểm sai nhiều); tự động xuất bản nội dung chưa duyệt.

**Cổng đo lường.** Độ phủ authored trên câu đọc/nghe sai nhiều (không chỉ trên tổng số câu — tránh đẹp số mà sai chỗ); mẫu kiểm tra tay độ đúng giải thích; tỉ lệ bấm "Hỏi gia sư" sau câu sai đọc/nghe trước/sau (giảm là tín hiệu giải thích đủ, không phải mục tiêu ép).

**Điều kiện dữ liệu thật.** Cần phân bố câu sai thật từ v67; nếu dữ liệu sai quá mỏng, ưu tiên theo mondai khó đã biết + câu locator-only, và ghi rõ đó là ưu tiên thay thế.

### v71 — Confusable pairs: cặp dễ nhầm

**Lý do.** Một phần lỗi N2 là nhầm có hệ thống: Hán tự giống nhau, từ đồng âm/gần nghĩa, mẫu ngữ pháp gần nhau (〜わけだ/〜はずだ kiểu vậy), cách đọc on/kun. renshuu/Migaku/Bunpro đều khai thác quan hệ giữa mục kiến thức; zitiuzan hiện dạy từng mục riêng và chỉ gặp cặp nhầm một cách tình cờ trong lựa chọn trắc nghiệm.

**Phạm vi.**
- Nguồn cặp hai lớp: (1) cặp duyệt tay từ giáo trình (hình tự, âm, nghĩa, ngữ pháp gần), (2) cặp *cá nhân* suy ra từ lựa chọn sai thật của chính người học (chọn B khi đáp án A, lặp lại). Lớp 2 chỉ hiện khi bằng chứng đủ, nói rõ "bạn từng nhầm hai mục này".
- Thẻ tương phản ngắn: hai mục cạnh nhau, điểm khác quyết định, một ví dụ mỗi bên, một câu phân biệt. Xuất hiện trong clinic v68/cram v69 và từ giải thích v61 khi câu sai thuộc một cặp đã biết — không thêm một khu vực điều hướng mới nếu không cần.
- Không sinh cặp bằng độ giống chuỗi thuần túy rồi hiện như sự thật; ứng viên tự động phải qua duyệt hoặc bằng chứng lỗi thật.

**Ngoài phạm vi.** Đồ thị kiến thức toàn giáo trình; đổi lựa chọn trắc nghiệm của sách; AI tự sinh cặp lúc học.

**Cổng đo lường.** Tỉ lệ sai lại đúng cặp đó trong ôn thật sau khi học thẻ tương phản; số cặp cá nhân đủ bằng chứng trên người học thật (nếu gần như không ai đủ bằng chứng, lớp cá nhân thu nhỏ lại, giữ lớp duyệt tay).

**Điều kiện dữ liệu thật.** Lớp cá nhân cần lịch sử lựa chọn sai đủ dày — kiểm tra ở v67/v68 xem dữ liệu hiện có có lưu lựa chọn đã chọn đủ để suy ra không; nếu không, spec phải quyết định lưu thêm tối thiểu (và từ lúc đó mới tích lũy) thay vì hứa tính năng ngay.

### v72 — Hiệu chỉnh readiness và SRS bằng true retention

**Lý do.** Anki đo true retention và hiệu chỉnh FSRS; WaniKani/Bunpro cho forecast/mastery đáng tin vì dựa trên lịch sử thật. Readiness của zitiuzan hiện cố ý thận trọng trên dữ liệu mỏng — đúng, nhưng chưa biết nó lệch bao nhiêu. Đây là phiên bản giá trị cao nhất về độ tin cậy và cũng dễ làm hại nhất nếu làm trên dữ liệu ít: **hiệu chỉnh sai còn tệ hơn không hiệu chỉnh**.

**Phạm vi (chỉ khi qua cổng dữ liệu).**
- Đo trước, đổi sau: báo cáo true retention theo kỹ năng/khoảng ôn so với retention mục tiêu; readiness dự báo so với kết quả thi thử Thi thật sau đó (và kết quả JLPT thật nếu người học tự khai — tùy chọn, không ép).
- Thay đổi nhỏ nhất mà số liệu biện minh được: có thể chỉ là hiệu chỉnh hiển thị readiness (khoảng tin cậy, "chưa đủ dữ liệu" chính xác hơn), hoặc tham số FSRS theo kỹ năng, hoặc giới hạn bài mới khi tải ôn dự báo cao. Spec phải nêu giả thuyết và cách bác bỏ nó trước khi code.
- Mọi đổi lịch có đường lùi: tham số cũ giữ được, không viết lại lịch sử ôn, người học không bị dồn một núi mục đến hạn sau cập nhật (giới hạn thay đổi mỗi ngày trong spec).
- Minh bạch với người học: mastery/forecast nói bằng ngôn ngữ thường, không phơi toàn bộ thông số thuật toán, không hứa điểm thi.

**Ngoài phạm vi.** Cá nhân hóa tham số từng người học khi dữ liệu từng người còn mỏng; tối ưu retention bằng cách tăng tải ôn vô hạn; dùng streak/thời gian trong app làm mục tiêu.

**Cổng đo lường.** Báo cáo calibration trước/sau trên cùng định nghĩa; tải ôn hằng ngày không tăng ngoài giới hạn spec; hoàn thành phiên và quay lại sau nghỉ không giảm. Nếu số liệu không biện minh được thay đổi nào, kết quả hợp lệ của v72 là "đã đo, giữ nguyên, ghi lý do" cộng hiển thị độ tin cậy trung thực hơn.

**Điều kiện dữ liệu thật (cổng cứng, chốt số trong spec bằng dữ liệu v67).** Tối thiểu phải có: đủ lượt ôn thật trải nhiều khoảng ôn (không chỉ khoảng ngắn), đủ người học hoặc đủ sâu lịch sử của nhóm người học chính để khoảng tin cậy có nghĩa, và đủ lượt Thi thật sạch để đối chiếu readiness. Chưa đạt thì v72 **trượt xuống sau** v73/v74 và backlog ghi số còn thiếu — không hạ cổng cho kịp lịch.

### v73 — Shadowing / speaking có phản hồi

**Lý do.** Migaku (shadowing), Busuu (listen-and-repeat), LingoDeer (audio bản ngữ) cho thấy nghe chủ động nói theo là vòng lặp còn thiếu: zitiuzan có audio CD, transcript, dictation và gia sư voice, nhưng chưa có phiên shadowing ngắn có cấu trúc và phản hồi cụ thể. JLPT không thi nói, nên giá trị phải chứng minh qua nghe hiểu/ghi nhớ, không hứa "nói trôi chảy".

**Phạm vi.**
- Phiên shadowing ngắn từ track bài nghe đã có (kể cả bản tải offline v65): đoạn ngắn theo câu transcript, tốc độ chậm/bình thường, lặp đoạn khó, ẩn/hiện transcript theo lớp.
- Phản hồi ở mức chứng minh được: bắt đầu bằng tự đánh giá có hướng dẫn + ghi âm nghe lại của chính người học (lưu local, xóa được, không tải lên nếu không cần); nhận dạng giọng nói chấm tự động chỉ vào khi spec chứng minh độ tin cậy trên thiết bị thật của người học Việt nói tiếng Nhật — chấm sai gây nản tệ hơn không chấm.
- Gia sư voice hiện có là đường sâu hơn do người học bấm; shadowing không tự gọi AI.
- Quyền riêng tư micro rõ ràng: chỉ xin quyền khi bấm, trạng thái ghi âm nhìn thấy được, không ghi nền.

**Ngoài phạm vi.** Chấm phát âm từng âm vị; hội thoại tự do mới; tải ghi âm lên máy chủ mặc định; TTS trả phí.

**Cổng đo lường.** Hoàn thành phiên shadowing và dùng lại; dictation/nghe hiểu của bài đã shadow so với bài tương tự chưa shadow (quan sát, không khẳng định nhân quả quá mức); lỗi micro/Web Speech theo thiết bị.

**Điều kiện dữ liệu thật.** v67 phải xác nhận micro, phát audio và ghi âm chạy trên iPhone/Android thật trong PWA; Safari standalone là rủi ro lớn nhất và có thể buộc thu hẹp phạm vi (ví dụ chỉ trình duyệt thường) — quyết định đó ghi trong spec, không phát hiện lúc code.

### v74 — Sentence mining giữ ngữ cảnh

**Lý do.** Migaku mạnh ở chạm từ trong ngữ cảnh và thẻ giữ câu gốc/audio. Người học zitiuzan gặp từ/câu đáng nhớ trong bài đọc/nghe và gia sư, nhưng đường từ "gặp" tới "vào lịch ôn với ngữ cảnh" còn đứt; thẻ tách khỏi ngữ cảnh nhớ kém hơn và dễ trùng thẻ giáo trình.

**Phạm vi.**
- Từ bài đọc/nghe (và bề mặt spec chọn): chạm chọn từ/câu, xem nghĩa/cách đọc đã có, một cú bấm đưa vào ôn với câu gốc, nguồn bài, audio đoạn nếu có.
- **Quyết định khó nằm trong spec, trước code:** khóa thẻ mined so với `cardIdentity` giáo trình (trùng mục thì gắn ngữ cảnh vào thẻ cũ hay thẻ riêng?), đồng bộ đa thiết bị, giới hạn số lượng/kích thước, xóa và hoàn tác, hành vi khi bài nguồn đổi nội dung. Đây là phiên bản chạm dữ liệu học sâu nhất sau v66 — có thể cần migration, và nếu cần thì đủ quy trình OPERATIONS: DB test Postgres thật, thứ tự deploy, rollback kiểm chứng.
- Furigana theo từ chưa biết (bài học Migaku) chỉ vào nếu spec chứng minh rẻ và đúng; không mặc định gộp.

**Ngoài phạm vi.** Mining từ web/video ngoài app; nhập thẻ Anki (v75 quyết định riêng); AI tự chọn câu đáng mine.

**Cổng đo lường.** Thẻ mined được ôn thật và retention của chúng so với thẻ giáo trình; tỉ lệ trùng/bị xóa sớm (tín hiệu mine nhầm); đồng bộ hai thiết bị không nhân đôi thẻ (cổng cứng test).

**Điều kiện dữ liệu thật.** Không cần dữ liệu lớn, nhưng cần bằng chứng người học thật có nhu cầu (bấm tra cứu trong bài, hỏi gia sư về câu) từ v67 để chọn bề mặt đầu tiên đúng chỗ.

### v75 — Import/export dữ liệu học

**Lý do.** Niềm tin và quyền sở hữu: người học đã đầu tư hàng tháng FSRS/sổ lỗi/lượt thi phải lấy dữ liệu của mình ra được, và khôi phục được. Cũng là bảo hiểm vận hành cho mọi phiên bản chạm dữ liệu sau này. Quizlet/Anki đều coi dữ liệu của người học là của người học.

**Phạm vi.**
- Export một cú bấm: tiến độ, FSRS, sổ lỗi, lượt thi, cài đặt, thẻ mined (nếu v74 đã có) — JSON có version schema rõ ràng, kèm bản đọc được (CSV/Markdown) cho phần hợp lý. Export chạy được trên điện thoại (chia sẻ/lưu file) lẫn PC.
- Import khôi phục của chính định dạng export: kiểm tra schema/version, xem trước sẽ ghi đè/gộp gì, sao lưu trạng thái hiện tại trước khi áp, hoàn tác được. Gộp theo cùng quy tắc đồng bộ hiện hành, không phát minh quy tắc thứ hai.
- Test vòng tròn export → tài khoản sạch → import → dữ liệu khớp là cổng cứng.

**Ngoài phạm vi.** Nhập deck Anki/Quizlet tùy ý (chỉ xét khi có nhu cầu thật và spec riêng); export nội dung sách/đề thi; chia sẻ dữ liệu giữa tài khoản.

**Cổng đo lường.** Test vòng tròn và test file hỏng/file cũ version; một lần khôi phục thật trên tài khoản thử với dữ liệu thật đã ẩn danh.

**Điều kiện dữ liệu thật.** Không có. Nếu người học thật yêu cầu hoặc trước một migration rủi ro (v74), kéo v75 lên trước — export trước migration là thứ tự an toàn hơn.

### v76 — Hiệu năng thực địa vòng 2 và offline packs theo tuần

**Lý do.** v62 giảm byte và v67 đo thực địa; v76 dùng số đo thật đó để sửa đúng chỗ đau (route chậm nhất trên máy thật, không phải chỗ dễ tối ưu), và nâng offline từ "từng track/từng module" lên gói có chủ đích như Busuu/Quizlet: người học biết mình đã tải gì, bao nhiêu MB, và học được gì trên máy bay.

**Phạm vi.**
- Tối ưu theo bằng chứng v67: route/tương tác INP xấu nhất, ảnh/module nặng nhất trên đường học chính, bộ nhớ trên Android tầm trung. Ngân sách test siết lại theo mức đạt được, không nới.
- Offline pack theo tuần/bài đang học: nội dung bài + audio + dữ liệu cần cho phiên học/ôn của tuần đó, một cú bấm, hiện dung lượng trước khi tải, trạng thái/phiên bản/xóa được, cảnh báo Wi-Fi, không tự tải qua mạng di động. Tôn trọng quota/eviction đã học ở v67 (kiểm tra lại trạng thái thật thay vì tin cờ đã lưu).
- Resume đúng phiên sau khi hệ điều hành giết app là tiêu chí nghiệm thu, không phải hy vọng.

**Ngoài phạm vi.** Viết lại framework/build step; precache toàn bộ sách mặc định; tải audio thi thử chạm luật thi.

**Cổng đo lường.** LCP/INP/CLS thực địa trước/sau trên cùng thiết bị/mạng như v67; tỉ lệ phiên học offline hoàn thành và đồng bộ lại sạch; dung lượng pack thật so với số đã hứa trên UI.

**Điều kiện dữ liệu thật.** Cần baseline v67 và hành vi tải audio v65 thật (người học có tải không, quota có cắn không). Nếu v67 cho thấy hiệu năng thực địa đã tốt, v76 thu nhỏ thành offline packs — hoặc ngược lại.

## Những việc cố ý không làm

- Onboarding/landing/preview mới, cơ chế giữ chân bằng guilt/hearts/league, thông báo đẩy gây áp lực.
- Dự án bản quyền/API key chủ động (không phải ưu tiên hiện tại; vệ sinh secret và quota AI hiện hành vẫn giữ).
- Viết lại app bằng framework, tìm kiếm ngữ nghĩa/AI, chấm phát âm âm vị, cá nhân hóa FSRS từng người trên dữ liệu mỏng, AI tự chạy sau mỗi câu sai.
- Bất kỳ tính năng nào không nêu được cổng đo lường hoặc không rollback được mà không mất dữ liệu học.

## Cách dùng kế hoạch này

1. Trước mỗi phiên bản: kiểm tra điều kiện dữ liệu thật của nó; chưa đạt thì trượt nó xuống và ghi lý do vào backlog, không hạ cổng.
2. Spec riêng được duyệt rồi mới code; kế hoạch này không thay spec.
3. Sau mỗi phiên bản: ghi bằng chứng (test, trực quan, số đo hành vi nếu có), phần chưa kiểm chứng, và cập nhật kế hoạch này nếu dữ liệu làm đổi thứ tự.
4. Nếu một phiên bản không chứng minh được giá trị sau khi đo, lựa chọn hợp lệ là thu nhỏ hoặc bỏ — giữ sản phẩm nhẹ và đáng tin quan trọng hơn giữ mọi tính năng đã code.
