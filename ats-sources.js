const clean = value => String(value || '').replace(/\s+/g, ' ').trim();

export function boardFromPostingUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return null;
    const parts = url.pathname.split('/').filter(Boolean);
    const host = url.hostname.toLowerCase();
    if ((host === 'boards.greenhouse.io' || host === 'job-boards.greenhouse.io') && parts.length >= 3 && parts[1] === 'jobs') {
      return { provider: 'greenhouse', token: parts[0], employer: '' };
    }
    if (host === 'jobs.lever.co' && parts.length >= 2) {
      return { provider: 'lever', token: parts[0], employer: '' };
    }
    if (host === 'jobs.ashbyhq.com' && parts.length >= 2 && /^[\w.-]+$/.test(parts[0])) {
      return { provider: 'ashby', token: parts[0], employer: '' };
    }
  } catch { /* Ignore malformed and unsupported source URLs. */ }
  return null;
}

export function employerBoardSeeds(jobs, limit = 8) {
  const boards = new Map();
  for (const job of jobs || []) {
    const board = boardFromPostingUrl(job.apply_url || job.absolute_url || job.url);
    if (!board) continue;
    board.employer = clean(job.employer).slice(0, 200);
    const key = `${board.provider}:${board.token.toLowerCase()}`;
    if (!boards.has(key)) boards.set(key, board);
    if (boards.size >= limit) break;
  }
  return [...boards.values()];
}

export function normalizeEmployerBoardJob(job) {
  const title = clean(job.title);
  const url = clean(job.apply_url);
  if (!title || !/^https:\/\//i.test(url)) return null;
  return {
    ...job,
    title,
    employer: clean(job.employer) || 'Employer not listed',
    location: clean(job.location),
    pay_as_posted: clean(job.pay_as_posted),
    pay_text: clean(job.pay_text),
    employment_type: clean(job.employment_type).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''),
    source_label: 'Employer career page',
    source_checked_at: clean(job.source_checked_at),
    source_updated_at: clean(job.source_updated_at),
    search_query: clean(job.search_query || job.source_query),
  };
}

const comparable = value => clean(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export function employerLocationMatches(job, searchLocation, resolvedLocation = '', remoteOnly = false, radiusMiles = 25, allowRemote = true, allowHybrid = allowRemote) {
  if (job.remote === true && job.hybrid !== true && !remoteJobFitsUnitedStates(job)) return false;
  if (remoteOnly) return job.remote === true && job.hybrid !== true;
  if (job.remote === true && job.hybrid !== true) return allowRemote;
  if (job.hybrid === true && !allowHybrid) return false;
  const distance = job.distance_miles;
  if (distance !== null && distance !== undefined && distance !== '' && Number.isFinite(Number(distance))) {
    const radius = Number(radiusMiles);
    return Number(distance) <= (Number.isFinite(radius) && radius >= 0 ? radius : 25);
  }
  const offered = comparable(job.location);
  if (!offered) return false;
  const location = clean(resolvedLocation || searchLocation);
  const cityName = location.split(',')[0].replace(/\b\d{5}(?:-\d{4})?\b/g, '').trim();
  const city = comparable(cityName);
  if (city && offered.includes(city)) return true;
  const zip = String(searchLocation || '').match(/\b\d{5}\b/)?.[0];
  return Boolean(zip && offered.includes(zip));
}

const NON_US_REMOTE_MARKERS = /\b(?:canada|canadian|united kingdom|great britain|england|scotland|wales|northern ireland|ireland|india|australia|new zealand|germany|france|spain|italy|netherlands|sweden|norway|denmark|finland|switzerland|poland|portugal|mexico|brazil|singapore|philippines|south africa|israel|japan|china)\b/i;
const US_REMOTE_MARKERS = /\b(?:u\.?s\.?a?\.?|united states(?: of america)?|us remote|remote us)\b/i;
const FOREIGN_REMOTE_PATH_MARKERS = /\bremote[-_/ ]+(?:canada|canadian|united kingdom|great britain|england|scotland|wales|northern ireland|ireland|india|australia|new zealand|germany|france|spain|italy|netherlands|sweden|norway|denmark|finland|switzerland|poland|portugal|mexico|brazil|singapore|philippines|south africa|israel|japan|china)\b/i;

// National remote searches in this product target U.S. openings. A provider's
// generic "remote" flag must not turn an explicitly foreign-only role into a
// U.S. match. Unspecified country remains eligible when the search itself was
// scoped to the United States.
export function remoteJobFitsUnitedStates(job = {}) {
  const location = [job.location, job.location_text, job.remote_location, job.work_location,
    job.country, job.remote_country, job.eligible_locations]
    .flat(Infinity).map(clean).filter(Boolean).join(' ');
  const countryCode = clean(job.country_code).toUpperCase();
  if (countryCode && !['US', 'USA', 'UNITED STATES', 'UNITED STATES OF AMERICA'].includes(countryCode)) return false;
  let sourcePath = '';
  try { sourcePath = decodeURIComponent(new URL(job.apply_url || job.absolute_url || job.url).pathname); }
  catch { /* A missing or malformed URL adds no location evidence. */ }
  // A provider can label a result U.S. remote while linking to a country-bound
  // employer requisition. The employer URL wins when those sources conflict.
  if (FOREIGN_REMOTE_PATH_MARKERS.test(sourcePath)) return false;
  if (!location) return true;
  if (US_REMOTE_MARKERS.test(location)) return true;
  return !NON_US_REMOTE_MARKERS.test(location);
}

export function mergeEmployerListings(existing, additions) {
  const merged = [...(existing || [])];
  const urls = new Set(merged.map(job => comparableUrl(job.apply_url)));
  for (const candidate of additions || []) {
    const job = normalizeEmployerBoardJob(candidate);
    if (!job) continue;
    const url = comparableUrl(job.apply_url);
    if (urls.has(url)) continue;
    urls.add(url);
    merged.push(job);
  }
  return merged;
}

export function dedupeJobListings(jobs) {
  const uniqueJobs = new Map();
  for (const job of jobs || []) {
    const key = comparableUrl(job.apply_url || job.absolute_url || job.url);
    if (!key) continue;
    const current = uniqueJobs.get(key);
    if (!current) {
      uniqueJobs.set(key, job);
      continue;
    }
    // Keep the richer copy when a provider repeats a posting with a different
    // provider ID, while retaining any useful non-empty fields from both rows.
    const merged = { ...current };
    for (const [field, value] of Object.entries(job)) {
      const old = merged[field];
      const oldPresent = old !== undefined && old !== null && old !== '' && (!Array.isArray(old) || old.length > 0);
      const newPresent = value !== undefined && value !== null && value !== '' && (!Array.isArray(value) || value.length > 0);
      if (!oldPresent && newPresent) merged[field] = value;
    }
    uniqueJobs.set(key, merged);
  }
  return [...uniqueJobs.values()];
}

function comparableUrl(value) {
  try {
    const url = new URL(value);
    url.hash = '';
    if (url.hostname.toLowerCase() === 'boards.greenhouse.io' || url.hostname.toLowerCase() === 'job-boards.greenhouse.io') url.hostname = 'greenhouse.io';
    url.pathname = url.pathname.replace(/\/(?:application|apply)\/?$/i, '').replace(/\/$/, '');
    const postingId = ['gh_jid', 'jobId', 'job_id', 'postingId'].map(key => url.searchParams.get(key)).find(Boolean);
    url.search = postingId ? `?posting=${encodeURIComponent(postingId)}` : '';
    return `${url.hostname.toLowerCase()}${url.pathname.replace(/\/$/, '')}${url.search}`;
  } catch { return clean(value).toLowerCase(); }
}
