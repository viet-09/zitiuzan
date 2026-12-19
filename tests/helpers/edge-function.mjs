// Load a real Supabase Edge Function handler into Node for a test.
//
// esbuild bundles supabase/functions/<name>/index.ts together with the
// _shared modules it imports, replaces the esm.sh supabase-js import with a
// stub that hands back whatever client the test supplies, and runs the result
// in a fresh VM context with a fake Deno. The handler under test is the code
// that ships — only the network edges are swapped out.
import { buildSync } from 'esbuild';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

const cache = new Map();

function bundle(name) {
  if (cache.has(name)) return cache.get(name);
  const dir = path.resolve(`supabase/functions/${name}`);
  const source = readFileSync(path.join(dir, 'index.ts'), 'utf8').replace(
    /^import \{ createClient \} from 'https:\/\/esm\.sh\/@supabase\/supabase-js[^']*';$/m,
    'const createClient = (...args) => globalThis.__createClient(...args);',
  );
  if (!source.includes('globalThis.__createClient')) throw new Error(`${name}: supabase-js import not found`);
  const result = buildSync({
    stdin: { contents: source, loader: 'ts', resolveDir: dir, sourcefile: `${name}/index.ts` },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'neutral',
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  cache.set(name, code);
  return code;
}

/**
 * @param {string} name the function's folder under supabase/functions
 * @param {{ createClient: (url: string, key: string, options?: object) => unknown, env?: Record<string, string>, fetch?: typeof fetch, now?: () => number }} deps
 *   `now` replaces Date.now inside the function, for deadline tests
 * @returns {(req: Request) => Promise<Response>}
 */
export function loadEdgeFunction(name, { createClient, env = {}, fetch: fakeFetch, now } = {}) {
  const ClockDate = now ? class extends Date { static now() { return now(); } } : Date;
  let handler = null;
  const defaults = { SUPABASE_URL: 'https://fixture.invalid', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service', GEMINI_API_KEY: 'AIzaFIXTUREKEY000' };
  const context = {
    __createClient: createClient,
    Deno: {
      env: { get: (key) => (key in env ? env[key] : defaults[key]) },
      serve: (fn) => { handler = fn; },
    },
    Request, Response, Headers, URL, AbortSignal, JSON, Math, Date: ClockDate, Map, Set, Promise, Array, Object, Number, String, Boolean, Error,
    // v58: the proxy hashes prompts and cache keys with Web Crypto.
    crypto: globalThis.crypto, TextEncoder, Uint8Array, Intl,
    console: { log() {}, warn() {}, error() {} },
    fetch: fakeFetch ?? (async () => { throw new Error('network disabled in tests'); }),
  };
  context.globalThis = context;
  runInNewContext(bundle(name), context);
  if (!handler) throw new Error(`${name} did not call Deno.serve`);
  return handler;
}

/** A POST with a bearer token and a JSON body. */
export function post(body, headers = {}) {
  return new Request('https://fixture.invalid/fn', {
    method: 'POST',
    headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
