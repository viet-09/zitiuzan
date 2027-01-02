// js/audio-cache.js — learner-initiated offline copies of lesson audio.
// Nothing downloads until the learner taps the button in the listening panel.
// Only the project's GitHub Release audio is accepted; exam audio is excluded
// so the real-sitting listening rules are untouched.

export const AUDIO_CACHE_NAME = 'n2-audio-v1';
const AUDIO_URL = /^https:\/\/github\.com\/viet-09\/zitiuzan\/releases\/download\/audio-v1\/lesson-cd[12]-\d{2}\.mp3$/;

export function isCacheableAudioUrl(url) {
  return AUDIO_URL.test(String(url || ''));
}

export function formatAudioBytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(value / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

async function openCache(cachesApi) {
  if (!cachesApi?.open) throw new Error('Trình duyệt này không hỗ trợ tải audio ngoại tuyến.');
  return cachesApi.open(AUDIO_CACHE_NAME);
}

async function responseBytes(response) {
  const declared = Number(response?.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > 0) return declared;
  try { return (await response.clone().blob()).size; } catch { return 0; }
}

export async function audioCacheStatus(url, { caches: cachesApi = globalThis.caches } = {}) {
  if (!isCacheableAudioUrl(url)) return { state: 'unsupported', bytes: 0 };
  if (!cachesApi?.open) return { state: 'unsupported', bytes: 0 };
  const cache = await openCache(cachesApi);
  const hit = await cache.match(url);
  if (!hit) return { state: 'missing', bytes: 0 };
  return { state: 'cached', bytes: await responseBytes(hit) };
}

export async function downloadAudio(url, { caches: cachesApi = globalThis.caches, fetchFn = globalThis.fetch } = {}) {
  if (!isCacheableAudioUrl(url)) throw new Error('Địa chỉ audio này không hỗ trợ tải ngoại tuyến.');
  const cache = await openCache(cachesApi);
  const response = await fetchFn(url, { mode: 'cors', credentials: 'omit' }).catch((error) => {
    console.warn('[audio] download failed:', error?.message || error);
  });
  if (!response?.ok) throw new Error('Chưa tải được audio lúc này. Có mạng thì bạn vẫn nghe được trong bài.');
  try {
    const bytes = await responseBytes(response);
    await cache.put(url, response.clone());
    return { state: 'cached', bytes };
  } catch (error) {
    console.warn('[audio] save failed:', error?.message || error);
    throw new Error('Chưa lưu được audio vào máy. Kiểm tra mạng và dung lượng trống rồi thử lại.');
  }
}

export async function deleteCachedAudio(url, { caches: cachesApi = globalThis.caches } = {}) {
  if (!isCacheableAudioUrl(url) || !cachesApi?.open) return false;
  const cache = await openCache(cachesApi);
  return cache.delete(url);
}

export async function cachedAudioObjectUrl(url, { caches: cachesApi = globalThis.caches, urlApi = globalThis.URL } = {}) {
  if (!isCacheableAudioUrl(url) || !cachesApi?.open || !urlApi?.createObjectURL) return '';
  const cache = await openCache(cachesApi);
  const hit = await cache.match(url);
  if (!hit) return '';
  return urlApi.createObjectURL(await hit.blob());
}

export async function downloadAudioSet(urls, { status = audioCacheStatus, download = downloadAudio, onProgress = () => {} } = {}) {
  const list = [...new Set((urls || []).filter(Boolean))];
  const result = { total: list.length, cached: 0, downloaded: 0, failed: 0, bytes: 0 };
  for (const [index, url] of list.entries()) {
    try {
      const before = await status(url);
      if (before.state === 'cached') { result.cached += 1; result.bytes += before.bytes || 0; }
      else { const saved = await download(url); result.downloaded += 1; result.bytes += saved.bytes || 0; }
    } catch { result.failed += 1; }
    onProgress(index + 1, list.length, { ...result });
  }
  return result;
}
