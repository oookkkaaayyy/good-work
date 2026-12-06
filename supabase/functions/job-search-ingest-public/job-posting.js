const MAX_DESCRIPTION = 12000;
const DNS_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/i;

function isIpLiteral(host) {
  const value = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  return value.includes(':') || /^(?:\d{1,3}\.){3}\d{1,3}$/.test(value);
}

export function canonicalJobUrl(input) {
  let url;
  try {
    const value = String(input || '').trim();
    if (!value || value.length > 2048) return null;
    url = new URL(value);
  } catch { return null; }
  const host = url.hostname.toLowerCase();
  const labels = host.split('.');
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !host ||
      isIpLiteral(host) || labels.length < 2 || labels.some(label => !DNS_LABEL.test(label)) ||
      ['localhost', 'local', 'internal', 'test', 'invalid', 'example', 'onion'].some(suffix => host === suffix || host.endsWith(`.${suffix}`))) return null;
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (/^utm_/i.test(key)) url.searchParams.delete(key);
  return url.toString();
}

function cleanText(value, max = 2000) {
  return String(value ?? '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, '—').replace(/&ndash;/gi, '–').replace(/&rsquo;/gi, '’').replace(/&lsquo;/gi, '‘')
    .replace(/&rdquo;/gi, '”').replace(/&ldquo;/gi, '“').replace(/&bull;/gi, '•').replace(/&hellip;/gi, '…')
    .replace(/&copy;/gi, '©').replace(/&reg;/gi, '®').replace(/&trade;/gi, '™')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(0x10ffff, Number(n))))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(Math.min(0x10ffff, parseInt(n, 16))))
    .replace(/[\t\f\v ]+/g, ' ').replace(/ *\n+ */g, '\n').trim().slice(0, max);
}

function flattenJsonLd(value, rows = []) {
  if (Array.isArray(value)) { for (const item of value) flattenJsonLd(item, rows); return rows; }
  if (!value || typeof value !== 'object') return rows;
  rows.push(value);
  if (value['@graph']) flattenJsonLd(value['@graph'], rows);
  return rows;
}

function htmlAttributes(tag) {
  const attributes = {};
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attributes;
}

function metaValues(html) {
  const values = {};
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = htmlAttributes(match[0]);
    const key = String(attrs.property || attrs.name || attrs.itemprop || '').toLowerCase();
    if (key && attrs.content && !values[key]) values[key] = cleanText(attrs.content, 1000);
  }
  return values;
}

function visibleText(html, max = MAX_DESCRIPTION) {
  return cleanText(html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|footer|aside|form|button|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<h[1-6]\b[^>]*>/gi, '\n## ')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' '), max);
}

function jobDescriptionFromHtml(html) {
  const candidates = [];
  for (const match of html.matchAll(/<(main|article)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) candidates.push(match[2]);
  for (const match of html.matchAll(/<(?:div|section)\b[^>]*(?:id|class)\s*=\s*(?:"([^"]*(?:job|posting|role)[-_ ]?(?:description|details|content)[^"]*)"|'([^']*(?:job|posting|role)[-_ ]?(?:description|details|content)[^']*)')[^>]*>([\s\S]*?)<\/(?:div|section)\s*>/gi)) candidates.push(match[3]);
  candidates.push(html);
  let best = '';
  for (const candidate of candidates) {
    const value = visibleText(candidate, MAX_DESCRIPTION);
    if (value.length > best.length) best = value;
    if (value.length >= 100 && /responsibilit|qualification|experience|role|position|job|benefit|schedule|skill/i.test(value)) return value;
  }
  return best;
}

function extractExplicitLine(text, pattern, max = 240) {
  return text.split('\n').map(line => line.trim()).find(line => line.length <= max && pattern.test(line)) || '';
}

function jobLocations(value) {
  const rows = Array.isArray(value) ? value : value ? [value] : [];
  return rows.map(item => {
    const a = item?.address || {};
    return [a.addressLocality, a.addressRegion, a.addressCountry?.name || a.addressCountry]
      .map(x => cleanText(x, 100)).filter(Boolean).join(', ');
  }).filter(Boolean).slice(0, 4).join(' · ');
}

function salaryText(value) {
  const salary = Array.isArray(value) ? value[0] : value;
  if (!salary || typeof salary !== 'object') return '';
  const amount = salary.value || {};
  const min = amount.minValue ?? amount.value;
  const max = amount.maxValue;
  if (min == null && max == null) return '';
  const currency = cleanText(salary.currency || amount.currency, 8);
  const unit = cleanText(amount.unitText || salary.unitText, 40);
  const range = min != null && max != null && String(min) !== String(max) ? `${min}–${max}` : String(min ?? max);
  return [currency, range, unit].filter(Boolean).join(' ');
}

function findJobPosting(value) {
  return flattenJsonLd(value).find(item => {
    const types = Array.isArray(item?.['@type']) ? item['@type'] : [item?.['@type']];
    return types.some(type => String(type).toLowerCase() === 'jobposting');
  });
}

export function parseJobPostingHtml(html, sourceUrl, now = Date.now()) {
  if (typeof html !== 'string' || html.length > 1_000_000) return { ok: false, reason: 'unreadable' };
  const scripts = html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi);
  let posting = null;
  for (const match of scripts) {
    const raw = match[1].trim().replace(/^<!--|-->$/g, '');
    try { posting = findJobPosting(JSON.parse(raw)); } catch { /* Other structured blocks may still be valid. */ }
    if (posting) break;
  }
  const meta = metaValues(html);
  const text = jobDescriptionFromHtml(html);
  const heading = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1] || '';
  const documentTitle = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] || '';
  const titleCandidates = [posting?.title, heading, meta['og:title'], meta['twitter:title'], documentTitle].map(value => cleanText(value, 240)).filter(Boolean);
  const genericTitle = /^(careers?|jobs?|job openings?|open positions?|employment|opportunities|join our team|search jobs?)$/i;
  const titleText = titleCandidates.find(value => !genericTitle.test(value)) || '';
  const titleAtEmployer = titleText.match(/^(.{2,150}?)\s+(?:at|@)\s+(.{2,100})$/i);
  const titleCareersAt = titleText.match(/^(.{2,150}?)\s+(?:jobs|careers)\s+(?:at|for)\s+(.{2,100})$/i);
  const splitTitle = titleText.split(/\s+[|•]\s+|\s+[-–]\s+/).map(value => value.trim()).filter(Boolean);
  const title = cleanText(titleAtEmployer?.[1] || titleCareersAt?.[1] || splitTitle[0] || titleText, 180);
  const siteName = cleanText(meta['og:site_name'] || meta['application-name'], 180).replace(/\s+(?:jobs?|careers?)$/i, '').trim();
  const atsBrand = /^(greenhouse|lever|ashby|workday|smartrecruiters|icims|jobvite|bamboohr|workable|recruitee|teamtailor|personio|paylocity|ukg|indeed|linkedin|ziprecruiter|glassdoor|monster|jobs|careers)$/i;
  const suffixEmployer = splitTitle.length > 1 ? cleanText(splitTitle.at(-1).replace(/\s+(?:jobs?|careers?|openings?|employment)(?:\s.*)?$/i, ''), 180) : '';
  const employer = cleanText(posting?.hiringOrganization?.name || meta['hiringorganization'] || titleAtEmployer?.[2] || titleCareersAt?.[2] || (!atsBrand.test(siteName) ? siteName : '') || suffixEmployer, 180);
  const structuredDescription = cleanText(posting?.description, MAX_DESCRIPTION);
  const visibleDescription = cleanText(text, MAX_DESCRIPTION);
  const visibleLooksLikeJob = /responsibilit|duties|qualification|requirements?|experience|job description|what you(?:'|’)ll do|what you will do|skills|schedule|position|role/i.test(visibleDescription);
  const description = structuredDescription.length >= 100 ? structuredDescription : visibleLooksLikeJob ? visibleDescription : '';
  if (!title || genericTitle.test(title) || !employer || description.length < 100) return { ok: false, reason: 'incomplete_posting' };
  const validThrough = cleanText(posting?.validThrough || meta['validthrough'] || '', 80);
  const expiry = Date.parse(validThrough);
  const expired = Number.isFinite(expiry) && expiry < now;
  const employment = Array.isArray(posting?.employmentType) ? posting.employmentType.join(', ') : posting?.employmentType || '';
  const locationLine = extractExplicitLine(text, /\b(?:location|work location|job location)\s*:/i);
  const location = posting?.jobLocation ? jobLocations(posting.jobLocation) : locationLine.replace(/^\s*(?:location|work location|job location)\s*:\s*/i, '');
  const applicantLocations = Array.isArray(posting?.applicantLocationRequirements)
    ? posting.applicantLocationRequirements.map(item => cleanText(item?.name || item?.address?.addressCountry, 120)).filter(Boolean)
    : posting?.applicantLocationRequirements ? [cleanText(posting.applicantLocationRequirements.name || posting.applicantLocationRequirements.address?.addressCountry, 120)].filter(Boolean) : [];
  const explicitRemote = /\b(?:fully remote|remote[- ]first|work from home|remote position|this is a remote role)\b/i.test(text);
  const remote = Boolean(String(posting?.jobLocationType || '').toLowerCase().match(/telecommute|remote/) || explicitRemote || /^remote\b/i.test(location));
  const compensation = posting?.baseSalary ? salaryText(posting.baseSalary) : extractExplicitLine(text, /(?:salary|compensation|pay range|hourly pay)\s*:/i) || (text.match(/\$\s?\d[\d,]*(?:\.\d{2})?(?:\s*[-–]\s*\$?\s?\d[\d,]*(?:\.\d{2})?)?\s*(?:per\s+(?:hour|year|week)|\/(?:hr|hour|yr|year))?/i)?.[0] || '');
  const source = new URL(sourceUrl);
  return {
    ok: true,
    posting: {
      source_url: source.toString(), title, employer, description, location,
      compensation: cleanText(compensation.replace(/^(?:salary|compensation|pay range|hourly pay)\s*:\s*/i, ''), 240),
      employment_type: cleanText(employment || (extractExplicitLine(text, /\b(?:full[- ]time|part[- ]time|temporary|contract|internship)\b/i, 160).match(/full[- ]time|part[- ]time|temporary|contract|internship/i)?.[0] || ''), 100),
      remote,
      applicant_locations: applicantLocations.slice(0, 8),
      date_posted: cleanText(posting?.datePosted || meta['dateposted'] || '', 40),
      valid_through: validThrough,
      expired
    }
  };
}

function decodeGreenhouseContent(value) {
  return String(value ?? '')
    .replace(/&amp;lt;/gi, '&lt;').replace(/&amp;gt;/gi, '&gt;').replace(/&amp;quot;/gi, '&quot;')
    .replace(/&amp;nbsp;/gi, '&nbsp;').replace(/&amp;amp;/gi, '&amp;')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&');
}

export function parseGreenhouseJobApi(value, sourceUrl, now = Date.now()) {
  if (!value || typeof value !== 'object' || typeof value.content !== 'string' || value.content.length > 900_000) {
    return { ok: false, reason: 'unreadable' };
  }
  const content = decodeGreenhouseContent(value.content);
  const parsed = parseJobPostingHtml(content, sourceUrl, now);
  const title = cleanText(value.title, 180) || parsed.posting?.title;
  const employer = cleanText(value.company_name, 180) || parsed.posting?.employer;
  const location = cleanText(value.location?.name, 240) || parsed.posting?.location || '';
  if (!parsed.ok && (!title || !employer || visibleText(content).length < 100)) return parsed;
  const description = parsed.posting?.description || visibleText(content);
  if (!title || !employer || description.length < 100) return { ok: false, reason: 'incomplete_posting' };
  return {
    ok: true,
    posting: {
      ...(parsed.posting || {}),
      source_url: new URL(sourceUrl).toString(),
      title,
      employer,
      location,
      remote: Boolean(parsed.posting?.remote || /^remote(?:\b|\s)/i.test(location)),
      description,
      date_posted: cleanText(value.first_published || value.updated_at, 40),
      expired: Boolean(value.application_deadline && Date.parse(value.application_deadline) < now),
    },
  };
}

// Workable's documented public account feed includes only published jobs.
// A short /j/ URL omits the account name, so both employer and shortcode must
// agree before its content is allowed into a person's application materials.
export function parseWorkablePublicJob(account, shortcode, employer, sourceUrl) {
  const normalize = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!account || normalize(account.name) !== normalize(employer) || !Array.isArray(account.jobs)) return { ok: false, reason: 'employer_mismatch' };
  const job = account.jobs.find(item => String(item?.shortcode || '').toLowerCase() === String(shortcode || '').toLowerCase());
  if (!job) return { ok: false, reason: 'job_not_published' };
  const description = cleanText(job.description, MAX_DESCRIPTION);
  const title = cleanText(job.title, 180);
  if (!title || description.length < 100) return { ok: false, reason: 'incomplete_posting' };
  return { ok: true, posting: {
    source_url: sourceUrl, title, employer: cleanText(account.name, 180), description,
    location: [job.city, job.state, job.country].map(value => cleanText(value, 80)).filter(Boolean).join(', '),
    remote: Boolean(job.telecommuting || job.workplace_type === 'remote'),
    employment_type: cleanText(job.employment_type, 100), date_posted: cleanText(job.published_on, 40), expired: false
  } };
}

export function parseAshbyJobBoardPosting(value, sourceUrl) {
  if (!value || typeof value !== 'object') return { ok: false, reason: 'unreadable' };
  const title = cleanText(value.title, 180);
  const description = cleanText(value.descriptionPlain, MAX_DESCRIPTION) || visibleText(String(value.descriptionHtml || ''), MAX_DESCRIPTION);
  if (!title || description.length < 100) return { ok: false, reason: 'incomplete_posting' };
  const compensation = cleanText(value.compensation?.scrapeableCompensationSalarySummary || value.compensation?.compensationTierSummary, 240);
  const workType = cleanText(value.workplaceType, 40);
  return { ok: true, posting: {
    source_url: new URL(sourceUrl).toString(), title,
    employer: cleanText(value.companyName || value.organizationName, 180),
    description, location: cleanText(value.location, 240), compensation,
    employment_type: cleanText(value.employmentType, 100),
    remote: /remote/i.test(workType) || Boolean(value.isRemote),
    workplace_type: workType, date_posted: cleanText(value.publishedAt, 40), expired: false,
  } };
}

export function parseLeverPostingApi(value, sourceUrl) {
  if (!value || typeof value !== 'object') return { ok: false, reason: 'unreadable' };
  const title = cleanText(value.text || value.title, 180);
  const descriptions = [value.descriptionPlain, value.descriptionBodyPlain, value.openingPlain, value.additionalPlain]
    .filter(item => typeof item === 'string' && item.trim());
  const lists = Array.isArray(value.lists) ? value.lists.map(item => [cleanText(item?.text, 160), visibleText(String(item?.content || ''), 2400)].filter(Boolean).join('\n')).filter(Boolean) : [];
  const description = cleanText([...descriptions, ...lists].join('\n\n') || visibleText(String(value.description || value.descriptionBody || ''), MAX_DESCRIPTION), MAX_DESCRIPTION);
  if (!title || description.length < 100) return { ok: false, reason: 'incomplete_posting' };
  const salary = value.salaryRange;
  const compensation = salary && typeof salary === 'object'
    ? [cleanText(salary.currency, 8), salary.min != null && salary.max != null ? `${salary.min}–${salary.max}` : String(salary.min ?? salary.max ?? ''), cleanText(salary.interval, 40)].filter(Boolean).join(' ')
    : cleanText(value.salaryDescriptionPlain, 240);
  const workplace = cleanText(value.workplaceType, 40);
  return { ok: true, posting: {
    source_url: new URL(sourceUrl).toString(), title,
    employer: cleanText(value.company || value.companyName, 180), description,
    location: cleanText(value.categories?.location, 240), compensation,
    employment_type: cleanText(value.categories?.commitment, 100),
    remote: /remote/i.test(workplace), workplace_type: workplace, expired: false,
  } };
}

export function isClosedJobPage(html) {
  const text = cleanText(html, 1_000_000).toLowerCase();
  return /(?:this|the) (?:job|position|listing|posting|role) (?:is |has been )?(?:no longer available|no longer accepting|closed|filled|expired)|no longer accepting applications|applications are now closed|listing unavailable|position has been filled|job not found|this vacancy has been closed/.test(text);
}
