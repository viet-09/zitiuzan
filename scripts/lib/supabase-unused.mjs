// Stands in for @supabase/realtime-js and @supabase/storage-js in vendor/supabase.js (scripts/build-vendor.mjs).
// The app uses neither, and they were half of that file, which every first visit downloads. The client still
// tells realtime about each new token; anything else (sb.channel(), sb.storage.from()) throws at once.
export class RealtimeClient { setAuth() {} }
export class StorageClient {}
export class StorageApiError extends Error {}

// Also stands in for two parts of @supabase/auth-js: passkeys (lib/webauthn) and Ethereum wallets. The app signs in
// with Google only. Its admin part looks just as unused but is not: signing out calls it.
export class WebAuthnApi {}
export const webAuthnAbortService = {};
export const browserSupportsWebAuthn = () => false;
const unavailable = () => { throw new Error('Left out of vendor/supabase.js (scripts/lib/supabase-unused.mjs)'); };
export {
  unavailable as createCredential, unavailable as getCredential,
  unavailable as deserializeCredentialCreationOptions, unavailable as deserializeCredentialRequestOptions,
  unavailable as serializeCredentialCreationResponse, unavailable as serializeCredentialRequestResponse,
  unavailable as createSiweMessage, unavailable as fromHex, unavailable as getAddress, unavailable as toHex,
};
