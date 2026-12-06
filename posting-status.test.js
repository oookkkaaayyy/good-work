import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPostingObservation, isCurrentMatch, mergePostingStatuses, recommendationDisposition } from './posting-status.js';

test('current posting checks are matched to the exact URL', () => {
  const rows = [{ source_url: 'https://jobs.example/open' }, { source_url: 'https://jobs.example/closed' }];
  const result = mergePostingStatuses(rows, [
    { url: 'https://jobs.example/open', open: true, status: 'open' },
    { url: 'https://jobs.example/closed', open: false, status: 'closed' },
  ]);
  assert.deepEqual(result.map(row => row.posting_status), ['open', 'closed']);
});

test('missing, unavailable, and invalid results are never labeled open', () => {
  const rows = [{ source_url: 'https://jobs.example/a' }, { source_url: 'https://jobs.example/b' }, { source_url: 'https://jobs.example/c' }];
  const result = mergePostingStatuses(rows, [
    { url: rows[0].source_url, unavailable: true, status: 'unavailable' },
    { url: rows[1].source_url, status: 'invalid_url' },
  ]);
  assert.deepEqual(result.map(row => row.posting_status), ['unconfirmed', 'unconfirmed', 'unconfirmed']);
});

test('unknown status is not treated as proof that a posting is closed', () => {
  const rows = [{ source_url: 'https://jobs.example/unknown' }, { source_url: 'https://jobs.example/expired' }];
  const result = mergePostingStatuses(rows, [
    { url: rows[0].source_url, open: false, status: 'unknown' },
    { url: rows[1].source_url, open: false, status: 'expired' },
  ]);
  assert.deepEqual(result.map(row => row.posting_status), ['unconfirmed', 'closed']);
});

test('closed unreviewed jobs are not current matches, while saved history remains accessible', () => {
  assert.equal(isCurrentMatch({ posting_status: 'closed' }), false);
  assert.equal(isCurrentMatch({ posting_status: 'closed', feedback: 'interested' }), true);
  assert.equal(isCurrentMatch({ posting_status: 'closed', application_note: 'Followed up' }), true);
  assert.equal(isCurrentMatch({ posting_status: 'closed', application_packet_id: 'packet-1' }), true);
  assert.equal(isCurrentMatch({ posting_status: 'unconfirmed' }), true);
  assert.equal(isCurrentMatch({ posting_status: 'open' }), true);
});

test('unavailable or contradictory provider results never reopen a posting', () => {
  const rows = [{ source_url: 'https://jobs.example/a' }, { source_url: 'https://jobs.example/b' }];
  const result = mergePostingStatuses(rows, [
    { url: rows[0].source_url, unavailable: true, open: true, status: 'open' },
    { url: rows[1].source_url, open: true, status: 'closed' },
  ]);
  assert.deepEqual(result.map(row => row.posting_status), ['unconfirmed', 'closed']);
});

test('only newer authoritative observations change a posting record', () => {
  const prior = { jobKey: 'ats:acme:42', verification: 'open', lastVerifiedAt: '2026-12-05T12:00:00Z', lastAttemptAt: '2026-12-05T12:00:00Z', description: 'Complete employer description' };
  assert.deepEqual(applyPostingObservation(prior, { jobKey: 'missing', status: 'closed', authoritative: true, at: '2026-12-06T12:00:00Z' }), prior);
  assert.equal(applyPostingObservation(prior, { jobKey: prior.jobKey, status: 'open', authoritative: false, at: '2026-12-06T12:00:00Z' }).verification, 'unknown');
  const closed = applyPostingObservation(prior, { jobKey: prior.jobKey, status: 'closed', authoritative: true, at: '2026-12-06T12:00:00Z' });
  assert.equal(closed.closedAt, '2026-12-06T12:00:00Z');
  assert.deepEqual(applyPostingObservation(closed, { jobKey: prior.jobKey, status: 'open', authoritative: true, at: '2026-12-05T13:00:00Z' }), closed);
  assert.equal(applyPostingObservation(closed, { jobKey: prior.jobKey, status: 'unavailable', at: '2026-12-07T12:00:00Z' }).verification, 'closed');
  assert.deepEqual(applyPostingObservation({}, { jobKey: '', status: 'open', authoritative: true, at: '2026-12-06T12:00:00Z' }), {});
});

test('freshness disposition keeps saved history and unsupported jobs out of recommendations', () => {
  const now = '2026-12-06T12:00:00Z';
  const fresh = { verification: 'open', lastVerifiedAt: '2026-12-04T12:00:00Z' };
  assert.deepEqual(recommendationDisposition(fresh, { eligibility: 'eligible', fitEvidence: true }, now), { lane: 'recommended', status: 'open' });
  assert.deepEqual(recommendationDisposition({ ...fresh, lastVerifiedAt: '2026-11-20T12:00:00Z' }, { eligibility: 'eligible', fitEvidence: true }, now), { lane: 'review', status: 'unconfirmed' });
  assert.deepEqual(recommendationDisposition({ verification: 'closed', closedAt: now }, { userHistory: true }, now), { lane: 'saved', status: 'closed' });
  assert.deepEqual(recommendationDisposition(fresh, { userHistory: true }, '2026-12-20T12:00:00Z'), { lane: 'saved', status: 'unconfirmed' });
  assert.deepEqual(recommendationDisposition(fresh, { eligibility: 'exclude', fitEvidence: true }, now), { lane: 'hidden', status: 'ineligible' });
  assert.deepEqual(recommendationDisposition(fresh, { eligibility: 'eligible', fitEvidence: true }, now, Number.NaN), { lane: 'review', status: 'unconfirmed' });
});
