// js/release-notes.js — what changed for learners, release by release, and the dot on the
// masthead bell while this device has not seen the newest one. The dialog that shows them
// (js/notices.js) loads on the first click.
//
// Newest first. Add an entry when learners will notice a release; without one the bell stays
// dark. One to four notes, each one short sentence.

export const RELEASES = Object.freeze([
  { v: 81, date: '2026-12-23', notes: [
    'Câu sai trong đề thi quay lại với đủ bốn lựa chọn như trong đề, không còn phải tự chấm.',
  ] },
  { v: 80, date: '2026-12-22', notes: [
    'Luyện theo dạng: làm riêng từng phần của đề thật, vài phút một bộ, chấm ngay từng câu.',
    'Sau bài thi thử, bấm vào dạng còn yếu là luyện được ngay bằng đề thật.',
    'Đoạn văn ngắn đứng ngay trên câu hỏi của nó, không phải cuộn lên xuống.',
    'Sửa tên dạng bị sai ở kết quả của bốn đề thi.',
  ] },
  { v: 79, date: '2026-12-22', notes: [
    'Chuông ở góc trên cho biết bản mới có gì.',
    'Gửi lỗi hoặc góp ý ngay tại đây, rồi xem đã sửa hay chưa.',
    'Nút "Tải lại" khi có bản mới không còn đứng im lúc mạng chậm.',
  ] },
  { v: 78, date: '2026-12-22', notes: [
    'Tấm chi tiết kanji không còn mở đè lên trang sau khi bạn bấm Quay lại.',
    'Thú cưng không đứng che nút nữa, và ẩn ở trang Gia sư AI và Luyện nói.',
  ] },
  { v: 77, date: '2026-12-22', notes: [
    'Thẻ ôn từ câu sai trong đề thi thử đồng bộ giữa điện thoại và máy tính.',
    'Học lúc mất mạng không còn làm mất chuỗi ngày học.',
    'Luyện nói tự nối lại khi rớt kết nối, và tắt mic khi bạn rời trang.',
  ] },
  { v: 76, date: '2026-12-22', notes: [
    'Tải sẵn bài theo tuần để học khi không có mạng: Cài đặt → Học ngoại tuyến.',
    'Lưu câu hay trong bài để ôn lại, và luyện shadowing theo phiên ngắn.',
    'Xuất và nhập dữ liệu học: Cài đặt → Dữ liệu của bạn.',
  ] },
]);

/** The newest note this device has shown: per device, like the copy of the app it describes. */
export const RELEASE_SEEN_KEY = 'n2_release_seen_v1';

export function hasUnseenRelease(storage = globalThis.localStorage) {
  try { return Number(storage.getItem(RELEASE_SEEN_KEY)) < RELEASES[0].v; } catch { return false; }
}

export function markReleasesSeen(storage = globalThis.localStorage) {
  try { storage.setItem(RELEASE_SEEN_KEY, String(RELEASES[0].v)); } catch { /* storage blocked: hasUnseenRelease says no */ }
}

/** Shows or puts out the dot, in the button's name too. */
export function paintBell(bell = document.getElementById('btn-notices')) {
  if (!bell) return;
  const unseen = hasUnseenRelease();
  bell.toggleAttribute('data-unseen', unseen);
  bell.setAttribute('aria-label', unseen ? 'Thông báo và góp ý, có bản mới' : 'Thông báo và góp ý');
}
