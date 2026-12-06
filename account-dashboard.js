const SETUP_STEPS = [
  { key: 'location', label: 'Location' },
  { key: 'work_style', label: 'Work style' },
  { key: 'interests', label: 'Job interests' },
  { key: 'resume', label: 'Résumé' },
];

const hasText = value => typeof value === 'string' && value.trim().length > 0;
const asList = value => Array.isArray(value) ? value.filter(Boolean) : hasText(value) ? [value] : [];

export function setupProgress(profile = {}, resume = null, refinements = {}) {
  const root = profile.constraints_json || {};
  const interests = root.career_interests || {};
  const settings = root.product_settings || interests.product_settings || {};
  const skipped = settings.setup_steps || {};
  const resumeSkipped = refinements.resume_profile?.status === 'skipped';
  const complete = {
    location: hasText(interests.location_notes || root.work_preferences) || asList(interests.location).some(value => ['Remote', 'Open to any'].includes(value)),
    work_style: asList(interests.location).length > 0,
    interests: asList(interests.interests).length > 0 || hasText(interests.interests_notes),
    resume: Boolean(resume),
  };
  const steps = SETUP_STEPS.map(step => ({
    ...step,
    status: complete[step.key] ? 'complete' : (skipped[step.key] === 'skipped' || (step.key === 'resume' && resumeSkipped) ? 'skipped' : 'remaining'),
  }));
  const completed = steps.filter(step => step.status === 'complete').length;
  const skippedCount = steps.filter(step => step.status === 'skipped').length;
  const remaining = steps.filter(step => step.status === 'remaining');
  return { steps, completed, skipped: skippedCount, total: steps.length, percent: Math.round(completed / steps.length * 100), remaining, resolved: remaining.length === 0 };
}

export function accountStatus(account) {
  if (account.access_status === 'removed') return 'removed';
  if (account.access_status === 'paused') return 'paused';
  if (account.setup_complete) return 'complete';
  if (account.skipped_steps > 0 && Number(account.completed_steps || 0) + Number(account.skipped_steps || 0) >= Number(account.total_steps || 4)) return 'steps-skipped';
  if (account.profile_key) return 'in-progress';
  if (account.last_sign_in_at) return 'setup-pending';
  return 'not-started';
}

export function accountSummary(accounts = []) {
  const summary = { total: accounts.length, complete: 0, inProgress: 0, needsProfile: 0, stepsSkipped: 0, paused: 0, removed: 0, neverSignedIn: 0 };
  for (const account of accounts) {
    const status = accountStatus(account);
    if (status === 'complete') summary.complete++;
    if (status === 'in-progress') summary.inProgress++;
    if (status === 'setup-pending' || status === 'not-started') summary.needsProfile++;
    if (status === 'paused') summary.paused++;
    if (status === 'removed') summary.removed++;
    if (status === 'steps-skipped') summary.stepsSkipped++;
    if (!account.last_sign_in_at) summary.neverSignedIn++;
  }
  return summary;
}

export function filterAccounts(accounts = [], query = '', filter = 'all') {
  const needle = query.trim().toLocaleLowerCase();
  return accounts.filter(account => {
    const status = accountStatus(account);
    const matchesStatus = filter === 'all'
      || (filter === 'needs-setup' && ['in-progress', 'setup-pending', 'not-started', 'steps-skipped'].includes(status))
      || (filter === 'in-progress' && status === 'in-progress')
      || (filter === 'never-signed-in' && !account.last_sign_in_at)
      || (filter === 'complete' && status === 'complete')
      || (filter === 'needs-profile' && (status === 'setup-pending' || status === 'not-started'))
      || (filter === 'paused' && status === 'paused')
      || (filter === 'removed' && status === 'removed')
      || (filter === 'steps-skipped' && status === 'steps-skipped');
    const haystack = `${account.account_email || ''} ${account.display_name || ''}`.toLocaleLowerCase();
    return matchesStatus && (!needle || haystack.includes(needle));
  });
}
