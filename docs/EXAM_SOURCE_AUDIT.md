# Đối chiếu đề N2

**Trạng thái hiện tại:** từ ngày 23/12/2026 cả 31 đề trên production khớp với đề in và bảng đáp án in. Chi tiết ở mục "Bản sửa thứ hai" cuối tài liệu. Phần còn lại ghi lại lần đối chiếu đầu, ngày 14–15/12/2026, và các con số của lần đó.

**Đã áp dụng cho Supabase ngày 23/12/2026, chủ dự án duyệt.** 12/12 đề mang đáp án đã sửa, 19 đề còn lại và mọi bảng dữ liệu người học không đổi. Bản trước khi sửa giữ trên máy: `data/exams/20261223_exam_keys_before_fix.private.sql`. Sau khi áp dụng, 31/31 đề nộp và chấm được; đề 2012-07 và 2018-12 trước đó bị từ chối vì trùng số câu, giờ chọn, xem đáp án và nộp đúng từng câu.

**Lần đối chiếu này bỏ sót một nguồn.** Mục "Bổ sung ngày 23/12" ở cuối tài liệu ghi kết quả so với bảng đáp án in của cả 31 đề. Các câu nói "không có tài liệu tương ứng", "còn cần rà lại" và "chặn do thiếu lựa chọn" dưới đây đã lỗi thời.

Đã đọc 31 đề qua REST GET. Lần đọc lại ngày 15/12 trả HTTP 200. So sánh cấu trúc JSON đầy đủ với 22 bản trước sửa và 9 bản còn lại cho kết quả khớp 31/31. Các bản trong kho lưu trữ của chủ dự án là nguồn đối chiếu, chưa xác thực là khóa chính thức của JLPT.

## Kết quả

Đã đối chiếu 2.225/3.199 câu. Trong đó 2.130 câu giữ nguyên theo nguồn, 94 chỉ số đáp án thay đổi trên 12 đề và 1 câu giữ nguyên dù có mâu thuẫn. Còn 974 câu chưa đối chiếu, gồm 72 câu trong các đề có tài liệu và 902 câu thuộc 9 kỳ từ 2021-12 không có tài liệu tương ứng. Số câu lưu trong đề có thể khác số câu chấm được.

| Kỳ | Số câu | Đối chiếu | Đổi khóa | Trùng lựa chọn | Nhập toàn đề |
|---|---:|---:|---:|---:|---|
| 2010-07 | 107 | 107 | 1 | 0 | Qua kiểm tra cấu trúc |
| 2010-12 | 106 | 103 | 21 | 0 | Qua kiểm tra cấu trúc |
| 2011-07 | 105 | 102 | 0 | 0 | Qua kiểm tra cấu trúc |
| 2011-12 | 104 | 102 | 2 | 3 | Qua kiểm tra cấu trúc |
| 2012-07 | 106 | 106 | 1 | 2 | Qua kiểm tra cấu trúc |
| 2012-12 | 105 | 102 | 4 | 2 | Chặn do thiếu lựa chọn |
| 2013-07 | 105 | 102 | 0 | 2 | Qua kiểm tra cấu trúc |
| 2013-12 | 105 | 103 | 2 | 1 | Qua kiểm tra cấu trúc |
| 2014-07 | 105 | 103 | 0 | 0 | Qua kiểm tra cấu trúc |
| 2014-12 | 106 | 103 | 0 | 0 | Qua kiểm tra cấu trúc |
| 2015-07 | 106 | 103 | 0 | 0 | Qua kiểm tra cấu trúc |
| 2015-12 | 104 | 103 | 0 | 0 | Qua kiểm tra cấu trúc |
| 2016-07 | 104 | 103 | 2 | 0 | Qua kiểm tra cấu trúc |
| 2016-12 | 106 | 103 | 0 | 1 | Chặn do thiếu lựa chọn |
| 2017-07 | 106 | 103 | 0 | 0 | Qua kiểm tra cấu trúc |
| 2017-12 | 106 | 103 | 1 | 2 | Qua kiểm tra cấu trúc |
| 2018-07 | 104 | 101 | 0 | 0 | Qua kiểm tra cấu trúc |
| 2018-12 | 103 | 103 | 2 | 0 | Qua kiểm tra cấu trúc |
| 2019-07 | 102 | 99 | 2 | 0 | Qua kiểm tra cấu trúc |
| 2019-12 | 102 | 102 | 0 | 0 | Qua kiểm tra cấu trúc |
| 2020-12 | 99 | 92 | 26 | 0 | Qua kiểm tra cấu trúc |
| 2021-07 | 101 | 77 | 30 | 0 | Qua kiểm tra cấu trúc |
| 2021-12 | 101 | 0 | 0 | 0 | Qua kiểm tra cấu trúc |
| 2022-07 | 101 | 0 | 0 | 1 | Qua kiểm tra cấu trúc |
| 2022-12 | 103 | 0 | 0 | 0 | Qua kiểm tra cấu trúc |
| 2023-07 | 101 | 0 | 0 | 1 | Qua kiểm tra cấu trúc |
| 2023-12 | 105 | 0 | 0 | 0 | Chặn do thiếu lựa chọn |
| 2024-07 | 100 | 0 | 0 | 0 | Qua kiểm tra cấu trúc |
| 2024-12 | 94 | 0 | 0 | 0 | Chặn do thiếu lựa chọn |
| 2025-07 | 95 | 0 | 0 | 1 | Qua kiểm tra cấu trúc |
| 2025-12 | 102 | 0 | 0 | 0 | Qua kiểm tra cấu trúc |

## Cách đối chiếu và ngoại lệ

- Đọc bảng trong Word tháng 7/2010 và ảnh nhúng trong Word tháng 12/2010. Đối chiếu câu 9 với bản đề để sửa một lựa chọn bị trùng. Riêng câu 63 tháng 12/2010, bảng và lời giải khác nhau. Giữ nguyên theo đoạn đọc và trang 10 của bản phân tích, chưa coi là thống nhất.
- Đọc trực quan bảng đáp án trang đầu 18 PDF giai đoạn 2011–2019, so theo phần và vị trí. Đối chiếu cả lời giải cho câu 40 và 47 tháng 12/2013, đồng bộ nhãn giải thích. Hai câu tháng 7/2019 được sửa ở phần ngữ pháp.
- Nghe 問題5 tháng 7/2012 và tháng 12/2018 có hai câu cùng mã. Tách số câu con và đặt lại thứ tự tháng 12/2018 theo bản chép lời. Không dùng số thứ tự ảo riêng phía trình duyệt. Các nhóm câu ghép chưa xác định được ánh xạ vẫn để mở.
- Đọc bản phân tích bốn trang tháng 12/2020 và bốn ảnh tháng 7/2021. Loại câu sắp xếp 43–47 tháng 12/2020, câu 43 và phần đọc tháng 7/2021 khỏi số đã đối chiếu khi chưa đủ căn cứ.
- Đếm trùng bằng so sánh nguyên văn các lựa chọn trong cùng một câu. Còn 16 câu cần rà lại trên 10 đề. Bốn đề có một chỉ số vượt phạm vi lựa chọn ở Nghe 問題5. Bộ nhập dữ liệu từ chối nhập lại toàn bộ bốn đề này. Riêng bản sửa có điều kiện cho tháng 12/2012 chỉ chạm các trường đã đối chiếu. Không suy ra lựa chọn còn thiếu.
- Mỗi đề dùng bộ ba mã phần, nhóm và số câu. Kiểm tra cả 31 bản riêng sau sửa không còn trùng mã. Mã băm trong `scripts/lib/exam-import.mjs` bao phủ toàn bộ thứ tự, lựa chọn và chỉ số đáp án, từ v92 của cả 31 bản. Thay đổi về sau cần đối chiếu lại với nguồn.

## Kiểm tra bản sửa riêng

Kho Git công khai không chứa JSON đề, ảnh nguồn hay SQL đáp án. Tệp giữ trên máy là `data/exams/20261214090000_audited_exam_keys.private.sql`, SHA-256 `7bb609069241d51b09e78ccd2c6c7da19208fb9d95f7fe9be22180c1031a1331`. Không dùng lệnh nhập hàng loạt vào production.

1. Dùng PostgreSQL tạm riêng biệt. Lần kiểm tra này dùng PGlite 0.6.3 ngoài phụ thuộc dự án. Tạo `exam_content(jlpt_level text, sitting text primary key, content jsonb, updated_at timestamptz)`. Chạy SQL khi bảng trống, xác nhận không lỗi.
2. Nạp 22 bản gốc N2 trước 2022 với thời gian cập nhật rỗng. Thêm trường thử vào bản 2021-07. Khối SQL báo dữ liệu thay đổi và không có dòng cập nhật nào. Xóa trường thử trong bản sao.
3. Chạy SQL trên bản sao đúng. So từng tài liệu bằng đẳng thức JSON với tệp riêng tương ứng. Khớp 22/22, 12 dòng cập nhật. Chạy lần hai, cả danh sách và thời điểm cập nhật giữ nguyên. Mỗi đề có kiểm tra MD5 của biểu diễn JSONB trước và sau. Không có câu lệnh cập nhật bài thi đã nộp hoặc hồ sơ học.
4. Sau khi chủ dự án cho phép áp dụng riêng trên máy chủ, so sánh lại dữ liệu thật và kiểm tra việc chọn, nộp và chấm hai đề từng trùng mã. Chỉ push Git không thực hiện bước này. (Đã làm ngày 23/12/2026.)

## Dấu vết nguồn

SHA-256 tính trên byte gốc. Có thể kiểm tra lại bằng `Get-FileHash -Algorithm SHA256 -LiteralPath <file>` tại thư mục dự án. Đối chiếu nội dung tiếng Nhật cần có tài liệu riêng nêu dưới đây.

| Tệp nguồn | SHA-256 |
|---|---|
| `N2/2010.07/2010年7月 N2真题答案.doc` | `4efe4a5e4010f0e1e0bbbda686a0bde0292fca6de47b0cb20cbe162838235c30` |
| `N2/2010.12/2010年12月 N2真题.doc` | `c86fa115a7a85b06fa852877e10782b513aac64198f98c1ff0169ee0404a878c` |
| `N2/2010.12/2010年12月 N2真题答案.doc` | `9266450905d1f5dbdf9237765386010fa11d805fd07d0c8d88f97cc6fbb2f5e5` |
| `N2/2010.12/词汇语法阅读/2010年12月N2真题解析.pdf` | `a8d621bb5f718c31f931d01be553b1b5a76bffdb16f9de98e720eb619ca79955` |
| `N2/2020/N2-2020.12真题解析（井上野先生）.pdf` | `cfb45654618c3d7c3b36ad742e5727131117066499378103d58375aa536ef080` |
| `N2/2021.7/答案解析1.jpg` | `f6cea04ee3665032390ac8ffe8b05cdc403bcfcc0282518dd1c9124bb1320568` |
| `N2/2021.7/答案解析2.jpg` | `bd2651b1c768d9e9f2f8d4df32434cd55ffbbc084c7ec5f3083b97e6f7dae92e` |
| `N2/2021.7/答案解析3.jpg` | `0b87086839ecd7e9dd307b734279d104269bd3965583298fd800eafb821776a2` |
| `N2/2021.7/答案解析4.jpg` | `2c2f17e8b1921ce9a92c93acf8dab3625bd98cb2a8cb1875302a3ddfc6b58e9d` |
| `N2/N2-2011-07/N2-2011-07-答案.pdf` | `66cb7a719509165016f746f539f3ec4f501fcd51b3be1448d8458cb4d1a02e8c` |
| `N2/N2-2011-12/N2-2011-12-答案.pdf` | `f47379b9b6de031b311ee6b4d1ee793d523e09c3306aecda78b9e544d91ac292` |
| `N2/N2-2012-07/N2-2012-07-答案.pdf` | `5da7cacb4f4320b8bf98820c595baae7dfb031c7e0fdc29a84aa3054e5d07b23` |
| `N2/N2-2012-12/N2-2012-12-答案.pdf` | `02ca62cd0a329c674b90ae38e9e07e8ee471da77c1726ec83ff2262919b62996` |
| `N2/N2-2013-07/N2-2013-07-答案.pdf` | `66bd1bfdc501bd9a830a4fae3b8b70e7618364472d80491644a8389b62cffa7e` |
| `N2/N2-2013-12/N2-2013-12-答案.pdf` | `7ee98a45f28f55638d0dc709399083e3f9a0efd3ade826dfb5f5a254984e70fb` |
| `N2/N2-2014-07/N2-2014-07-答案.pdf` | `784b08e34c4ed0df2719274ab511a0f9150a11f401e732da10957b5977f07eb5` |
| `N2/N2-2014-12/N2-2014-12-答案.pdf` | `c270bb85aa87ab80d34790f8f475b13a160fe3e0c29d522ec891fcc88c8a2fce` |
| `N2/N2-2015-07/N2-2015-07-答案.pdf` | `e838da02e6fe30062fdb1f00e9ab9659f891cf6455884a3321b0565583af335b` |
| `N2/N2-2015-12/N2-2015-12-答案.pdf` | `1bc3f4b91b0a940e8416c5a5c670733c076648ddbe893337155d220796ea7377` |
| `N2/N2-2016-07/N2-2016-07-答案.pdf` | `d4f027e3e08ed3fc2931ae8350ae7ef52a402e48d71e98ccfd6a1089585a4fc5` |
| `N2/N2-2016-12/N2-2016-12-答案.pdf` | `972fa0f44069093b799879290f621aa96df982ef6df956517d0a76b0ff728742` |
| `N2/N2-2017-07/N2-2017-07-答案.pdf` | `cd2632e033009aa560d3d538104cd0cf97b8ba12d4a1442c70673ea5d753d7c8` |
| `N2/N2-2017-12/N2-2017-12-答案.pdf` | `3d7a8a408e2c79704163bef4135b3b24e893f2ebf2f638afec028450b438c13e` |
| `N2/N2-2018-07/N2-2018-07-答案.pdf` | `bb812e77cd39f9ae124e87e7b0707db049ac9999d4788fa30f8c0c8d4339969b` |
| `N2/N2-2018-12/N2-2018-12-答案.pdf` | `9583468591710d01680df7db4aa11bbed811d27564fc52abeb4c4325f3abfd00` |
| `N2/N2-2019-07/N2-2019-07-答案.pdf` | `1e5184b35e16917fc9cb7a331a2f1392de365875dd1a33a29037ff9e1bdf5eff` |
| `N2/N2-2019-12/N2-2019-12 答案.PDF` | `d51f9dd20abe64116b39f7bf99622035c6441f4b6d4f2b8779cf57f3c8cd6e7f` |

<details>
<summary>SHA-256 của 31 tệp riêng sau bản sửa thứ hai</summary>

| Tệp trong data/exams | SHA-256 |
|---|---|
| n2-2010-07.json | `5b3f35e940b2bb20ce778a8f55cbfe5419bbb2adcdc2bab29efd90f33ca6482e` |
| n2-2010-12.json | `38e71e8af549585b3ca294099cb8c8e92c1e056cd3501212d0860795c1abe12f` |
| n2-2011-07.json | `de5781182724b609c7a4a3e1511687a2cf868f242737fab90ac596719452fe1e` |
| n2-2011-12.json | `b50d52fd7ed36d4fce2cb2480b2f82c0b504b550fe25164456d641dea8bf0e99` |
| n2-2012-07.json | `ccc223b051d10041af5477a1cd1d231ac0ea8385aa3fa8996ac154d7b1d5b5a2` |
| n2-2012-12.json | `5a5d64f2f99e238e88dfa9e460c5c7736748509e7d972cef29c5b9523e912e68` |
| n2-2013-07.json | `c3b1b35e78e17cb25564427899f959257570fd134572ba3d0f6a601236a983c5` |
| n2-2013-12.json | `d87c723da5b2d70bd114bb0ed5456d2e84edd5eabc661d4b336503f514330b22` |
| n2-2014-07.json | `0d1fdb577b54b0a19a6d68a789b0f386dea9620aaf88c1a38e10244ca967814d` |
| n2-2014-12.json | `9f935bc91db8c02232a5cdf038a6ff2fd3594929df73d315f2041976b13da4e4` |
| n2-2015-07.json | `e203c2a5a74c8874cb007b70e7c90e83ad397272c95b223a4082406ad3343c5e` |
| n2-2015-12.json | `f668d1bc00123c5b487176ff4341c28c99a583c9738ab490d06b7454946b9447` |
| n2-2016-07.json | `3be6f1256ed490a68b06638d59145fb13fd19b7258ad3df9bf65eda934391982` |
| n2-2016-12.json | `768e647fc5bdd68d85bd53dadc499689d8ce623085df62ff8156ceaa6bf4c90e` |
| n2-2017-07.json | `fa4e00639e0baa1a499b44b9305d1d99e04b90700ace2b405a525101bf9a568b` |
| n2-2017-12.json | `ae1ef2a0f52f02d66e384c77440c8e801581fef85f19b805354290f07e27abb2` |
| n2-2018-07.json | `c2116e4f34f59d14cf4e6ae1ddfb18131da03a999ae9828de9d18c45fc7dc02c` |
| n2-2018-12.json | `59f28be7146f57fb584060f25cea4af4c6c6c40056ccc5b913e97b2e85e22eae` |
| n2-2019-07.json | `f4871b0eef953e43126aaa6079e2a80a5b16fe37e0850a38bde40b0e25c15aa7` |
| n2-2019-12.json | `c52025cdb47a2edaeb53c04bc2dd65a38c85cd043e26c4ed79169dee181d0701` |
| n2-2020-12.json | `82c6a1ed290af895bede2f632e77f0f1b2cd87d0f255da97ccf7b5fad3085ac3` |
| n2-2021-07.json | `61d9d2b08a1a55942f960d46d108eb237d2d58d539c186318758992400d434d2` |
| n2-2021-12.json | `8e71353a356cb347675ea446be5658e6c19014a5a34207705a3884b45bd6d8c6` |
| n2-2022-07.json | `09294e231df9fb431ba646d5d83e72bad72ad650d776c969f8442f47124f44ec` |
| n2-2022-12.json | `eb2103abbea2e58aa628a58c159df7b74900753abba38d017426b36ba30ff9fb` |
| n2-2023-07.json | `8d7cbe7d6eb5dd30105b8e1184c00cd7d070f436f7538ba92e73443448bed52f` |
| n2-2023-12.json | `fbf2f3eeb5d99b6c43fd06ca2bc05dc26405e179e4f1568c41136c5d6ddf3ac1` |
| n2-2024-07.json | `9ac4afbfbc9353dcacf42cd4260b9b0b11ebf277bc35974c287c619054d89354` |
| n2-2024-12.json | `aa29610fef2130e0a7aeb2a30c7e3c9f3b290b1f9741aa61860651b479d7cd30` |
| n2-2025-07.json | `abdfa447768573b9c169c61685f3e297a946623c65c09561180571c57a6a0b5b` |
| n2-2025-12.json | `bebb7e32ff1a359c0f5300fa1c987d8c9887e2205d6396a12ac1b87fca937ef8` |

</details>

## Bổ sung ngày 23/12/2026

Trên máy còn một nguồn thứ hai mà lần đối chiếu trước không thấy: `tmp/dungmori-source/` (không đưa vào Git), gồm đề in, lời thoại và một bảng đáp án in cho cả 31 đề. Bảng có lớp chữ nên đọc được bằng máy theo vị trí ô: đáp án là chữ số nằm ngay dưới số câu. SHA-256 của bảng: `9b3706405e540129d4db2be89f505062e22199b7578b01b73a5d1e7067180ef8`.

- **22 đề tới 2021-07:** 2.240 câu so được (chưa tính Nghe 問題5 của các đề trước 2020-12), lệch 12. Bảy câu production đang sai: 2011-12 (câu 9 và 55), 2013-07 (câu 32), 2015-07 (câu 45), 2016-07 (câu 45 và 46), 2017-12 (câu 74). Năm câu còn lại production đúng: ba câu 問題8 có dấu ★ đặt ở ô khác bản in, hai câu chính bảng in nhầm (2019-07 câu 43, 2019-12 câu 46). Từng câu đều đã xem lại trên đề in và tự giải.
- **94 đáp án áp dụng ngày 23/12:** 92/93 câu đổi chỉ số khớp với bảng này. Câu còn lại là câu 49 của 2010-07, một trong ba câu khác vị trí ★.
- **Chín đề từ 2021-12 tới 2025-12:** 252/893 câu có đáp án sai. Lần nhập đề đọc số của "問題1, 2, 3…" thành đáp án của câu đầu, nên các đáp án sau đó dịch đi một câu; ở phần Nghe còn sinh thêm câu trống ở cuối phần.

## Bản sửa thứ hai, áp dụng ngày 23/12/2026

Chủ dự án duyệt áp dụng ngay khi soạn xong. Nguồn là đề in và bảng đáp án ở mục trên. Cả 31 đề được so từng chữ với lớp chữ của đề in, chỗ nghi ngờ thì xem ảnh trang. Mỗi chỗ khác nhau đều được đọc: theo đề in, hoặc giữ bản đang có khi chính đề in nhầm (312 chỗ).

**Đã sửa**

- Đáp án: 252 câu ở chín đề từ 2021-12 và 7 câu ở năm đề cũ hơn. Ngoài ra ba câu 問題2 (2010-07 câu 10, 2011-07 câu 6 và 8) có lựa chọn chép đảo chỗ nên người chọn đúng vẫn bị chấm sai, và bốn đề có câu ghép của Nghe 問題5 bị gộp hoặc thiếu lựa chọn.
- 問題9: đủ đoạn văn ở cả 31 đề, trước đó 27 đề chỉ có câu rời.
- Số câu: từ 3.199 thành 3.233. Thêm câu thiếu, bỏ câu trống ở cuối các phần Nghe của chín đề sau, đánh số lại theo đề in.
- 問題8: dấu ★ nằm đúng ô như đề in. Thứ tự ghép trong ghi chú có sẵn khớp 65/65 câu.
- Câu chữ: 837 lựa chọn, 559 câu hỏi và 282 đoạn văn thay đổi, gồm gạch chân từ được hỏi, bảng thông báo của 問題14 và số của chú thích.

**Đã kiểm tra trước khi áp dụng**

- Cả 3.233 đáp án so với bảng in: chỉ khác hai câu mà bảng in nhầm (2019-07 câu 43, 2019-12 câu 46).
- 31/31 đề qua kiểm tra cấu trúc của app; mã máy chủ đang chạy nhận bài nộp và chấm đúng cả 31 đề.
- Mở cả 31 đề trong trang thật ở khổ 390 px, 14 dạng của Luyện theo dạng và ba phần của phòng thi: đủ đoạn văn, đủ lựa chọn, không tràn ngang.
- Chạy SQL trên bảng tạm ở chính máy chủ: lần đầu 31/31 đề nhận bản mới, lần hai không đổi gì, một đề bị sửa khác thì cả khối dừng.

**Kết quả trên production:** 31/31 đề đúng bản đã kiểm, tám bảng dữ liệu người học không đổi, lúc áp dụng không có phiên thi nào đang mở. Các lần thi đã nộp giữ nguyên điểm. Quay lui đã thử trên bảng tạm: 31/31 đề về bản cũ.

| Tệp giữ trên máy | SHA-256 |
|---|---|
| `data/exams/20261223120000_exam_text_and_keys.private.sql` (bản sửa) | `a4d3a276bd8206ddd5f488fc012c3acd7c6553c91c597057d5dadb4d892dd63c` |
| `data/exams/20261223_exams_before_second_fix.private.sql` (trước khi sửa) | `5b51a52a1e57498c3718147125cf5c3b9b18856b64a332030aefdcd6c75b9a2e` |
