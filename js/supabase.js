// js/supabase.js
// Supabase client + auth glue.
// Public anon key is shipped to the browser; row-level security keeps every
// per-user table locked to its owner (see supabase/schema.sql).

import { createClient } from '../vendor/supabase.js';

let _client = null;
let _readyPromise = null;

/** Where the Supabase SDK persists the session (see createClient below). */
export const SESSION_STORAGE_KEY = 'n2_sb_session';
/** The last config.json that loaded, so an installed app can start offline. */
export const CONFIG_CACHE_KEY = 'n2_supabase_config_v1';

function isValidConfig(cfg) {
  return Boolean(cfg) && typeof cfg.url === 'string' && /^https?:\/\//.test(cfg.url)
    && typeof cfg.anonKey === 'string' && cfg.anonKey.length > 0;
}

function readCachedConfig(storage = globalThis.localStorage) {
  try {
    const cfg = JSON.parse(storage?.getItem(CONFIG_CACHE_KEY) || 'null');
    return isValidConfig(cfg) ? { url: cfg.url, anonKey: cfg.anonKey } : null;
  } catch {
    return null;
  }
}

/**
 * The public Supabase URL and publishable key. config.json is fetched fresh
 * (it is never cached by the service worker, so a key rotation lands at once),
 * and the last good copy is remembered. Offline — an installed app opened on a
 * train — that copy is used instead, so the client can still be built and the
 * locally persisted session still says who is signed in. config.json carries
 * only public values (the same ones every page load downloads).
 */
export async function loadConfig({ fetchImpl = globalThis.fetch, storage = globalThis.localStorage } = {}) {
  try {
    const res = await fetchImpl('./config.json', { cache: 'no-store' });
    if (res.ok) {
      const cfg = await res.json();
      if (isValidConfig(cfg)) {
        try { storage?.setItem(CONFIG_CACHE_KEY, JSON.stringify({ url: cfg.url, anonKey: cfg.anonKey })); } catch { /* storage may be full or blocked */ }
        return { url: cfg.url, anonKey: cfg.anonKey };
      }
      // A deployed config that says "no backend" is authoritative.
      return null;
    }
  } catch {
    /* offline: fall through to the remembered copy */
  }
  return readCachedConfig(storage);
}

/**
 * The signed-in user as this browser last persisted them, without a network
 * round trip. The SDK deletes this entry on a real sign-out (and when the
 * server rejects the refresh token), but keeps it when a refresh only failed
 * because the network is down — so its presence means "still signed in here".
 */
export function storedSessionUser(storage = globalThis.localStorage) {
  try {
    const session = JSON.parse(storage?.getItem(SESSION_STORAGE_KEY) || 'null');
    const user = session && typeof session === 'object' ? session.user : null;
    return user && typeof user.id === 'string' && user.id && session.refresh_token ? user : null;
  } catch {
    return null;
  }
}

/** Fetch /config.json and lazily build the Supabase client. Resolves the
 *  client on success, or `null` if config is missing / fetch failed. */
async function init() {
  if (_client || _readyPromise) return _readyPromise;
  _readyPromise = (async () => {
    const cfg = await loadConfig();
    if (!cfg) {
      console.warn('[supabase] URL/anon key not configured — running offline-only.');
      _client = null;
      return null;
    }
    _client = createClient(cfg.url, cfg.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        storage: localStorage,
        storageKey: SESSION_STORAGE_KEY,
        detectSessionInUrl: true,
        // PKCE, not the implicit flow. The implicit flow accepts any URL
        // fragment carrying access_token/refresh_token and adopts it, so a
        // crafted #access_token=<attacker> link would silently sign the
        // reader into the sender's account and write their work there. PKCE
        // refuses to exchange without the verifier this browser generated,
        // which an attacker's link cannot carry.
        flowType: 'pkce',
      },
    });
    return _client;
  })();
  return _readyPromise;
}

/** Shown when an Edge Function answers 401: the sign-in expired or never reached the server. */
export const SESSION_EXPIRED_MESSAGE = 'Phiên đăng nhập đã hết hạn. Hãy tải lại trang và đăng nhập lại.';

/** Resolve the Supabase client once credentials are available. */
export async function getClient() {
  if (_client) return _client;
  return init();
}

/** Resolve to true once the client has been built (or init has determined
 *  we're offline). Use this before calling dashboard / auth flows that need
 *  to know whether Supabase is reachable. */
export async function ready() {
  return init();
}

/** Trigger Google OAuth flow. Resolves once the redirect has been initiated.
 *
 *  `prompt: 'select_account'` is what makes switching accounts possible.
 *  Without it Google silently reuses the browser's active session and drops
 *  the learner straight back into the account they just signed out of — the
 *  sign-in screen never appears, so there is no way to pick a different
 *  Google account from this device. Asking Google to always show its
 *  account chooser costs one extra click and restores that choice.
 */
export async function signInWithGoogle() {
  const sb = await getClient();
  if (!sb) throw new Error('Supabase not configured');
  const redirectTo = `${location.origin}${location.pathname}`;
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: { prompt: 'select_account' },
    },
  });
  if (error) throw error;
}

export async function signOut() {
  const sb = await getClient();
  if (!sb) return;
  // Offline, the SDK can spend ~30 s retrying a token refresh before it signs
  // out. Signing out of this device must not wait on the network: the local
  // session is removed either way (the server-side revoke is best effort).
  let timer;
  await Promise.race([
    sb.auth.signOut().catch((error) => console.warn('[auth] sign-out:', error?.message || error)),
    new Promise((resolve) => { timer = setTimeout(resolve, SIGN_OUT_TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(timer));
  try { localStorage.removeItem(SESSION_STORAGE_KEY); } catch { /* storage may be blocked */ }
}

const SIGN_OUT_TIMEOUT_MS = 5000;

/**
 * Who is signed in on this device, from the locally persisted session — no
 * network round trip. This is what gates the UI and owns the offline queues:
 * an installed app opened offline (or with an access token that expired while
 * it was closed and cannot be refreshed yet) is still the same learner's app.
 * Every server read and write is still authorised by the server itself (RLS,
 * Edge Functions), so nothing is trusted on the strength of this answer.
 */
export async function currentUser() {
  const sb = await getClient();
  if (!sb) return null;
  // Offline, getSession() can spend ~30 s retrying the refresh of an expired
  // access token before it gives up; the stored session already has the answer.
  if (globalThis.navigator?.onLine === false) return storedSessionUser();
  try {
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), SESSION_LOOKUP_TIMEOUT_MS); });
    const result = await Promise.race([sb.auth.getSession(), timeout]).finally(() => clearTimeout(timer));
    if (result?.data?.session?.user) return result.data.session.user;
  } catch {
    /* fall back to the persisted copy below */
  }
  // getSession() answers null when an expired access token could not be
  // refreshed. If the SDK kept the stored session, the refresh failed for a
  // transient reason (offline) and this is still the same learner.
  return storedSessionUser();
}

/** How long currentUser() waits for the SDK before reading the stored session. */
export const SESSION_LOOKUP_TIMEOUT_MS = 4000;

/** The user as the auth server confirms them right now (network). Null when
 *  offline or when the server no longer accepts the session. */
export async function verifiedUser() {
  const sb = await getClient();
  if (!sb) return null;
  const { data, error } = await sb.auth.getUser();
  if (error) return null;
  return data.user ?? null;
}

/**
 * The learner an auth event leaves signed in, or null for a real sign-out.
 *
 * A null session is not always a sign-out. With the network down, an expired
 * access token cannot be refreshed: the SDK reports no session
 * (INITIAL_SESSION null) but keeps the stored one, because the refresh token
 * is still good. Only a real sign-out — this tab, another tab, or a refresh
 * token the server rejected — removes it. So a stored session means "same
 * learner, offline", never "signed out", and nothing is wiped for it.
 */
export function userForAuthEvent(event, session, storage = globalThis.localStorage) {
  if (session?.user) return session.user;
  if (event === 'SIGNED_OUT') return null;
  return storedSessionUser(storage);
}

/** Subscribe to auth state changes. Returns the subscription handle. */
export async function onAuthChange(handler) {
  const sb = await getClient();
  if (!sb) {
    handler(null);
    return { data: { subscription: { unsubscribe: () => {} } } };
  }
  // The SDK holds its auth lock during callbacks. Do not await protected
  // queries from inside that lock. Supersede callbacks from a previous session.
  let pending;
  return sb.auth.onAuthStateChange((event, session) => {
    clearTimeout(pending);
    const user = userForAuthEvent(event, session);
    const notify = () => Promise.resolve(handler(user, { event }))
      .catch(() => console.warn('[auth] session refresh failed'));
    if (!user) {
      notify(); // Never coalesce a sign-out with the next account's sign-in.
      return;
    }
    pending = setTimeout(notify, 0);
  });
}

/** One learner's leaderboard photo (the board itself no longer ships photo
 *  bytes). Resolves `{avatarType, avatarData}` or null. */
export async function fetchLeaderboardAvatar(userId) {
  const sb = await getClient();
  if (!sb || !userId) return null;
  const { data, error } = await sb.rpc('get_leaderboard_avatar', { p_user_id: userId });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;
  return { avatarType: row.avatar_type, avatarData: row.avatar_data };
}

/** Look up the sanitized, authenticated leaderboard projection. */
export async function fetchLeaderboard(limit = 50) {
  const sb = await getClient();
  if (!sb) return [];
  const { data, error } = await sb.rpc('get_leaderboard', {
    p_limit: Math.max(1, Math.min(100, Number(limit) || 50)),
  });
  if (error) {
    console.warn('[supabase] leaderboard query failed:', error.message);
    return [];
  }
  return data || [];
}
