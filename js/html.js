// Shared HTML escaping (was copy-pasted in ~35 modules; v67 deduped it to
// keep the app shell inside its byte budget without dropping features).
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
