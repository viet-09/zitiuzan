# v82 — Báo câu sai ngay tại câu hỏi, và biết khi có trả lời

## Vì sao

v79 cho gửi lỗi từ chuông, nhưng người học phải tự mô tả đang nói về câu nào. Trong khi đó lỗi đáng ngại nhất của app là đáp án sai (đối chiếu đề gốc đã thấy ở 12 đề), và người làm câu đó là người dễ nhận ra nhất. Người gửi cũng không biết khi nào góp ý được trả lời, trừ khi tự mở chuông ra xem.

## Phạm vi

1. **"Báo câu này"** nằm dưới lời giải của mọi câu vừa làm sai: bài học, Ôn tập, Phiên học, Sổ lỗi sai, Thi thử (luyện và xem lại kết quả), Luyện theo dạng. Bấm là mở hộp thoại góp ý, ô chữ đã ghi sẵn mã câu, con trỏ nằm trong ô. Gửi luôn hoặc viết thêm.
2. **Chấm trên chuông khi có trả lời:** góp ý được đánh dấu đã sửa hoặc không sửa thì lần mở app sau, chuông có chấm và tên nút ghi "có trả lời mới". Mở hộp thoại là tắt.

## Dữ liệu và máy chủ

- Không đổi schema, function hay lệnh `npm run feedback`. Mã câu nằm ngay trong chữ của góp ý, nên người gửi thấy đúng những gì được gửi. Mã là khoá của bản ghi ôn tập: `k1d2:q3`, hoặc `exam:N2-2012-12:vocab_grammar:問題1:2`.
- `n2_feedback_waiting_v1` (localStorage, theo tài khoản): số góp ý còn chờ mà máy này thấy lần cuối. Bằng 0 thì app không hỏi máy chủ gì thêm; lớn hơn 0 thì mỗi lần mở app hỏi đúng một lần, lúc máy rảnh.

## Ngoài phạm vi

Nút báo ở câu làm đúng và ở câu chưa làm (dùng chuông); báo câu trong các bài luyện tự sinh (kanji, ngữ pháp, từ vựng); thông báo đẩy; đính kèm ảnh.

## Lỗi

- Đang có góp ý viết dở: mã câu được nối vào cuối, không mất chữ nào.
- Khách: hộp thoại mời đăng nhập như v79.
- Hỏi trả lời mới mà lỗi mạng: im lặng, lần mở app sau hỏi lại.

## Nghiệm thu

- Đơn vị: khối lời giải có nút khi có mã câu và không có khi thiếu mã; chấm chuông theo số góp ý chờ.
- E2E: bấm ở bài học và ở Luyện theo dạng, gửi được kèm mã câu; bản nháp còn nguyên; chấm hiện khi có trả lời và tắt sau khi mở.
- Rollback: revert commit v82 rồi `node scripts/bump-version.mjs`.
