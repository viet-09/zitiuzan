// A scripted stand-in for the Supabase HTTP API, driven through the real
// vendored supabase-js client: tests install it as globalThis.fetch before the
// first js/supabase.js import, then script what each table and RPC answers.
// Nothing leaves the process.

export const SUPABASE_URL = 'https://fixture.supabase.test';

export function sessionFor(user, { expiresInSeconds = 3600 } = {}) {
  return {
    access_token: 'fixture-access',
    refresh_token: 'fixture-refresh',
    token_type: 'bearer',
    expires_in: expiresInSeconds,
    expires_at: Math.floor(Date.now() / 1000) + expiresInSeconds,
    user,
  };
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/**
 * @returns {{ fetch: Function, calls: Array<{method:string, path:string, body:any, query:URLSearchParams}>,
 *   offline: boolean, config: object|null, rpc: Record<string, Function>, tables: Record<string, Function>,
 *   functions: Record<string, Function> }}
 */
export function createFakeSupabase() {
  const server = {
    calls: [],
    offline: false,
    config: { url: SUPABASE_URL, anonKey: 'fixture-publishable-key' },
    rpc: {},
    tables: {},
    functions: {},
  };
  server.fetch = async (input, init = {}) => {
    const url = String(typeof input === 'string' ? input : input.url);
    if (server.offline) throw new TypeError('Failed to fetch');
    if (url.endsWith('config.json')) {
      return server.config ? json(server.config) : new Response('not found', { status: 404 });
    }
    const parsed = new URL(url);
    const method = String(init.method || 'GET').toUpperCase();
    let body = null;
    try { body = init.body ? JSON.parse(init.body) : null; } catch { body = init.body; }
    const call = { method, path: parsed.pathname, body, query: parsed.searchParams };
    server.calls.push(call);
    const rpc = parsed.pathname.match(/\/rest\/v1\/rpc\/([^/]+)$/);
    if (rpc) {
      const handler = server.rpc[rpc[1]];
      return handler ? handler(call, json) : json({ message: `no fixture for rpc ${rpc[1]}` }, 404);
    }
    const table = parsed.pathname.match(/\/rest\/v1\/([^/]+)$/);
    if (table) {
      const handler = server.tables[table[1]];
      return handler ? handler(call, json) : json([]);
    }
    const fn = parsed.pathname.match(/\/functions\/v1\/([^/]+)$/);
    if (fn) {
      const handler = server.functions[fn[1]];
      return handler ? handler(call, json) : json({ error: 'no fixture' }, 404);
    }
    return json({ message: 'unexpected request' }, 500);
  };
  return server;
}

/** Set navigator.onLine for the code under test. */
export function setOnline(value) {
  if (!globalThis.navigator) Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
  Object.defineProperty(globalThis.navigator, 'onLine', { value, configurable: true });
}
