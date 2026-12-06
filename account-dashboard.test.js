import test from 'node:test';
import assert from 'node:assert/strict';
import { accountStatus, accountSummary, filterAccounts, setupProgress } from './account-dashboard.js';

const rows = [
  { account_email: 'ready@example.com', display_name: 'Ready Person', setup_complete: true, profile_key: 'ready', last_sign_in_at: '2026-12-02T10:00:00Z' },
  { account_email: 'working@example.com', display_name: 'Working Person', setup_complete: false, profile_key: 'working', last_sign_in_at: '2026-12-02T09:00:00Z', setup_percent: 50, access_status: 'active' },
  { account_email: 'pending@example.com', display_name: '', setup_complete: false, profile_key: null, last_sign_in_at: '2026-12-02T08:00:00Z' },
  { account_email: 'new@example.com', display_name: '', setup_complete: false, profile_key: null, last_sign_in_at: null },
];

test('classifies setup states from available account fields', () => {
  assert.deepEqual(rows.map(accountStatus), ['complete', 'in-progress', 'setup-pending', 'not-started']);
});

test('summarizes setup and sign-in counts without double-counting states', () => {
  assert.deepEqual(accountSummary(rows), { total: 4, complete: 1, inProgress: 1, needsProfile: 2, stepsSkipped: 0, paused: 0, removed: 0, neverSignedIn: 1 });
});

test('filters by setup state and searches email or profile name', () => {
  assert.deepEqual(filterAccounts(rows, '', 'needs-setup').map(row => row.account_email), ['working@example.com', 'pending@example.com', 'new@example.com']);
  assert.deepEqual(filterAccounts(rows, '', 'in-progress').map(row => row.account_email), ['working@example.com']);
  assert.deepEqual(filterAccounts(rows, 'working person').map(row => row.account_email), ['working@example.com']);
  assert.deepEqual(filterAccounts(rows, 'new', 'never-signed-in').map(row => row.account_email), ['new@example.com']);
});

test('reports honest setup steps, counts skipped separately, and completes from saved profile data', () => {
  const progress = setupProgress({ constraints_json: {
    work_preferences: 'Pittsburgh, PA',
    career_interests: { location: ['Remote'], product_settings: { setup_steps: { interests: 'skipped' } } },
  } }, null, { resume_profile: { status: 'skipped' } });
  assert.equal(progress.percent, 50);
  assert.equal(progress.completed, 2);
  assert.equal(progress.skipped, 2);
  assert.deepEqual(progress.steps.map(step => step.status), ['complete', 'complete', 'skipped', 'skipped']);
  assert.deepEqual(progress.remaining, []);
});

test('real saved answers take precedence over an old skipped marker', () => {
  const progress = setupProgress({ constraints_json: {
    career_interests: { location_notes: 'Pittsburgh, PA', location: ['Hybrid'], interests: ['Office & coordination'], product_settings: { setup_steps: { interests: 'skipped' } } },
  } }, { id: 'resume' });
  assert.equal(progress.percent, 100);
  assert.equal(progress.skipped, 0);
  assert.equal(progress.resolved, true);
});

test('account controls remain explicit and filterable', () => {
  assert.equal(accountStatus({ access_status: 'paused' }), 'paused');
  assert.equal(accountStatus({ access_status: 'removed' }), 'removed');
  assert.deepEqual(filterAccounts([{ account_email: 'paused@example.com', access_status: 'paused' }], '', 'paused').map(x => x.account_email), ['paused@example.com']);
});
