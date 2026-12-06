import assert from 'node:assert/strict';
import test from 'node:test';
import { mergePostingStatuses, applyPostingObservation, recommendationDisposition } from './posting-status.js';

const now = '2026-12-06T12:00:00Z';
const job = { jobKey: 'employer:123', verification: 'open', lastVerifiedAt: now };
const match = { eligibility: 'eligible', fitEvidence: true };

test('contradictory and missing-identity responses cannot promote postings', () => {
  const row = { source_url: 'https://employer.test/123' };
  assert.equal(mergePostingStatuses([row], [{ url: row.source_url, open: true, unavailable: true }])[0].posting_status, 'unconfirmed');
  assert.equal(mergePostingStatuses([row], [{ url: row.source_url, open: true, status: 'closed' }])[0].posting_status, 'closed');
  assert.equal(mergePostingStatuses([{}], [{ open: true }])[0].posting_status, 'unconfirmed');
  assert.equal(mergePostingStatuses([row], [{ url: row.source_url, status: 'open' }])[0].posting_status, 'open');
});

test('observation requires posting identity and closure survives unavailable retries', () => {
  assert.deepEqual(applyPostingObservation({}, { status: 'open', authoritative: true, at: now }), {});
  const closed = { ...job, verification: 'closed', closedAt: now };
  assert.equal(applyPostingObservation(closed, { jobKey: job.jobKey, status: 'unavailable', at: '2026-12-07T12:00:00Z' }).verification, 'closed');
  assert.equal(applyPostingObservation(job, { jobKey: job.jobKey, status: 'open', authoritative: true, at: now }).verification, 'open');
});

test('saved history shows current closure and freshness truthfully', () => {
  const saved = { userHistory: true };
  assert.deepEqual(recommendationDisposition({ ...job, closedAt: now, verification: 'unknown' }, saved, now), { lane: 'saved', status: 'closed' });
  assert.deepEqual(recommendationDisposition(job, saved, '2026-12-20T12:00:00Z'), { lane: 'saved', status: 'unconfirmed' });
  assert.deepEqual(recommendationDisposition(job, saved, now), { lane: 'saved', status: 'open' });
});

test('invalid freshness policy fails safe', () => {
  for (const maxAge of [NaN, 0, -1]) assert.deepEqual(recommendationDisposition(job, match, now, maxAge), { lane: 'review', status: 'unconfirmed' });
  assert.deepEqual(recommendationDisposition(job, match, now), { lane: 'recommended', status: 'open' });
  assert.deepEqual(recommendationDisposition({ ...job, closedAt: now }, match, now), { lane: 'hidden', status: 'closed' });
  assert.deepEqual(recommendationDisposition(job, { ...match, eligibility: 'exclude' }, now), { lane: 'hidden', status: 'ineligible' });
});
