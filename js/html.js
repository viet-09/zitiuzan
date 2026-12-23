// Shared HTML escaping + small helpers (deduped to keep the shell in budget).
export const escapeHtml=(v)=>String(v??'').replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// v94 (feedback #3): memory cards flip on click/tap/Enter/Space.
export const flashAttrs=(r,a)=>` ${a} role="button" tabindex="0" aria-pressed="${r}"`,
flashHint=(r)=>`<p class="review-hint">Bấm vào thẻ để lật ${r?'úp lại':'đáp án'}</p>`,
innerCtl=(t)=>t.closest('button,a,input,select,textarea,[contenteditable]'),
flipKey=(e,s)=>!e.ctrlKey&&!e.metaKey&&!e.altKey&&(e.key==='Enter'||e.key===' ')&&!!e.target?.closest?.(s),
gradeBtns=(w,r,e)=>`<div class="recall-actions"><button type="button" class="study-btn" ${w}>Chưa nhớ</button><button type="button" class="complete-modal-btn" ${r}>Đã nhớ</button>${e?`<button type="button" class="study-btn recall-easy" ${e} aria-label="Dễ — nhớ ngay, ôn thưa hơn">Dễ</button>`:''}</div>`,
plain=(t)=>String(t??'').replace(/\{([^|}]+)\|[^}]+\}/g,'$1'),
firstLine=(t)=>String(t??'').split('\n')[0];
