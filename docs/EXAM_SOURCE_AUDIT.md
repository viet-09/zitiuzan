# Đối chiếu đề N2 ngày 14–15/12/2026

**Đã áp dụng cho Supabase ngày 23/12/2026, chủ dự án duyệt.** 12/12 đề mang đáp án đã sửa, 19 đề còn lại và mọi bảng dữ liệu người học không đổi. Bản trước khi sửa giữ trên máy: `data/exams/20261223_exam_keys_before_fix.private.sql`. Sau khi áp dụng, 31/31 đề nộp và chấm được; đề 2012-07 và 2018-12 trước đó bị từ chối vì trùng số câu, giờ chọn, xem đáp án và nộp đúng từng câu.

**Lần đối chiếu này bỏ sót một nguồn.** Mục "Bổ sung ngày 23/12" ở cuối tài liệu ghi kết quả so với bảng đáp án in của cả 31 đề. Các câu nói "không có tài liệu tương ứng" dưới đây đã lỗi thời.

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
- Mỗi đề dùng bộ ba mã phần, nhóm và số câu. Kiểm tra cả 31 bản riêng sau sửa không còn trùng mã. Mã băm trong `scripts/lib/exam-import.mjs` bao phủ toàn bộ thứ tự, lựa chọn và chỉ số đáp án của 12 bản đã chỉnh. Thay đổi về sau cần đối chiếu lại với nguồn.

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
<summary>SHA-256 của 31 tệp riêng sau đối chiếu</summary>

| Tệp trong data/exams | SHA-256 |
|---|---|
| n2-2010-07.json | `54c89c943c2812848a1f98e8f4e6b9513ede848e3c575978e4a0b43fdeb931f9` |
| n2-2010-12.json | `3a24f1980b95cbfab418eb036c1b2ba44b654fcd1276655391cb4ca9e2a90dbc` |
| n2-2011-07.json | `15e0d0077b122a6a177df3db98a6ab0caa9390a4948c365aa4ed2103cf610043` |
| n2-2011-12.json | `f61178e9d8cde0a6cea700a964dfdbc07bafdd9e285ae8d9ee123c329ac729f0` |
| n2-2012-07.json | `2509a2388511b68a9ab29d54a369311a1f5df2d9d1d0820e25cc48d231014c65` |
| n2-2012-12.json | `868a21e0fd1ab8fd25a5680c0852e9ff911fefaaad067d722a82a775e2be1123` |
| n2-2013-07.json | `2d1ffe55f406b6ce34809597f55ba3983ccbd2ab2242a9b6e43be5b37c312cd9` |
| n2-2013-12.json | `6548e86cd826103178805d4043aeee74f1d326ef590b224238682cb8153592ab` |
| n2-2014-07.json | `31cc97c5ec19ba41f8e3f0aad29569a99d9dc4510bcdfbc91ab152e392ecf56e` |
| n2-2014-12.json | `92b0755e24fe3dfd5362fee83a8e7caed5ef7cf63bab2b5141e7b337c365e966` |
| n2-2015-07.json | `e11287c8721708e94d5c5c5300b46f21fe0db92344045d8509a56e95e9f3278c` |
| n2-2015-12.json | `a9c54e70575adf8f5585c661b94f8b151806bf54ed3295ad5df78c9695c15647` |
| n2-2016-07.json | `8521ea3a28b364a13db7b6df364216591ff1a51d8237f5fcb3e003d519e13c6a` |
| n2-2016-12.json | `5b3d1ab3385e6a628a98e68e7ee9188276beb2d613fa171528b3a90723de82d8` |
| n2-2017-07.json | `b677b5a9f27880c34ae62b358ae788578b410e20ae7eb80a2c09c936e5bac6a8` |
| n2-2017-12.json | `2900d02d68894b910241c29d084a210638b9d5bc823a972f5563dfd291af4586` |
| n2-2018-07.json | `aae6c8f96cf2be0a1d7f0cd1b6e5c7a280727158f94d6a181742b4a7f08a22a5` |
| n2-2018-12.json | `695a607fcc183913c84a9d5d1761421b62848ab5a7c891c3cc61a242ac53e757` |
| n2-2019-07.json | `093114fcbdfde1918f733ee1dbe8f6bf9a09167ada4b5c738d064e00d7218ac9` |
| n2-2019-12.json | `be04f3572dbc09112f2537c9c15d9d1bb826d8e27e34f09b5bb186a64dd4cbe9` |
| n2-2020-12.json | `2318d15ec821de72fe9da62c27b8af645500222e38851a5c10dbacdfdcc2201c` |
| n2-2021-07.json | `c20926948c60c7aba7f61c34905d1db07404c97e6b0e6ab2e2b4f061b95bc4b0` |
| n2-2021-12.json | `68d554cbf4e04e62c87990cd625a4ff8a0472b3bff57bb73a2920fb12f5905d3` |
| n2-2022-07.json | `c2624eed618f7c38f4ef1cf225c74efe2b799a9757e0a78349d73a1284901f01` |
| n2-2022-12.json | `36072953ca21831e3421b8696e0874490653dcee5adfc9bbb915860600b83a00` |
| n2-2023-07.json | `e9bbb0c48c913be11ce6ae0eef2b23675a8cbffee3d4dbb5e85bf899264493ce` |
| n2-2023-12.json | `69c106aa5b7131113f072b5938e32b7f269a7eec1211f83d42b900e7c5efd77b` |
| n2-2024-07.json | `e4ec3cd00302811adca7f938808e16159d58941f1b5a18c79174c3f2cd90b12c` |
| n2-2024-12.json | `187ccee0bfd06be3cd8f24445bede89e68075da556d89dd8dd217a1912d288d2` |
| n2-2025-07.json | `0777f40a2ace88cc6e403be17e77fd458c119dc055f61d576a9c71f284b7a4b1` |
| n2-2025-12.json | `2a17e654c96101f2df306a18567d1dda621d8e2a25c034f73a190aac00c06a58` |

</details>

## Bổ sung ngày 23/12/2026

Trên máy còn một nguồn thứ hai mà lần đối chiếu trước không thấy: `tmp/dungmori-source/` (không đưa vào Git), gồm đề in, lời thoại và một bảng đáp án in cho cả 31 đề. Bảng có lớp chữ nên đọc được bằng máy theo vị trí ô: đáp án là chữ số nằm ngay dưới số câu. SHA-256 của bảng: `9b3706405e540129d4db2be89f505062e22199b7578b01b73a5d1e7067180ef8`.

- **22 đề tới 2021-07:** 2.240 câu so được (chưa tính Nghe 問題5 của các đề trước 2020-12), lệch 12. Bảy câu production đang sai: 2011-12 (câu 9 và 55), 2013-07 (câu 32), 2015-07 (câu 45), 2016-07 (câu 45 và 46), 2017-12 (câu 74). Năm câu còn lại production đúng: ba câu 問題8 có dấu ★ đặt ở ô khác bản in, hai câu chính bảng in nhầm (2019-07 câu 43, 2019-12 câu 46). Từng câu đều đã xem lại trên đề in và tự giải.
- **94 đáp án áp dụng ngày 23/12:** 92/93 câu đổi chỉ số khớp với bảng này. Câu còn lại là câu 49 của 2010-07, một trong ba câu khác vị trí ★.
- **Chín đề từ 2021-12 tới 2025-12:** 252/893 câu có đáp án sai. Lần nhập đề đọc số của "問題1, 2, 3…" thành đáp án của câu đầu, nên các đáp án sau đó dịch đi một câu; ở phần Nghe còn sinh thêm câu trống ở cuối phần.

Bản sửa cho các câu này phải được chủ dự án duyệt riêng, như bản đầu tiên.
