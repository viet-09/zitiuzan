// supabase/functions/_shared/proxy-request.js
// Size limits and validation for a gemini-proxy request body.
//
// The proxy used to clamp silently: an oversized history was sliced, a 50 MB
// audio string was cut mid-base64 (and so corrupted), a schema of any size was
// forwarded. Clamping is still how the proxy trims what it forwards, so the
// deployed client keeps working unchanged, but a body far beyond anything the
// app sends is now refused outright with a clear 413/400 before it costs a
// database round trip or a Gemini call.
//
// Plain JavaScript so Deno bundles it into the function and Node tests import
// the very same file (tests/gemini-proxy-request.test.mjs).

export const PROXY_LIMITS = Object.freeze({
  /** Whole request body, in characters. Audio dominates: 8M base64 ≈ 6 MB. */
  maxBodyChars: 9_000_000,
  /** Hard ceilings: above these the request is refused (413). */
  maxSystemChars: 32_000,
  maxUserChars: 32_000,
  // The tutor still sends its whole stored conversation; this is far above any
  // real chat, while the body cap above bounds the bytes either way.
  maxHistoryEntries: 2_000,
  maxHistoryTurnChars: 32_000,
  maxSchemaChars: 8_000,
  maxSchemaDepth: 12,
  maxAudioBase64Chars: 8_000_000,
  maxMimeTypeChars: 80,
  /** v58: the structured context a mode request carries (tutor-modes.js bounds each field). */
  maxContextChars: 16_000,
  maxModeChars: 40,
  /** What is actually forwarded to Gemini (unchanged from before). */
  forwardTextChars: 4_000,
  forwardHistoryTurns: 40,
});

const AUDIO_MIME = /^audio\/[a-z0-9.+-]+(\s*;\s*[a-z0-9.+-]+=[a-z0-9."+-]+)*$/i;
const BASE64 = /^[A-Za-z0-9+/=_-]+$/;

/** @returns {{ ok: false, status: number, error: string }} */
function refuse(status, error) {
  return { ok: false, status, error };
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function depthOf(value, depth = 0) {
  if (depth > PROXY_LIMITS.maxSchemaDepth) return depth;
  if (value === null || typeof value !== 'object') return depth;
  let max = depth;
  for (const child of Object.values(value)) {
    max = Math.max(max, depthOf(child, depth + 1));
    if (max > PROXY_LIMITS.maxSchemaDepth) break;
  }
  return max;
}

/**
 * Read a JSON body, refusing one that is larger than `maxChars` before parsing.
 * @param {Request} req
 * @param {number} [maxChars]
 * @returns {Promise<{ ok: true, value: unknown } | { ok: false, status: number, error: string }>}
 */
export async function readJsonBody(req, maxChars = PROXY_LIMITS.maxBodyChars) {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxChars * 4) {
    return refuse(413, `Request body too large (max ${maxChars} characters)`);
  }
  let text;
  try {
    text = await req.text();
  } catch {
    return refuse(400, 'Body must be JSON');
  }
  if (text.length > maxChars) return refuse(413, `Request body too large (max ${maxChars} characters)`);
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return refuse(400, 'Body must be JSON');
  }
}

function optionalText(value, field, max) {
  if (value === undefined || value === null) return { ok: true, value: '' };
  if (typeof value !== 'string') return refuse(400, `\`${field}\` must be a string`);
  if (value.length > max) return refuse(413, `\`${field}\` is too long (max ${max} characters)`);
  return { ok: true, value: value.slice(0, PROXY_LIMITS.forwardTextChars) };
}

/**
 * Validate a parsed gemini-proxy body and reduce it to what is forwarded.
 *
 * @param {unknown} raw
 * @returns {{ ok: true, value: {
 *     system: string,
 *     history: Array<{ role: 'user'|'model', text: string }>,
 *     userText: string,
 *     schema: Record<string, unknown> | null,
 *     audio: { mimeType: string, base64: string } | null,
 *     mode: string,
 *     context: Record<string, unknown> | null,
 *   } } | { ok: false, status: number, error: string }}
 */
export function validateProxyBody(raw) {
  if (!isPlainObject(raw)) return refuse(400, 'Body must be a JSON object');

  const system = optionalText(raw.system, 'system', PROXY_LIMITS.maxSystemChars);
  if (!system.ok) return system;
  const user = optionalText(raw.user, 'user', PROXY_LIMITS.maxUserChars);
  if (!user.ok) return user;

  let history = [];
  if (raw.history !== undefined && raw.history !== null) {
    if (!Array.isArray(raw.history)) return refuse(400, '`history` must be an array');
    if (raw.history.length > PROXY_LIMITS.maxHistoryEntries) {
      return refuse(413, `\`history\` is too long (max ${PROXY_LIMITS.maxHistoryEntries} turns; only the last ${PROXY_LIMITS.forwardHistoryTurns} are used)`);
    }
    for (const turn of raw.history) {
      if (isPlainObject(turn) && typeof turn.text === 'string' && turn.text.length > PROXY_LIMITS.maxHistoryTurnChars) {
        return refuse(413, `A \`history\` turn is too long (max ${PROXY_LIMITS.maxHistoryTurnChars} characters)`);
      }
    }
    history = raw.history
      .slice(-PROXY_LIMITS.forwardHistoryTurns)
      .filter(isPlainObject)
      .map((turn) => ({
        role: turn.role === 'model' ? 'model' : 'user',
        text: typeof turn.text === 'string' ? turn.text.slice(0, PROXY_LIMITS.forwardTextChars) : '',
      }))
      .filter((turn) => turn.text !== '');
  }

  let schema = null;
  if (raw.schema !== undefined && raw.schema !== null) {
    if (!isPlainObject(raw.schema)) return refuse(400, '`schema` must be a JSON object');
    if (JSON.stringify(raw.schema).length > PROXY_LIMITS.maxSchemaChars) {
      return refuse(413, `\`schema\` is too large (max ${PROXY_LIMITS.maxSchemaChars} characters)`);
    }
    if (depthOf(raw.schema) > PROXY_LIMITS.maxSchemaDepth) {
      return refuse(400, `\`schema\` is nested too deeply (max ${PROXY_LIMITS.maxSchemaDepth} levels)`);
    }
    schema = raw.schema;
  }

  let audio = null;
  if (raw.audio !== undefined && raw.audio !== null) {
    if (!isPlainObject(raw.audio)) return refuse(400, '`audio` must be an object');
    const { base64, mimeType } = raw.audio;
    if (typeof base64 !== 'string' || !base64) return refuse(400, 'audio.base64 is required when audio is provided');
    if (base64.length > PROXY_LIMITS.maxAudioBase64Chars) {
      return refuse(413, `audio.base64 is too large (max ${PROXY_LIMITS.maxAudioBase64Chars} characters)`);
    }
    if (!BASE64.test(base64)) return refuse(400, 'audio.base64 must be base64');
    let mime = 'audio/webm';
    if (mimeType !== undefined && mimeType !== null && mimeType !== '') {
      if (typeof mimeType !== 'string' || mimeType.length > PROXY_LIMITS.maxMimeTypeChars || !AUDIO_MIME.test(mimeType.trim())) {
        return refuse(400, 'audio.mimeType must be an audio/* type');
      }
      mime = mimeType.trim();
    }
    audio = { mimeType: mime, base64 };
  }

  let mode = '';
  if (raw.mode !== undefined && raw.mode !== null && raw.mode !== '') {
    if (typeof raw.mode !== 'string' || raw.mode.length > PROXY_LIMITS.maxModeChars) return refuse(400, '`mode` must be a short string');
    mode = raw.mode;
  }
  let context = null;
  if (raw.context !== undefined && raw.context !== null) {
    if (!isPlainObject(raw.context)) return refuse(400, '`context` must be a JSON object');
    if (JSON.stringify(raw.context).length > PROXY_LIMITS.maxContextChars) {
      return refuse(413, `\`context\` is too large (max ${PROXY_LIMITS.maxContextChars} characters)`);
    }
    context = raw.context;
  }

  // A v58 mode request may open a conversation with no text of the learner's
  // own (the server writes the opening request); a v57 request may not.
  if (!mode && !user.value && !audio) return refuse(400, 'Provide at least `user` text or `audio`');

  return { ok: true, value: { system: system.value, history, userText: user.value, schema, audio, mode, context } };
}
