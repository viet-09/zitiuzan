// Stands in for @supabase/realtime-js and @supabase/storage-js in vendor/supabase.js (scripts/build-vendor.mjs).
// The app uses neither, and they were half of that file, which every first visit downloads. The client still
// tells realtime about each new token; anything else (sb.channel(), sb.storage.from()) throws at once.
export class RealtimeClient { setAuth() {} }
export class StorageClient {}
export class StorageApiError extends Error {}
