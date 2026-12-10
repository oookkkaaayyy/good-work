import test from 'node:test';
import assert from 'node:assert/strict';
import { mayCreateSelfServiceProfile, resolveOwnerProfiles } from './profile-initialization.js';

const denied = { code: '42501', message: 'Good Work owner access required' };

test('expected owner-only denial is ordinary member access; owners remain recognized', () => {
  assert.deepEqual(resolveOwnerProfiles({ data: null, error: denied }), { ok: true, owner: false, profiles: [] });
  assert.deepEqual(resolveOwnerProfiles({ data: [{ id: 'owner' }], error: null }), { ok: true, owner: true, profiles: [{ id: 'owner' }] });
});

test('only the exact code and message are treated as expected denial', () => {
  for (const error of [{ code: '42501', message: 'different denial' }, { code: 'PGRST301', message: denied.message }, { code: '08006', message: 'connection failure' }]) {
    assert.equal(resolveOwnerProfiles({ data: null, error }).ok, false);
  }
});

test('profile creation requires a successful empty member lookup', () => {
  assert.equal(mayCreateSelfServiceProfile(false, { data: [], error: null }), true);
  assert.equal(mayCreateSelfServiceProfile(false, { data: null, error: { code: '08006' } }), false);
  assert.equal(mayCreateSelfServiceProfile(false, { data: [{ id: 'member' }], error: null }), false);
  assert.equal(mayCreateSelfServiceProfile(true, { data: [], error: null }), false);
});
