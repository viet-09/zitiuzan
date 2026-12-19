// A reload in a tab that chose "Xem thử" enters preview before the first render,
// unless the tab now holds a session (signed in meanwhile in another tab).
import test from 'node:test';
import assert from 'node:assert/strict';

class MemoryStorage {
  constructor(initial = {}) { this.values = new Map(Object.entries(initial)); }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

async function freshModule(session, local) {
  globalThis.sessionStorage = new MemoryStorage(session);
  globalThis.localStorage = new MemoryStorage(local);
  return import(`../js/preview-mode.js?case=${Math.random()}`);
}

test('no preview choice: nothing happens', async () => {
  const mod = await freshModule({}, {});
  assert.equal(mod.resumeChosenPreview(), false);
  assert.equal(mod.isPreview(), false);
});

test('a tab that chose preview and holds no session resumes it at once', async () => {
  const mod = await freshModule({ n2_preview_v1: '1' }, { n2_progress_v2: '{"g1d1":true}' });
  assert.equal(mod.resumeChosenPreview(), true);
  assert.equal(mod.isPreview(), true);
  assert.equal(mod.resumeChosenPreview(), false, 'idempotent');
});

test('a tab that chose preview but now holds a session waits for the account check', async () => {
  const mod = await freshModule({ n2_preview_v1: '1' }, { n2_sb_session: '{}' });
  assert.equal(mod.resumeChosenPreview(), false);
  assert.equal(mod.isPreview(), false);
});
