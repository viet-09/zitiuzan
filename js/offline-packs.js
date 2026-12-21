// js/offline-packs.js — v76: a deliberate offline pack per week. The book ships
// one file per skill, not per week, so the data half is shared and downloaded
// once (the UI says so); the audio half is that week's listening tracks through
// js/audio-cache.js. Never exam audio, never page scans in bulk, never by
// itself: size is estimated with HEAD first, mobile/save-data networks get a
// Wi-Fi warning and a second tap, and status is read from the real caches so
// browser eviction is seen instead of hidden behind a stored flag.

import { escapeHtml } from './html.js';
import { lessonAudioUrl } from './audio-source.js';
import { audioCacheStatus, deleteCachedAudio, downloadAudio, formatAudioBytes } from './audio-cache.js';

export const DATA_CACHE = 'n2-data';
const TRACK = /^cd[12]\/\d{2}\.mp3$/;

export function weekLessonIds(lessons, week) {
  const ids = [];
  for (const category of lessons?.categories || []) {
    for (const entry of category.weeks || []) {
      if (entry.week === week) ids.push(...(entry.lessons || []).map((lesson) => lesson.id));
    }
  }
  return ids;
}

export function weekTracks(listening, lessonIds) {
  const tracks = new Set();
  for (const id of lessonIds) {
    const content = listening?.[id];
    for (const track of [...(content?.introTracks || []), ...(content?.audioTracks || [])]) {
      if (TRACK.test(track?.src || '')) tracks.add(track.src);
    }
  }
  return [...tracks].sort();
}

/** The book files the app itself reads (js/book-content.js), from its manifest. */
export function packDataUrls(categories) {
  const urls = new Set(['data/book/manifest.json', 'data/book/listening.timings.json']);
  for (const [id, entry] of Object.entries(categories || {})) {
    if (entry?.file) urls.add(`data/book/${entry.file}`);
    for (const suffix of entry?.enrichmentFiles || []) {
      urls.add(`data/book/${suffix === 'kanji-words.vietnamese.json' ? suffix : `${id}.${suffix}`}`);
    }
  }
  return [...urls].sort();
}

export function networkWarning(connection = globalThis.navigator?.connection) {
  if (!connection) return '';
  if (connection.saveData) return 'Máy đang bật tiết kiệm dữ liệu. Nên tải bằng Wi-Fi.';
  if (connection.type === 'cellular') return 'Bạn đang dùng mạng di động. Nên tải bằng Wi-Fi.';
  if (/2g|3g/.test(connection.effectiveType || '')) return 'Mạng hiện tại khá chậm. Nên tải bằng Wi-Fi.';
  return '';
}

const absolute = (url, base) => new URL(url, base || globalThis.location?.href || 'https://n2.test/').href;

export async function estimatePack(pack, { fetchFn = (...args) => globalThis.fetch(...args), base } = {}) {
  const urls = [...pack.dataUrls.map((url) => absolute(url, base)), ...pack.tracks.map((track) => lessonAudioUrl(track)).filter(Boolean)];
  let bytes = 0;
  let unknown = 0;
  await Promise.all(urls.map(async (url) => {
    try {
      const response = await fetchFn(url, { method: 'HEAD', credentials: 'omit' });
      const length = Number(response?.headers?.get?.('content-length'));
      if (response?.ok && Number.isFinite(length) && length > 0) bytes += length;
      else unknown += 1;
    } catch { unknown += 1; }
  }));
  return { bytes, unknown, files: urls.length };
}

export async function downloadPack(pack, { caches: cachesApi = globalThis.caches, fetchFn = (...args) => globalThis.fetch(...args), base } = {}) {
  let failed = 0;
  const cache = await cachesApi.open(DATA_CACHE);
  for (const url of pack.dataUrls) {
    const href = absolute(url, base);
    try {
      const response = await fetchFn(href, { credentials: 'same-origin' });
      if (!response?.ok) throw new Error('fetch failed');
      await cache.put(href, response.clone());
    } catch { failed += 1; }
  }
  for (const track of pack.tracks) {
    try { await downloadAudio(lessonAudioUrl(track), { caches: cachesApi, fetchFn }); }
    catch { failed += 1; }
  }
  return { failed };
}

export async function packStatus(pack, { caches: cachesApi = globalThis.caches, base } = {}) {
  const cache = await cachesApi.open(DATA_CACHE);
  let dataCached = 0;
  for (const url of pack.dataUrls) if (await cache.match(absolute(url, base))) dataCached += 1;
  let audioCached = 0;
  let audioBytes = 0;
  for (const track of pack.tracks) {
    const status = await audioCacheStatus(lessonAudioUrl(track), { caches: cachesApi }).catch(() => ({ state: 'missing', bytes: 0 }));
    if (status.state === 'cached') { audioCached += 1; audioBytes += status.bytes || 0; }
  }
  return {
    dataCached, dataTotal: pack.dataUrls.length, audioCached, audioTotal: pack.tracks.length, audioBytes,
    complete: dataCached === pack.dataUrls.length && audioCached === pack.tracks.length,
  };
}

export async function deletePackAudio(pack, { caches: cachesApi = globalThis.caches } = {}) {
  for (const track of pack.tracks) await deleteCachedAudio(lessonAudioUrl(track), { caches: cachesApi });
}

/** Settings → Học ngoại tuyến: week picker, size first, then a deliberate download. */
export function mountOfflinePacks(host) {
  if (!host || !globalThis.caches) return;
  let week = 1;
  let pack = null;
  let estimate = null;
  let armed = false;

  const loadPack = async () => {
    const [lessons, manifest, listening] = await Promise.all([
      fetch('data/lessons.json').then((r) => r.json()),
      fetch('data/book/manifest.json').then((r) => r.json()),
      fetch('data/book/listening.json').then((r) => r.json()),
    ]);
    pack = { dataUrls: packDataUrls(manifest.categories), tracks: weekTracks(listening, weekLessonIds(lessons, week)) };
    return pack;
  };

  const paint = async (message = '') => {
    const status = pack ? await packStatus(pack).catch(() => null) : null;
    const warning = networkWarning();
    host.innerHTML = `
      <p class="settings-group__hint">Gói theo tuần: dữ liệu sách dùng chung cho mọi tuần (tải một lần) + audio bài nghe của tuần. Không gồm audio thi thử hay ảnh quét trang, và không bao giờ tự tải.</p>
      <div class="lp-actions">
        <label class="lp-field"><span>Tuần</span><select data-pack-week>
          ${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}"${n === week ? ' selected' : ''}>Tuần ${n}</option>`).join('')}
        </select></label>
        <button type="button" class="study-btn" data-pack-size>Xem dung lượng và trạng thái</button>
        <button type="button" class="study-btn" data-pack-download>${armed ? 'Vẫn tải gói này' : 'Tải gói tuần này'}</button>
      </div>
      ${estimate ? `<p class="settings-group__hint" data-pack-estimate>Ước tính ${formatAudioBytes(estimate.bytes)} cho ${estimate.files} file${estimate.unknown ? ` (${estimate.unknown} file chưa biết dung lượng)` : ''}. Phần đã có trên máy không tốn thêm chỗ.</p>` : ''}
      ${warning ? `<p class="settings-group__hint" data-pack-warning>${escapeHtml(warning)}</p>` : '<p class="settings-group__hint">Nên tải bằng Wi-Fi nếu gói lớn.</p>'}
      ${status ? `<p class="settings-group__hint" data-pack-status>Trên máy này: dữ liệu sách ${status.dataCached}/${status.dataTotal} file · audio tuần ${week} ${status.audioCached}/${status.audioTotal} track${status.audioBytes ? ` (${formatAudioBytes(status.audioBytes)})` : ''}${status.complete ? ' · đủ để học ngoại tuyến' : ''}.</p>
      <div class="lp-actions">
        ${status.audioCached ? '<button type="button" class="study-btn" data-pack-delete-audio>Xóa audio tuần này</button>' : ''}
        ${status.dataCached ? '<button type="button" class="study-btn" data-pack-delete-data>Xóa dữ liệu sách đã tải</button>' : ''}
      </div>` : ''}
      <p class="settings-group__hint" role="status" data-pack-message>${escapeHtml(message)}</p>`;
  };

  host.addEventListener('change', async (event) => {
    if (!event.target.matches('[data-pack-week]')) return;
    week = Number(event.target.value) || 1;
    estimate = null;
    armed = false;
    pack = await loadPack().catch(() => null);
    await paint(pack ? '' : 'Chưa đọc được danh mục bài. Kiểm tra mạng rồi thử lại.');
  });
  host.addEventListener('click', async (event) => {
    const target = event.target;
    try {
      if (target.closest('[data-pack-size]')) {
        pack = pack || await loadPack();
        estimate = await estimatePack(pack);
        await paint();
      } else if (target.closest('[data-pack-download]')) {
        if (networkWarning() && !armed) { armed = true; await paint('Bấm “Vẫn tải gói này” nếu bạn chắc chắn.'); return; }
        armed = false;
        pack = pack || await loadPack();
        await paint('Đang tải gói…');
        const { failed } = await downloadPack(pack);
        await paint(failed ? `Còn ${failed} file chưa tải được. Phần đã tải vẫn giữ; bấm tải lại để bù.` : 'Đã tải xong gói tuần này.');
      } else if (target.closest('[data-pack-delete-audio]')) {
        await deletePackAudio(pack);
        await paint('Đã xóa audio của tuần này trên máy này.');
      } else if (target.closest('[data-pack-delete-data]')) {
        const cache = await caches.open(DATA_CACHE);
        for (const url of pack.dataUrls) await cache.delete(absolute(url));
        await paint('Đã xóa dữ liệu sách đã tải. Bài học sẽ tải lại khi có mạng.');
      }
    } catch { await paint('Chưa làm được. Kiểm tra mạng và dung lượng máy rồi thử lại.'); }
  });
  void paint(); // nothing is fetched until the learner asks for size, a week or a download
}
