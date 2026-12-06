export function mergePostingStatuses(rows = [], results = []) {
  const byUrl = new Map((Array.isArray(results) ? results : []).filter(result => typeof result?.url === 'string' && result.url.trim()).map(result => [result.url, result]));
  return (Array.isArray(rows) ? rows : []).map(row => {
    const result = byUrl.get(row?.source_url);
    const sourceStatus = String(result?.status || '').toLowerCase();
    const status = result?.unavailable === true ? 'unconfirmed'
      : ['closed', 'expired', 'filled', 'not_found', 'removed', 'inactive'].includes(sourceStatus) ? 'closed'
        : result?.open === true || sourceStatus === 'open' ? 'open' : 'unconfirmed';
    return { ...row, posting_status: status, posting_checked_at: result?.checkedAt || null };
  });
}

export function isCurrentMatch(row) {
  return row?.posting_status !== 'closed' || Boolean(row.feedback);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const VERIFIED_STATUSES = new Set(['open', 'closed', 'unavailable']);

// Applies only an employer-source observation for the same normalized posting.
// Provider results may help discovery but cannot reopen, close, or overwrite a
// verified record by themselves.
export function applyPostingObservation(previous = {}, observation) {
  const next = { ...previous };
  if (typeof previous.jobKey !== 'string' || !previous.jobKey.trim() || !observation || observation.jobKey !== previous.jobKey || !VERIFIED_STATUSES.has(observation.status)) return next;
  const observedAt = Date.parse(observation.at);
  if (!Number.isFinite(observedAt)) return next;
  const priorAttempt = Date.parse(previous.lastAttemptAt);
  if (Number.isFinite(priorAttempt) && observedAt < priorAttempt) return next;

  next.lastAttemptAt = observation.at;
  if (observation.status === 'unavailable' || observation.authoritative !== true) {
    next.verification = previous.closedAt ? 'closed' : 'unknown';
    return next;
  }

  const priorVerified = Date.parse(previous.lastVerifiedAt);
  if (Number.isFinite(priorVerified) && observedAt < priorVerified) return { ...previous };
  next.lastVerifiedAt = observation.at;
  next.verification = observation.status;
  next.closedAt = observation.status === 'closed' ? (previous.closedAt || observation.at) : null;
  if (observation.status === 'open' && observation.complete === true && typeof observation.description === 'string' && observation.description.trim()) {
    next.description = observation.description.trim();
    next.descriptionVerifiedAt = observation.at;
  }
  return next;
}

// One disposition for manual and scheduled discovery. User history remains
// visible, but an unverified, stale, unsupported, or hard-ineligible role is
// never promoted as a current recommendation.
export function recommendationDisposition(job = {}, match = {}, now = new Date().toISOString(), maxAgeDays = 7) {
  const closed = Boolean(job.closedAt) || job.verification === 'closed';
  const verifiedAt = Date.parse(job.lastVerifiedAt);
  const nowAt = Date.parse(now);
  const fresh = Number.isFinite(maxAgeDays) && maxAgeDays > 0 && Number.isFinite(verifiedAt) && Number.isFinite(nowAt) && nowAt >= verifiedAt && nowAt - verifiedAt <= maxAgeDays * DAY_MS;
  if (match.userHistory) return { lane: 'saved', status: closed ? 'closed' : job.verification === 'open' && fresh ? 'open' : 'unconfirmed' };
  if (job.closedAt || job.verification === 'closed' || match.eligibility === 'exclude') {
    return { lane: 'hidden', status: job.closedAt || job.verification === 'closed' ? 'closed' : 'ineligible' };
  }
  const age = nowAt - verifiedAt;
  if (job.verification !== 'open' || !fresh ||
    match.eligibility !== 'eligible' || match.legacyUnreviewed || match.fitEvidence !== true) {
    return { lane: 'review', status: 'unconfirmed' };
  }
  return { lane: 'recommended', status: 'open' };
}
