// supabase/functions/_shared/legacy-prompts.js
// A v57 web app sends gemini-proxy a raw system prompt. From v58 the proxy
// builds every prompt itself (tutor-modes.js), so a raw prompt is accepted
// only during the transition, and only when it is one of the v57 app's own
// templates, recognised by its SHA-256:
//
//   - the tutor persona (its fixed first 1,000 characters; v57 appended the
//     lesson, memory and weaknesses after it),
//   - the tutor's memory summary, the lesson's tap-a-word explanation,
//   - the voice role-play prompt of each of the 8 topics, and its review.
//
// The matched request is then answered with the SERVER's prompt for that
// mode, never with the text the browser sent: a v57 tutor chat keeps working
// (without its lesson context), and an altered prompt is refused with a
// Vietnamese message asking the learner to reload the app.
//
// Switch the transition off with the AI_LEGACY_PROMPTS secret:
//   supabase secrets set AI_LEGACY_PROMPTS=off
//
// Plain JavaScript so Deno bundles it and Node tests import the very same file
// (tests/tutor-modes.test.mjs recomputes every digest from js/tutor-prompt.js).

export const OUTDATED_CLIENT_MESSAGE = 'Ứng dụng trên máy bạn là bản cũ nên gia sư AI chưa trả lời được. Hãy tải lại trang (trên điện thoại: đóng hẳn app rồi mở lại) để cập nhật, rồi thử lại.';

/** The v57 tutor persona: its first `length` characters hash to `digest`. */
export const LEGACY_TUTOR_PREFIX = Object.freeze({ length: 1000, digest: '8f3a1e7ad53a90c828203d134f848d1c07087894a4fcdf2d9c06a02d8e6a92bd' });

/** Whole v57 system prompts and the mode the server answers them with. */
export const LEGACY_SYSTEMS = Object.freeze({
  '5d1e9d4cfa9aba2871e53078a3eaf4ad224d85e21e3507a3ade8803f95e336c4': { mode: 'tutor.memory' },
  a3f165fb02d5b7edbb0a8fd1856706a1bfbc94fff982f55cf36902ecac69b669: { mode: 'legacy.explain' },
  be7d92546ac04011ef19c0fca2dee91c6ef7adc412472fbec5f2f1a9b044276d: { mode: 'voice.review', schema: 'review' },
  '23a47e267095622293df1bbdbe58ad3a17cd5564016698d98d76c2360cf67860': { mode: 'voice', topicId: 'daily' },
  '79b12ee96f2bac0af92905397b52cc0a265425c816e38be019b1bfcdb64630b6': { mode: 'voice', topicId: 'travel' },
  fb720cfeadea93e7f6acb1fbde725512093624b44a8246354af04d5a689b7ee0: { mode: 'voice', topicId: 'work' },
  e95ae64a682eb6312dc5ac8e4becd6e5f6898d89a12e46ed80fa17d76f116f44: { mode: 'voice', topicId: 'shopping' },
  '30cdb3e29bdb1eb49cce307aebc284abc172abec6ec5689b840485d0fba67278': { mode: 'voice', topicId: 'restaurant' },
  '195cac505868b115c9c1b26a40123d8ece39b6b33b36e3c1960aec7c07a0eb8c': { mode: 'voice', topicId: 'hobby' },
  '032a176064c69e0896fa016638ea6554822ed311037bb452e69de3c37b33760c': { mode: 'voice', topicId: 'health' },
  a51aee39feaa5415c3cc95659532939df0ea8d5d187cfe3728a6a6ee479fc7a7: { mode: 'voice', topicId: 'free' },
});

/** The v57 response schemas, by digest of their JSON. */
export const LEGACY_SCHEMAS = Object.freeze({
  opening: '34c549bbd626c25d82c7a4b95f89bb28a3cd401564d575ebefbe2b38067864d5',
  turn: 'bfccd7e88b1eec7c950b632b454648c994c689496a561f287540f6dc6deab1f6',
  review: '635ae76ed544dd8e859b2432c32c5f1d4ec30548633f4fbfb65c03810f84f7e1',
});

/** SHA-256 of a string, as lowercase hex (Web Crypto: Deno and Node alike). */
export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Whether the transition is on for this environment (AI_LEGACY_PROMPTS, default on). */
export function legacyPromptsEnabled(env = /** @type {any} */ (globalThis).Deno?.env) {
  return String(env?.get?.('AI_LEGACY_PROMPTS') ?? '').trim().toLowerCase() !== 'off';
}

/**
 * The server mode a v57 request maps to, or null when its prompt is not one of
 * the v57 templates (or its schema is not the one that template used).
 *
 * @param {{ system: string, schema: object|null, audio: object|null }} body the validated legacy fields
 * @returns {Promise<{ mode: string, context: Record<string, unknown> } | null>}
 */
export async function matchLegacyRequest({ system, schema, audio }) {
  if (typeof system !== 'string' || !system) return null;
  const schemaDigest = schema ? await sha256Hex(JSON.stringify(schema)) : '';
  if (system.length >= LEGACY_TUTOR_PREFIX.length
    && await sha256Hex(system.slice(0, LEGACY_TUTOR_PREFIX.length)) === LEGACY_TUTOR_PREFIX.digest) {
    return schema || audio ? null : { mode: 'tutor.chat', context: {} };
  }
  const known = LEGACY_SYSTEMS[await sha256Hex(system)];
  if (!known) return null;
  if (known.mode === 'voice') {
    if (audio) return schemaDigest === LEGACY_SCHEMAS.turn ? { mode: 'voice.audio', context: { topicId: known.topicId } } : null;
    return schemaDigest === LEGACY_SCHEMAS.opening ? { mode: 'voice.turn', context: { topicId: known.topicId } } : null;
  }
  if (audio) return null;
  if (known.schema) return schemaDigest === LEGACY_SCHEMAS[known.schema] ? { mode: known.mode, context: {} } : null;
  return schema ? null : { mode: known.mode, context: {} };
}
