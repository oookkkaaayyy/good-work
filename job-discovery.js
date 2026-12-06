import { normalizeProfileConstraints } from './profile-normalization.js';
import { remoteJobFitsUnitedStates } from './ats-sources.js';

const ROLE_SEARCHES = {
  'Customer service & hospitality': ['customer service representative', 'front desk coordinator', 'guest services representative'],
  'Office & coordination': ['administrative assistant', 'office coordinator', 'scheduling coordinator'],
  'Technology & digital work': ['IT support specialist', 'help desk technician', 'computer support specialist'],
  'Creative & communications': ['marketing assistant', 'communications assistant', 'content coordinator'],
  'Hands-on & field work': ['warehouse associate', 'inventory associate', 'production assistant'],
  'Community & care': ['community program assistant', 'patient access representative', 'care coordinator'],
  'Sales & business': ['sales associate', 'account representative', 'customer success associate'],
  'Education & policy': ['education program manager', 'school operations manager', 'education policy analyst'],
  'Compliance & reporting': ['compliance manager', 'regulatory reporting manager', 'policy compliance analyst'],
  'Operations & program leadership': ['business operations manager', 'program operations manager', 'director of operations'],
  'Partnerships & customer success': ['partnerships manager', 'partner success manager', 'customer success manager'],
};

const TASK_SEARCHES = [
  [/customer|guest|client|front desk|reception/i, 'customer service representative'],
  [/cash|register|point of sale|payment/i, 'cashier'],
  [/schedule|appointment|calendar|coordinate/i, 'scheduling coordinator'],
  [/inventory|stock|restock|warehouse/i, 'inventory associate'],
  [/computer|software|technical|troubleshoot/i, 'IT support specialist'],
  [/write|writing|content|social media/i, 'communications assistant'],
  [/care|patient|community|support people/i, 'community program assistant'],
  [/sales|sell|retail/i, 'sales associate'],
];

const ROLE_TERMS = {
  'Customer service & hospitality': /customer service|guest services|front desk|reception|hospitality|retail|cashier|barista|server|host/i,
  'Office & coordination': /administrative|office assistant|office coordinator|coordinator|scheduler|records clerk|data entry/i,
  'Technology & digital work': /help desk|it support|technical support|computer support|technology/i,
  'Creative & communications': /marketing|communications|content|social media|design/i,
  'Hands-on & field work': /warehouse|inventory|production|field technician|delivery/i,
  'Community & care': /community|patient access|care assistant|program assistant|classroom aide/i,
  'Sales & business': /sales|account representative|customer success|business development/i,
  'Education & policy': /education program|school operations|education policy|charter|education technology|edtech/i,
  'Compliance & reporting': /compliance|regulatory|charter petitions|reporting manager|policy analyst/i,
  'Operations & program leadership': /business operations|program operations|director of operations|operations director|strategic operations/i,
  'Partnerships & customer success': /partnerships|partner success|customer success|client relations/i,
};

const tidy = value => String(value || '').replace(/\s+/g, ' ').trim();
const unique = values => [...new Set(values.map(tidy).filter(Boolean))];

export function normalizeWorkplace(job = {}) {
  const raw = tidy(job.workplace_type || job.workplaceType || job.location).toLowerCase();
  const hybrid = job.hybrid === true || /\bhybrid\b/.test(raw);
  const remote = !hybrid && (job.remote === true || job.is_remote === true || /\bremote\b/.test(raw));
  return { ...job, remote, hybrid, workplace_type: hybrid ? 'Hybrid' : remote ? 'Remote' : tidy(job.workplace_type || job.workplaceType) };
}

export function canSaveEmployerUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.username && !url.password &&
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(host);
  } catch { return false; }
}

export function buildDiscoveryPlan(profile, refinements = {}, offset = 0) {
  const root = normalizeProfileConstraints(profile?.constraints_json || {});
  const prefs = root.career_interests || {};
  const resume = refinements.resume_profile?.value_json || root.resume_profile || {};
  const choices = Array.isArray(prefs.interests) ? prefs.interests : [];
  const location = tidy(prefs.location_notes || root.work_preferences);
  const workStyles = Array.isArray(prefs.location) ? prefs.location : [];
  const searchRemoteNationally = workStyles.includes('Remote') || workStyles.includes('Open to any');
  const remoteOnly = workStyles.includes('Remote') && !workStyles.includes('Open to any') && (!location || (!workStyles.includes('Hybrid') && !workStyles.includes('In person')));
  const schedule = Array.isArray(prefs.schedule) ? prefs.schedule : [];
  const explicitTypes = [
    ['Full time', 'full_time'], ['Part time', 'part_time'],
  ].filter(([label]) => schedule.includes(label)).map(([, value]) => value);
  const payText = tidy(prefs.pay || root.pay_preferences);
  const payMatch = payText.match(/\$?\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?/i);
  const payIsHourly = /hour|hourly|\/hr/i.test(payText);
  const payIsAnnual = /year|annual|salary|\bper\s*yr\b|\/yr/i.test(payText) || Boolean(payMatch?.[2]);
  const minimumPay = payMatch && (payIsHourly || payIsAnnual)
    ? Number(payMatch[1].replaceAll(',', '')) * (payMatch[2] || /\bk\b/i.test(payText) ? 1000 : 1)
    : null;

  // Profile text is used locally to choose normalized role titles. Only those
  // titles and the selected location are sent to the search provider.
  const groups = [];
  const resumeText = [resume.headline, resume.summary, resume.experience, resume.projects, resume.skills, resume.education,
    prefs.experience_notes, prefs.strengths_notes, prefs.interests_notes, root.skills_strengths].map(tidy).join(' ');
  const selected = choices.filter(x => x !== 'Still exploring');
  // A selected career area is the user's deliberate scope. Do not let broad
  // words buried anywhere in a résumé silently add unrelated job families.
  // Use résumé inference only when the person has not selected an area.
  const resumeHeadline = [resume.headline, resume.summary, resume.experience, resume.projects, resume.skills].map(tidy).join(' ');
  const inferred = unique(selected.length ? selected : Object.entries(ROLE_TERMS)
    .filter(([, pattern]) => pattern.test(resumeHeadline)).map(([role]) => role));
  for (const role of inferred) {
    const variants = ROLE_SEARCHES[role] || [];
    if (!variants.length && role !== 'Still exploring') groups.push([role]);
    else {
      const localEvidence = `${resumeText} ${(prefs.tasks_done || []).join(' ')}`;
      const ordered = [...variants].sort((a, b) => {
        const relevance = title => {
          const terms = title.toLowerCase().match(/[a-z]+/g) || [];
          const specificTerms = terms.filter(term => !['assistant', 'associate', 'coordinator', 'director', 'manager', 'representative', 'specialist', 'technician'].includes(term));
          return specificTerms.reduce((score, term) => score + (new RegExp(`(?:^|[^a-z])${term}(?:$|[^a-z])`, 'i').test(localEvidence) ? 1 : 0), 0);
        };
        return relevance(b) - relevance(a);
      });
      groups.push(ordered);
    }
  }
  // A broad area can be selected while the person's experience points to a
  // narrower adjacent role. Keep those task searches in addition to the broad
  // area searches, rather than using them only when no area was selected.
  const taskEvidence = [...(Array.isArray(prefs.tasks_done) ? prefs.tasks_done : []),
    ...(Array.isArray(prefs.tasks_try) ? prefs.tasks_try : [])];
  for (const task of taskEvidence) {
    for (const [pattern, title] of TASK_SEARCHES) {
      if (pattern.test(task)) groups.push([title]);
    }
  }
  if (!groups.length) {
    for (const [pattern, title] of TASK_SEARCHES) if (pattern.test(resumeText)) groups.push([title]);
    for (const task of [...(prefs.tasks_done || []), ...(prefs.tasks_try || [])]) {
      for (const [pattern, title] of TASK_SEARCHES) if (pattern.test(task)) { groups.push([title]); break; }
    }
  }
  // "Still exploring" and a new profile with no résumé should still get
  // useful starting matches instead of a dead end that asks for more setup.
  if (!groups.length) {
    for (const role of Object.keys(ROLE_SEARCHES)) groups.push(ROLE_SEARCHES[role]);
  }
  const titles = [];
  for (let depth = 0; depth < Math.max(0,...groups.map(group=>group.length)); depth++) {
    for (const group of groups) if (group[depth]) titles.push(group[depth]);
  }
  const allQueries = unique(titles);
  const start = Math.max(0, Number(offset) || 0);
  const titlesForBatch = allQueries.slice(start, start + 4);
  const scopes = remoteOnly || (!location && searchRemoteNationally && !workStyles.includes('Open to any'))
    ? [{ where: 'United States', remoteOnly: true, label: 'Remote, nationwide' }]
    : !location
      ? [{ where: 'United States', remoteOnly: false, label: 'United States' }]
      : [
      { where: location, remoteOnly: false, label: `${Math.max(10, Math.min(100, Number(prefs.radius_miles) || 25))} miles from your location` },
      ...(searchRemoteNationally ? [{ where: 'United States', remoteOnly: true, label: 'Remote, nationwide' }] : []),
    ];
  const queries = titlesForBatch.flatMap(title => scopes.map(scope => ({ title, ...scope })));
  return {
    location: remoteOnly ? 'United States' : location,
    displayLocation: location || (remoteOnly ? 'United States' : ''),
    remoteOnly,
    schedule,
    employmentTypes: schedule.length === 1 && explicitTypes.length === 1 ? explicitTypes : [],
    // VeritaHire accepts annual amounts and hourly amounts below 300. It keeps
    // jobs without posted pay, which are still checked locally and shown with
    // pay marked as unlisted.
    minimumPay: Number.isFinite(minimumPay) && minimumPay > 0 ? minimumPay : null,
    minimumPayAnnual: payIsAnnual && Number.isFinite(minimumPay) && minimumPay > 0 ? minimumPay : null,
    queries,
    allQueries,
    // Offset counts job-title searches, not the extra local/remote scopes.
    // Using queries.length here skipped titles whenever two scopes were used.
    nextQueryOffset: start + titlesForBatch.length < allQueries.length ? start + titlesForBatch.length : null,
    selectedAreas: selected,
    targetAreas: inferred,
    omittedAreas: selected.filter(role => !ROLE_SEARCHES[role] && role.length > 64),
    radiusMiles: Math.max(10, Math.min(100, Number(prefs.radius_miles) || 25)),
  };
}

function profileEvidence(profile, refinements = {}) {
  const root = normalizeProfileConstraints(profile?.constraints_json || {});
  const prefs = root.career_interests || {};
  const resume = refinements.resume_profile?.value_json || root.resume_profile || {};
  const chunks = [
    ...(Array.isArray(prefs.tasks_done) ? prefs.tasks_done : []),
    ...(Array.isArray(prefs.strengths) ? prefs.strengths : []),
    prefs.strengths_notes, prefs.experience_notes, prefs.interests_notes, root.skills_strengths,
    resume.headline, resume.summary, resume.skills, resume.experience, resume.projects, resume.education,
  ].map(tidy).filter(x => x.length > 2);
  return unique(chunks.flatMap(x => x.split(/[\n,;|.!?•]+/).map(tidy).filter(x => {
    const words = x.match(/[\p{L}\p{N}]+/gu) || [];
    return words.length >= 2 && x.length <= 120;
  })));
}

function jobText(job) {
  return [job.title, job.employer, job.location, job.employer_industry, job.category,
    ...(Array.isArray(job.skills) ? job.skills : []), ...(Array.isArray(job.asks) ? job.asks : []),
    typeof job.asks === 'string' ? job.asks : '', job.req_edu_level, job.req_fields,
    job.req_licenses, job.requirements, job.description, job.summary].map(tidy).join(' ').toLowerCase();
}

function payAmounts(value) {
  const text = String(value || '');
  return [...text.matchAll(/(\$)\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?|\b(\d[\d,]*(?:\.\d+)?)\s*(k)?/gi)]
    .filter(match => {
      const context = text.slice(Math.max(0, match.index - 8), match.index + match[0].length + 14).toLowerCase();
      if (/bonus|commission|sign[ -]?on|tips?/.test(context)) return false;
      if (match[1] || match[3] || match[5]) return true;
      return /\b(?:per\s*(?:hour|hr|year|yr)|hourly|annually|annual(?:ly)?|salary|salaried|\/(?:hr|hour|yr|year))\b/.test(context);
    })
    .map(match => Number((match[2] || match[4]).replaceAll(',', '')) * ((match[3] || match[5]) ? 1000 : 1))
    .filter(amount => Number.isFinite(amount) && amount > 0);
}

function payUnit(value, amounts) {
  const text = String(value || '').toLowerCase();
  if (/\b(hour|hourly|per\s*hr|\/hr|\bhr\b)/.test(text)) return 'hourly';
  if (/\b(year|annual|annually|salary|salaried|per\s*yr|\/yr|\bk\b)/.test(text)) return 'annual';
  return amounts.length && amounts[0] < 300 ? 'hourly' : 'annual';
}

const TITLE_SPECIALTIES = [
  { title: /\b(?:global\s+trade|trade\s+compliance|import\s+compliance|export\s+compliance|customs\s+compliance)\b/i, evidence: /\b(?:trade compliance|global trade|import compliance|export compliance|customs compliance|customs brokerage)\b/i },
  { title: /\b(?:sanctions|anti[- ]money laundering|\bAML\b|financial crime)\b/i, evidence: /\b(?:sanctions|anti[- ]money laundering|\bAML\b|financial crime)\b/i },
  { title: /\b(?:SOX|Sarbanes[- ]Oxley|ITGC)\b/i, evidence: /\b(?:SOX|Sarbanes[- ]Oxley|ITGC|internal controls)\b/i },
  { title: /\b(?:cyber ?security|information security|security and compliance)\b/i, evidence: /\b(?:cyber ?security|information security|security operations)\b/i },
  { title: /\b(?:AI|artificial intelligence|machine learning|\bML\b)\b/i, evidence: /\b(?:AI|artificial intelligence|machine learning|\bML\b)\b/i },
  { title: /\b(?:product\s+(?:partnerships?|manager|management|operations?)|product\s*&\s*partnerships?|technical product)\b/i, evidence: /\b(?:product management|product manager|product development|product roadmap)\b/i },
  { title: /\b(?:data partnerships?|data products?)\b/i, evidence: /\b(?:data partnerships?|data products?|data analytics|data platform)\b/i },
  { title: /\b(?:technical|technology|web|digital) partnerships?\b/i, evidence: /\b(?:technology partnerships?|technical partnerships?|web partnerships?|digital partnerships?|enterprise software|technology sales)\b/i },
  { title: /\btechnical (?:program|project) manager\b/i, evidence: /\b(?:technical program|technical project|software engineering|systems implementation|technology delivery)\b/i },
  { title: /\b(?:HVAC|commercial HVAC|OEM partnerships?)\b/i, evidence: /\b(?:HVAC|original equipment manufacturer|\bOEM\b|commercial heating|commercial cooling)\b/i },
  { title: /\b(?:physician|clinical|ophthalmology|revenue cycle|\bRCM\b|risk adjustment)\b/i, evidence: /\b(?:healthcare|health care|clinical|patient care|physician|ophthalmology|revenue cycle|risk adjustment)\b/i },
  { title: /\bmedical education\b/i, evidence: /\b(?:medical education|healthcare|health care|clinical education|pharmaceutical education)\b/i },
  { title: /\b(?:card compliance|compliance manager,? card|payments compliance)\b/i, evidence: /\b(?:card compliance|credit card|card network|payments?|fintech)\b/i },
  { title: /\b(?:airport|aviation)\s+(?:partnerships?|operations?|manager)\b/i, evidence: /\b(?:airport|aviation|airline|air travel)\b/i },
  { title: /\b(?:hotel|hospitality)\s+partnerships?\b/i, evidence: /\b(?:hotel|hospitality|lodging|travel industry)\b/i },
  { title: /\b(?:real estate|property(?:\s*&\s*development)?|property development)\b.*\bpartnerships?\b/i, evidence: /\b(?:real estate|property development|commercial property)\b/i },
  { title: /\b(?:tax manager|partnerships? and syndications)\b/i, evidence: /\b(?:tax compliance|tax accounting|partnership taxation|syndications)\b/i },
  { title: /\bcompensation analyst\b/i, evidence: /\b(?:compensation analysis|salary benchmarking|pay equity|total rewards)\b/i },
  { title: /\b(?:financial manager|financial partnerships?|banking|investment|insurance|commercial p&c)\b/i, evidence: /\b(?:banking|investment|financial services|insurance|underwriting|financial management)\b/i },
  { title: /\b(?:veeva|vault rim|regulatory information management|pharma(?:ceutical)? regulatory|life sciences regulatory)\b/i, evidence: /\b(?:veeva|vault rim|regulatory affairs|pharma(?:ceutical)?|life sciences|drug development|clinical trials)\b/i },
  { title: /\btechnology partners?\b/i, evidence: /\b(?:technology partnerships?|channel partnerships?|enterprise software|technology sales|software partnerships?)\b/i },
];

const REQUIRED_SPECIALTIES = [
  { signal: /\b(?:GxP|GMP|GLP|GCP|CAPA|CMMS|pharmacovigilance)\b/i, evidence: /\b(?:GxP|GMP|GLP|GCP|CAPA|CMMS|pharmacovigilance|pharma(?:ceutical)?|life sciences|clinical trials)\b/i },
];

function profileSupportsTitleSpecialty(title, profile, refinements, prefs, resume) {
  const personalContext = [
    resume.headline, resume.summary, resume.experience, resume.projects, resume.skills, resume.education,
    prefs.experience_notes, prefs.strengths_notes, prefs.interests_notes, prefs.strengths,
    prefs.tasks_done, prefs.tasks_try, profile?.constraints_json?.skills_strengths,
    refinements.resume_profile?.value_json?.headline,
    refinements.resume_profile?.value_json?.summary,
    refinements.resume_profile?.value_json?.experience,
    refinements.resume_profile?.value_json?.projects,
    refinements.resume_profile?.value_json?.skills,
  ].flat(Infinity).map(tidy).join(' ');
  return !TITLE_SPECIALTIES.some(rule => rule.title.test(title) && !rule.evidence.test(personalContext));
}

function profileSupportsRequiredSpecialties(job, profile, refinements, prefs, resume) {
  const requirements = [job.asks, job.requirements, job.req_fields, job.req_licenses, job.description, job.summary]
    .flat(Infinity).map(tidy).join(' ');
  if (!requirements) return true;
  const personalContext = [
    resume.headline, resume.summary, resume.experience, resume.projects, resume.skills, resume.education,
    prefs.experience_notes, prefs.strengths_notes, prefs.interests_notes, prefs.strengths,
    prefs.tasks_done, prefs.tasks_try, profile?.constraints_json?.skills_strengths,
    refinements.resume_profile?.value_json?.headline, refinements.resume_profile?.value_json?.summary,
    refinements.resume_profile?.value_json?.experience, refinements.resume_profile?.value_json?.projects,
    refinements.resume_profile?.value_json?.skills,
  ].flat(Infinity).map(tidy).join(' ');
  const missingKnownSpecialty = REQUIRED_SPECIALTIES.some(rule => rule.signal.test(requirements) && !rule.evidence.test(personalContext));
  // Broad operations titles can hide a hard industry prerequisite. Apply this
  // screen only when the posting states the experience as required, and only
  // when the posting text is available to the local matcher.
  const explicitHealthcareRequirement = requirements.split(/(?<=[.!?\n])\s+/).some(sentence =>
    /\b(?:minimum|required|requires|must have|at least|\d+\+?\s+years?)\b/i.test(sentence) &&
    /\b(?:health ?care|clinical|patient[- ]facing|patient care|medical operations)\b/i.test(sentence));
  const healthcareExperience = /\b(?:health ?care|clinical|patient[- ]facing|patient care|medical operations|health services)\b/i.test(personalContext);
  return !missingKnownSpecialty && !(explicitHealthcareRequirement && !healthcareExperience);
}

export function assessDiscoveredJob(job, profile, refinements = {}, plan = {}) {
  job = normalizeWorkplace(job);
  const root = normalizeProfileConstraints(profile?.constraints_json || {});
  const prefs = root.career_interests || {};
  const resume = refinements.resume_profile?.value_json || root.resume_profile || {};
  const responsibilityText = [
    ...(Array.isArray(job.skills) ? job.skills : []),
    ...(Array.isArray(job.asks) ? job.asks : []),
    typeof job.asks === 'string' ? job.asks : '',
    job.req_edu_level, job.req_fields, job.req_licenses, job.requirements,
    job.description, job.summary,
  ].map(tidy).join(' ').toLowerCase();
  const title = tidy(job.title);
  const matches = [];
  const cautions = [];
  const interests = Array.isArray(prefs.interests) ? prefs.interests : [];
  const targetAreas = Array.isArray(plan.targetAreas) ? plan.targetAreas : interests.filter(x => x !== 'Still exploring');
  const targetAreaFit = targetAreas.some(role => ROLE_TERMS[role]?.test(title));
  const matchedArea = targetAreas.find(role => ROLE_TERMS[role]?.test(title));
  const desiredTaskFit = (Array.isArray(prefs.tasks_try) ? prefs.tasks_try : []).some(task =>
    TASK_SEARCHES.some(([pattern, searchTitle]) => pattern.test(task) && title.toLowerCase().includes(searchTitle.toLowerCase())));
  const wholePhrase = (haystack, phrase) => {
    const escaped = phrase.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    return escaped.length > 0 && new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`, 'u').test(haystack);
  };
  const experience = profileEvidence(profile, refinements)
    .filter(item => wholePhrase(responsibilityText, item))
    .slice(0, 3);
  for (const item of experience) matches.push(`Your profile mentions ${item}`);
  if (matchedArea && !experience.length) matches.push(`Matches your selected area: ${matchedArea}`);
  const postingText = jobText(job);
  const workplacePreferences = tidy(root.employer_preferences).split(/[,;\n]+/).map(tidy).filter(item => item.length > 2 && item.length <= 80);
  for (const item of workplacePreferences) if (wholePhrase(postingText, item)) matches.push(`Matches your workplace preference: ${item}`);
  const avoidPreferences = tidy(root.avoid_preferences).split(/[,;\n]+/).map(tidy).filter(item => item.length > 2 && item.length <= 80);
  const avoidMatches = avoidPreferences.filter(item => wholePhrase(postingText, item));
  for (const item of avoidMatches) cautions.push(`Matches a condition you asked to avoid: ${item}`);

  if (job.distance_miles != null) matches.push(`${job.distance_miles} miles from your search location`);
  if (job.remote && (plan.remoteOnly || (prefs.location || []).includes('Remote'))) matches.push('Remote work matches a stated preference');
  const type = tidy(job.employment_type).toLowerCase().replaceAll('_', ' ');
  if (type && (prefs.schedule || []).some(s => s.toLowerCase().includes(type) || type.includes(s.toLowerCase()))) matches.push(`Posting lists ${type} work`);

  const payPreference = String(prefs.pay || root.pay_preferences || '');
  const preferredAmounts = payAmounts(payPreference);
  const minimum = preferredAmounts[0];
  const posted = tidy(job.pay_as_posted || job.pay_text);
  const postedAmounts = payAmounts(posted);
  const minimumLooksHourly = payUnit(payPreference, preferredAmounts) === 'hourly';
  const payLooksHourly = payUnit(posted, postedAmounts) === 'hourly';
  if (!posted) cautions.push('Pay is not listed.');
  else if (minimum && postedAmounts.length && payLooksHourly === minimumLooksHourly) {
    const postedMinimum = Math.min(...postedAmounts);
    const postedMaximum = Math.max(...postedAmounts);
    if (postedMaximum >= minimum) {
      matches.push(`Top of the posted range reaches your stated minimum: ${posted}`);
      if (postedMinimum < minimum) cautions.push(`The posted range starts below your stated minimum. Confirm the starting rate: ${posted}.`);
    } else cautions.push(`Posted pay appears below your stated minimum: ${posted}.`);
  } else if (minimum) cautions.push(`Check whether the posted pay meets your stated minimum: ${posted}.`);

  if (!type) cautions.push('Schedule is not specified in the search result.');
  const education = tidy(job.req_edu_level || job.education_requirement);
  const years = job.req_hard_years ?? job.years_experience_required;
  const licenses = tidy(job.req_licenses || job.license_requirements);
  if (education) cautions.push(`Education requirement listed: ${education}.`);
  if (years != null && years !== '') cautions.push(`${years} years of experience listed.`);
  if (licenses) cautions.push(`License requirement listed: ${licenses}.`);
  const confirmed = tidy(job.last_confirmed_on_employer_site || job.last_confirmed);
  if (confirmed) matches.push(`Employer site last confirmed this posting on ${confirmed.slice(0, 10)}`);
  const titleHit = plan.queries?.some(query => title.toLowerCase().includes(tidy(query.title || query).toLowerCase())) ? 22 : 0;
  const evidenceHit = experience.length ? Math.min(24, experience.length * 8) : 0;
  const areaHit = targetAreaFit ? 18 : 0;
  const workplaceHit = matches.some(x => x.startsWith('Matches your workplace preference')) ? 8 : 0;
  const scheduleHit = type && matches.some(x => x.startsWith('Posting lists')) ? 12 : 0;
  const payHit = matches.some(x => x.startsWith('Top of the posted range reaches your stated minimum:')) ? 10 : 0;
  const distanceHit = job.distance_miles != null ? Math.max(0, 14 - Math.round(job.distance_miles / 10)) : 0;
  const score = Math.min(100, titleHit + evidenceHit + areaHit + workplaceHit + scheduleHit + payHit + distanceHit);
  const schedulePrefs = Array.isArray(prefs.schedule) ? prefs.schedule : [];
  const onlyFull = schedulePrefs.includes('Full time') && !schedulePrefs.includes('Part time') && !schedulePrefs.includes('Flexible hours') && !schedulePrefs.includes('Open to options');
  const onlyPart = schedulePrefs.includes('Part time') && !schedulePrefs.includes('Full time') && !schedulePrefs.includes('Flexible hours') && !schedulePrefs.includes('Open to options');
  const onlyTemporary = schedulePrefs.includes('Temporary or seasonal') && !schedulePrefs.some(x => ['Full time','Part time','Flexible hours','Open to options'].includes(x));
  const scheduleMismatch = Boolean(type && ((onlyFull && type === 'part time') || (onlyPart && type === 'full time')));
  if (onlyTemporary && type && !/temporary|seasonal/.test(type)) cautions.push('The listing does not say whether this role is temporary or seasonal.');
  const workStyles = Array.isArray(prefs.location) ? prefs.location : [];
  const openAny = workStyles.includes('Open to any');
  const restrictWorkStyle = workStyles.length > 0 && !openAny;
  const remoteMismatch = Boolean(plan.remoteOnly && (!job.remote || job.hybrid)) || Boolean(restrictWorkStyle && ((job.remote && !workStyles.includes('Remote')) || (job.hybrid && !workStyles.includes('Hybrid'))));
  const hasUnitedStatesRemoteScope = plan.remoteOnly || plan.queries?.some(query => query.remoteOnly);
  const remoteCountryMismatch = Boolean(job.remote && hasUnitedStatesRemoteScope && !remoteJobFitsUnitedStates(job));
  const unsupportedTitleSpecialty = !profileSupportsTitleSpecialty(title, profile, refinements, prefs, resume) ||
    !profileSupportsRequiredSpecialties(job, profile, refinements, prefs, resume);
  const hardRules = root.search_constraints || {};
  const titleAndType = `${title} ${type}`;
  const contractMismatch = hardRules.allow_contract === false && /\b(contract|contractor|freelance|1099)\b/i.test(titleAndType);
  const temporaryMismatch = hardRules.allow_temporary === false && /\b(temporary|seasonal|season)\b/i.test(titleAndType);
  const pureSalesMismatch = hardRules.allow_pure_sales === false && /\b(sales representative|sales associate|account executive|business development)\b/i.test(title) && !/\b(customer service|customer support|client support|account management|customer success)\b/i.test(`${title} ${responsibilityText}`);
  // A query hit alone is not evidence that a job suits the person. Require
  // either a match to a chosen/inferred role family or a concrete résumé/task
  // detail found in the listing. This prevents provider query drift from
  // becoming a recommendation.
  const evidenceFit = experience.length > 0;
  const hasPersonalContext = profileEvidence(profile, refinements).length > 0 ||
    targetAreas.length > 0 || (Array.isArray(prefs.tasks_done) && prefs.tasks_done.length > 0) ||
    (Array.isArray(prefs.tasks_try) && prefs.tasks_try.length > 0);
  const exploring = interests.includes('Still exploring');
  // "Still exploring" widens discovery, but is not evidence of fit. Keep the
  // result only when its title connects to another selected area or profile
  // evidence connects to the job.
  const selectedAreaFit = !exploring && targetAreaFit;
  const inferredAreaFit = exploring && targetAreaFit && evidenceFit;
  const hasNonExploratoryArea = interests.some(area => area !== 'Still exploring');
  const relevant = selectedAreaFit || inferredAreaFit || evidenceFit || desiredTaskFit ||
    (!hasPersonalContext && targetAreas.length === 0 && !exploring) ||
    (exploring && !hasNonExploratoryArea && !evidenceFit && !desiredTaskFit && targetAreaFit);
  const viable = relevant && !cautions.some(x => x.startsWith('Posted pay appears below') || x.startsWith('Matches a condition you asked to avoid:')) && !scheduleMismatch && !remoteMismatch && !remoteCountryMismatch && !unsupportedTitleSpecialty && !contractMismatch && !temporaryMismatch && !pureSalesMismatch;
  // A role can be technically viable yet still be too thinly evidenced to
  // recommend. Established profiles need a documented connection to the role
  // or its duties, and every recommendation needs a readable posting. This
  // separates exploration from a job a person should spend time pursuing.
  const hasEstablishedHistory = [
    resume.headline, resume.summary, resume.experience, resume.projects,
    prefs.experience_notes, prefs.strengths_notes,
  ].map(tidy).join(' ').split(/\s+/).filter(Boolean).length >= 8;
  const hasDocumentedConnection = evidenceFit || desiredTaskFit;
  const hasReadablePosting = responsibilityText.length >= 80;
  const recommended = viable && hasReadablePosting &&
    (hasDocumentedConnection || (!hasEstablishedHistory && targetAreaFit));
  return { matches: unique(matches), cautions: unique(cautions), score, viable, relevant, recommended };
}

export function emptySearchActions(discovery = {}) {
  return ['edit_preferences', ...(discovery.nextPages?.length ? ['load_more'] : []), ...(discovery.nextQueryOffset != null ? ['search_more'] : [])];
}
