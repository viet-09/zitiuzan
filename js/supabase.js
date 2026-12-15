// js/supabase.js
// Supabase client + auth glue.
// Public anon key is shipped to the browser; row-level security keeps every
// per-user table locked to its owner (see supabase/schema.sql).

import { createClient } from '../vendor/supabase.js';

let _client = null;
let _readyPromise = null;

/** Fetch /config.json and lazily build the Supabase client. Resolves the
 *  client on success, or `null` if config is missing / fetch failed. */
async function init() {
  if (_client || _readyPromise) return _readyPromise;
  _readyPromise = (async () => {
    let cfg = null;
    try {
      const res = await fetch('./config.json', { cache: 'no-store' });
      if (res.ok) cfg = await res.json();
    } catch {
      cfg = null;
    }
    if (!cfg || typeof cfg.url !== 'string' || typeof cfg.anonKey !== 'string') {
      console.warn('[supabase] URL/anon key not configured — running offline-only.');
      _client = null;
      return null;
    }
    _client = createClient(cfg.url, cfg.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        storage: localStorage,
        storageKey: 'n2_sb_session',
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
  await sb.auth.signOut();
}

export async function currentUser() {
  const sb = await getClient();
  if (!sb) return null;
  const { data, error } = await sb.auth.getUser();
  if (error) return null;
  return data.user ?? null;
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
  return sb.auth.onAuthStateChange((_event, session) => {
    clearTimeout(pending);
    const notify = () => Promise.resolve(handler(session?.user ?? null))
      .catch(() => console.warn('[auth] session refresh failed'));
    if (!session?.user) {
      notify(); // Never coalesce a sign-out with the next account's sign-in.
      return;
    }
    pending = setTimeout(notify, 0);
  });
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
