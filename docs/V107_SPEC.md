# v107 — Giải thích soạn sẵn cho mọi câu sách đã kiểm chứng

Ngày 2027-01-01, issue quản lý của version này. QUANG yêu cầu kiểm kê toàn bộ đáp án, chuẩn bị sẵn giải thích dễ hiểu/bám ngữ cảnh/sâu/ứng dụng, không máy móc/làm cho có, không đợi sai mới mở AI.

## Kiểm kê trước

| Nguồn | Tổng | Authored thật | Derived máy móc | Inline ngắn | Thiếu |
|---|---:|---:|---:|---:|---:|
| Kanji | 574 verified | 51 | 523 | 0 | 0 |
| Vocabulary | 581 verified | 262 | 319 | 0 | 0 |
| Grammar | 366 verified + 160 unverified | 73 | 282 | 11 | 160 unverified |
| Reading | 138 verified | 138 | 0 | 0 | 0 |
| Listening | 155 verified | 155 | 0 | 0 | 0 |

Derived là khuôn "Mục cần nhớ: X — nghĩa", không bám câu/lựa chọn nhiễu nên không đạt rubric mới. Reading/listening đã authored nhưng phần lớn thiếu điểm nhận diện/ứng dụng.

## Thay đổi

- Soạn authored cho 523 kanji + 319 vocabulary + 282 grammar derived và 11 grammar inline; rà/viết lại authored cũ yếu, bổ sung điểm nhận diện cho reading/listening. Mỗi giải thích bám dấu hiệu câu, vì sao đáp án đúng, vì sao nhiễu gần nhất sai/khi nào dùng được, cách nhận diện lần sau.
- Producer ưu tiên authored enrichment hơn dòng sửa inline ngắn trong sách.
- Grammar d7: giải mù hai lượt, 132/160 khớp có căn cứ mẫu ghi ở `data/book/verification/grammar-d7.json`; chưa flip `answerSource`, chưa authored cho unverified vì đáp án chưa đối chiếu sách in. 28 câu tranh cãi giữ unverified.
- Test khóa: mọi câu verified có authored thật, không derived template, enrichment căn đúng bài/câu, không trùng nguyên văn/placeholder.

## Ngoài phạm vi version này

Câu ví dụ/near-miss/drill, đề thi thật DB, câu AI tạo: các version tiếp theo trong chuỗi hôm nay. Hiển thị giữ quy tắc QUANG: câu đơn giản đúng gọn, có authored thì AI không giải thích lại.
