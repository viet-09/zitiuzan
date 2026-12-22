// js/theme.js — light / dark appearance, and the text size (v89).
// The choice ('light' | 'dark' | 'system') is a device preference kept in
// localStorage (not account data: a phone and a laptop may want different
// ones). js/boot.js applies it before first paint; this module keeps it
// in sync afterwards — the system switching to dark at sunset, the choice made
// in Cài đặt — and keeps the browser chrome (<meta name="theme-color">) matching
// the page background.

export const THEME_STORAGE_KEY = 'n2_theme_v1';
export const THEME_CHOICES = Object.freeze(['light', 'dark', 'system']);
export const THEME_CHANGED_EVENT = 'n2:theme-changed';
/** Page background per theme — the browser chrome colour. Matches --bg-page. */
export const THEME_COLORS = Object.freeze({ light: '#F6F3EC', dark: '#151412' });

export function normalizeThemeChoice(value) {
  return THEME_CHOICES.includes(value) ? value : 'system';
}

/** The theme actually shown for a choice and the system preference. */
export function resolveTheme(choice, systemPrefersDark = false) {
  const safe = normalizeThemeChoice(choice);
  if (safe === 'system') return systemPrefersDark ? 'dark' : 'light';
  return safe;
}

function systemQuery() {
  try { return window.matchMedia?.('(prefers-color-scheme: dark)') || null; } catch { return null; }
}

export function getThemeChoice() {
  try { return normalizeThemeChoice(localStorage.getItem(THEME_STORAGE_KEY)); } catch { return 'system'; }
}

export function applyTheme(choice = getThemeChoice()) {
  if (typeof document === 'undefined') return 'light';
  const theme = resolveTheme(choice, Boolean(systemQuery()?.matches));
  const root = document.documentElement;
  const changed = root.dataset.theme !== theme;
  // Every colour token changes at once: hold transitions for a frame so the
  // switch is one repaint, not a storm of colour fades (css/ux.css).
  if (changed && typeof window.requestAnimationFrame === 'function') {
    root.classList.add('theme-switching');
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => root.classList.remove('theme-switching')));
  }
  root.dataset.theme = theme;
  root.dataset.themeChoice = normalizeThemeChoice(choice);
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute('content', THEME_COLORS[theme]));
  if (changed) window.dispatchEvent(new CustomEvent(THEME_CHANGED_EVENT, { detail: { theme } }));
  return theme;
}

export function setThemeChoice(choice) {
  const safe = normalizeThemeChoice(choice);
  try {
    if (safe === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, safe);
  } catch { /* storage blocked: the choice lasts for this page */ }
  return applyTheme(safe);
}

/** "Cỡ chữ", a device preference like the theme. Every text is sized in rem, so <html data-text> (css/styles.css) moves them all. */
export const TEXT_SIZE_STORAGE_KEY = 'n2_text_size_v1';
const textSize = (value) => (['large', 'larger'].includes(value) ? value : 'normal');

export function getTextSize() {
  try { return textSize(localStorage.getItem(TEXT_SIZE_STORAGE_KEY)); } catch { return 'normal'; }
}

function applyTextSize(size = getTextSize()) {
  const root = document.documentElement;
  if (size === 'normal') delete root.dataset.text;
  else root.dataset.text = size;
}

export function setTextSize(value) {
  const size = textSize(value);
  try {
    if (size === 'normal') localStorage.removeItem(TEXT_SIZE_STORAGE_KEY);
    else localStorage.setItem(TEXT_SIZE_STORAGE_KEY, size);
  } catch { /* storage blocked: the choice lasts for this page */ }
  applyTextSize(size);
}

let installed = false;
export function installTheme() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  applyTheme();
  const query = systemQuery();
  const follow = () => { if (getThemeChoice() === 'system') applyTheme('system'); };
  query?.addEventListener?.('change', follow);
  // Another tab changed the choice.
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_STORAGE_KEY) applyTheme();
    if (event.key === TEXT_SIZE_STORAGE_KEY) applyTextSize();
  });
}

installTheme();
