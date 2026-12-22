// The learner's name and picture on this device: kept when storage is full, gone with their session.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const storage = createFakeStorage();
globalThis.localStorage = storage;
globalThis.window = new EventTarget();
const { getProfile, getProfileStorageStatus, saveProfile, PROFILE_UPDATED_EVENT } = await import('../js/profile.js');
const { clearUserScopedStorage } = await import('../js/account-storage.js');

test('a save that does not fit is still the profile of this page, and says so', () => {
  saveProfile({ name: 'Lan', avatarType: 'preset', avatarData: 'fox' });
  const { setItem } = storage;
  storage.setItem = () => { throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); };
  saveProfile({ name: 'Minh', avatarType: 'preset', avatarData: 'rabbit' });
  storage.setItem = setItem;
  assert.equal(getProfile().name, 'Minh', 'not the older copy still stored');
  assert.equal(getProfileStorageStatus().persistent, false);
  saveProfile({ ...getProfile(), name: 'Mai' });
  assert.deepEqual([getProfile().name, getProfileStorageStatus().persistent], ['Mai', true]);
});

test('the account is told what the learner changed, and nothing else', () => {
  const told = [];
  const listen = (event) => told.push(event.detail.change);
  window.addEventListener(PROFILE_UPDATED_EVENT, listen);
  saveProfile({ name: 'Mai', avatarType: 'preset', avatarData: 'rabbit' });
  told.length = 0;
  // A new pet, maybe before the account's name has arrived, or while another device renames.
  saveProfile({ ...getProfile(), avatarData: 'fox' });
  saveProfile({ ...getProfile(), name: 'Lan' });
  saveProfile(getProfile());
  saveProfile({ ...getProfile(), name: 'Minh' }, { own: false });
  window.removeEventListener(PROFILE_UPDATED_EVENT, listen);
  assert.deepEqual(told, [{ avatarType: 'preset', avatarData: 'fox' }, { displayName: 'Lan' }, {}, {}]);
});

test('a session that ends takes the name and picture off the page', () => {
  saveProfile({ name: 'Mai', avatarType: 'preset', avatarData: 'rabbit' });
  let shown = null;
  window.addEventListener(PROFILE_UPDATED_EVENT, (event) => { shown = event.detail; });
  clearUserScopedStorage(storage, { keepQueues: true });
  assert.equal(shown.profile.name, '');
  assert.equal(shown.profile.avatarData, 'fox');
  assert.deepEqual(shown.change, {}, 'not sent to the account as a change');
  assert.equal(getProfile().name, '');
});
