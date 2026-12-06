import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { dailySearchLimit } from "./search-budget.js";

const MAX_EXTERNAL_MS = 7_000;
const FUNCTION_NAME = "good-work-daily-digest";
const DIGEST_URL = "https://goodworkgreatjob.com";
const VERITAHIRE_URL = "https://veritahire.com/api/jobs-search.php";
const RESEND_URL = "https://api.resend.com/emails";
const ROLE_TERMS: Record<string, string[]> = {
  "Customer service & hospitality": ["customer service representative", "front desk coordinator", "guest services representative"],
  "Office & coordination": ["administrative assistant", "office coordinator", "scheduling coordinator"],
  "Technology & digital work": ["IT support specialist", "help desk technician", "computer support specialist"],
  "Creative & communications": ["marketing assistant", "communications assistant", "content coordinator"],
  "Hands-on & field work": ["warehouse associate", "inventory associate", "production assistant"],
  "Community & care": ["community program assistant", "patient access representative", "care coordinator"],
  "Sales & business": ["sales associate", "account representative", "customer success associate"],
};

type Json = Record<string, any>;
type Profile = {
  profile_id: string;
  email: string;
  zone_name: string;
  time_text: string;
  location_text: string;
  interests: unknown;
  constraints_json: Json;
};
type Match = {
  canonical_url: string;
  title: string;
  employer: string;
  location_text: string | null;
  compensation_text: string | null;
  source_type: string;
  source_url: string;
  source_snapshot: string;
  checked_at: string;
  compliance_status: string;
  score: number;
  evidence: string[];
  risks: string[];
};

const env = (key: string) => Deno.env.get(key)?.trim() ?? "";
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function jsonResponse(body: Json, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function fetchWithTimeout(input: string | URL, init: RequestInit = {}) {
  const timeout = AbortSignal.timeout(MAX_EXTERNAL_MS);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return await fetch(input, { ...init, signal });
}

async function safeJson(response: Response): Promise<any> {
  const text = await response.text();
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}

async function authorizedCron(request: Request) {
  const expected = env("GOOD_WORK_DAILY_DIGEST_CRON_SECRET");
  const supplied = request.headers.get("x-good-work-cron-secret") ?? "";
  if (!expected || !supplied || expected.length > 4096 || supplied.length > 4096) return false;
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(expected)),
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(supplied)),
  ]);
  const aa = new Uint8Array(a), bb = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
  return diff === 0;
}

function dbConfig() {
  const base = env("SUPABASE_URL").replace(/\/$/, "");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !key) throw new Error("Supabase function environment is incomplete");
  return { base, key };
}

async function dbRequest(path: string, init: RequestInit = {}, schema = "public") {
  const { base, key } = dbConfig();
  const headers = new Headers(init.headers);
  headers.set("apikey", key);
  headers.set("Authorization", `Bearer ${key}`);
  headers.set("Accept-Profile", schema);
  if (init.method && init.method !== "GET") headers.set("Content-Profile", schema);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetchWithTimeout(`${base}${path}`, { ...init, headers });
  const data = await safeJson(response);
  if (!response.ok) throw new Error(`Database request failed (${response.status})`);
  return data;
}

async function rpc(name: string, args: Json = {}) {
  return await dbRequest(`/rest/v1/rpc/${encodeURIComponent(name)}`, {
    method: "POST",
    body: JSON.stringify(args),
  }, "public");
}

const clean = (value: unknown, max = 300) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const list = (value: unknown): string[] => Array.isArray(value) ? value.map(x => clean(x, 500)).filter(Boolean) : [];

function inferredRoleFamilies(constraints: Json) {
  const prefs = constraints?.career_interests ?? {};
  const resume = constraints?.resume_profile ?? {};
  const profileText = [
    resume.headline, resume.experience, resume.projects, resume.skills,
    prefs.experience_notes, prefs.strengths_notes, prefs.interests_notes,
    constraints?.skills_strengths, ...list(prefs.tasks_done), ...list(prefs.tasks_try),
  ].filter(Boolean).join(" ").toLowerCase();
  const roles = list(prefs.interests);
  const infer = (pattern: RegExp, role: string) => { if (pattern.test(profileText)) roles.push(role); };
  infer(/customer|guest|client|front desk|reception|hospitality|retail|cashier|barista|server|host/, "Customer service & hospitality");
  infer(/administrative|office|coordinat|schedul|records|data entry|calendar/, "Office & coordination");
  infer(/help desk|it support|technical support|computer support|software|technology|troubleshoot/, "Technology & digital work");
  infer(/marketing|communications|content|social media|design|writing/, "Creative & communications");
  infer(/warehouse|inventory|production|field technician|delivery|restock|stockroom/, "Hands-on & field work");
  infer(/community|patient|care assistant|program assistant|classroom aide|caregiving/, "Community & care");
  infer(/sales|account representative|customer success|business development|commission/, "Sales & business");
  return [...new Set(roles)];
}

function searchQueries(constraints: Json) {
  const families = inferredRoleFamilies(constraints);
  return [...new Set(families.flatMap(role => ROLE_TERMS[role] ?? []))];
}

function parseMinimumPay(prefs: Json, constraints: Json) {
  const text = clean(prefs?.pay ?? constraints?.pay_preferences).toLowerCase();
  const match = text.match(/\$?([0-9][0-9,]*(?:\.[0-9]+)?)/);
  if (!match || !/(hour|hourly|\/hr|year|annual|salary|\/yr|[0-9]k)/i.test(text)) return null;
  const value = Number(match[1].replaceAll(",", ""));
  if (!Number.isFinite(value)) return null;
  return value * (/[0-9]k/i.test(text) ? 1000 : 1);
}

function searchPlan(profile: Profile, now = new Date(), maxQueries = 4) {
  const constraints = profile.constraints_json ?? {};
  const prefs = constraints.career_interests ?? {};
  const roles = searchQueries(constraints);
  if (!roles.length) return [];
  const dayOfYear = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(now.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
  const queryLimit = Math.max(0, Math.min(4, Math.floor(maxQueries)));
  if (queryLimit === 0) return [];
  const start = (dayOfYear * queryLimit) % roles.length;
  const batch = Array.from({ length: Math.min(queryLimit, roles.length) }, (_, i) => roles[(start + i) % roles.length]);
  const workstyles = list(prefs.location);
  const remotePreferred = workstyles.includes("Remote") || workstyles.includes("Open to any");
  let remoteOnly = workstyles.includes("Remote") && !workstyles.includes("Hybrid") && !workstyles.includes("In person") && !workstyles.includes("Open to any");
  let location = clean(prefs.location_notes ?? constraints.work_preferences);
  if (!location && remotePreferred && !workstyles.includes("Open to any")) {
    remoteOnly = true;
    location = "United States";
  } else if (!location && workstyles.includes("Open to any")) {
    location = "United States";
  }
  if (!location) return [];
  const radiusValue = String(prefs.radius_miles ?? "");
  const radius = ["10", "25", "50", "100"].includes(radiusValue) ? Number(radiusValue) : 25;
  const schedule = list(prefs.schedule);
  const part = schedule.includes("Part time"), full = schedule.includes("Full time");
  const filterType = schedule.length === 1 && part !== full;
  const minPay = parseMinimumPay(prefs, constraints);
  return batch.map((query, index) => {
    const remote = remoteOnly || (remotePreferred && ((index + 1 + dayOfYear) % 2 === 0));
    const searchLocation = remote ? "United States" : location;
    const url = new URL(VERITAHIRE_URL);
    url.searchParams.set("what", query);
    url.searchParams.set("where", searchLocation);
    url.searchParams.set("radius_miles", String(radius));
    url.searchParams.set("posted_within_days", "7");
    if (minPay !== null) url.searchParams.set("min_pay", String(minPay));
    if (filterType) url.searchParams.set("employment_type", part ? "part_time" : "full_time");
    if (remote) url.searchParams.set("remote_only", "1");
    return { query, url: url.toString(), remote, scope: remote ? "remote nationwide" : location, location, radius, part, full, filterType, minPay, avoid: clean(constraints.avoid_preferences).toLowerCase() };
  });
}

function safeEmployerUrl(value: unknown) {
  const raw = String(value ?? "").trim();
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) || /^[0-9.]+$/.test(url.hostname)) return null;
    return raw;
  } catch { return null; }
}

function sqlLikeContains(value: string, term: string) {
  const escaped = term.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&").replaceAll("%", ".*").replaceAll("_", ".");
  try { return new RegExp(escaped, "i").test(value); } catch { return value.toLowerCase().includes(term.toLowerCase()); }
}

function normalizedKey(employer: string, title: string, location: string) {
  return [employer, title, location].map(value => value.toLowerCase().replace(/[^a-z0-9]+/g, "")).join("|");
}

function matchesFromPayload(payload: any, plan: ReturnType<typeof searchPlan>[number], seen: Set<string>, now = new Date()): Match[] {
  if (payload?.place_found === "false" || !Array.isArray(payload?.jobs)) return [];
  const result: Match[] = [];
  const today = now.toISOString().slice(0, 10);
  const cutoff = new Date(`${today}T00:00:00.000Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - 7);
  for (const raw of payload.jobs) {
    const url = safeEmployerUrl(raw?.apply_url);
    const title = clean(raw?.title);
    const employer = clean(raw?.employer, 200);
    const locationText = clean(raw?.location);
    const externalId = clean(raw?.job_id, 80);
    const confirmed = String(raw?.last_confirmed_on_employer_site ?? "").match(/^([0-9]{4}-[0-9]{2}-[0-9]{2})/)?.[1] ?? "";
    const employment = clean(raw?.employment_type, 80);
    const pay = clean(raw?.pay_as_posted ?? raw?.pay_text);
    const distance = raw?.distance_miles === "" || raw?.distance_miles == null ? null : Number(raw.distance_miles);
    if (!url || !title || !employer || !externalId || !confirmed) continue;
    const confirmedDate = new Date(`${confirmed}T00:00:00.000Z`);
    if (!Number.isFinite(confirmedDate.getTime()) || confirmedDate < cutoff) continue;
    if (plan.filterType && plan.part && employment === "full_time") continue;
    if (plan.filterType && plan.full && employment === "part_time") continue;
    if (plan.remote && raw?.remote !== true && raw?.remote !== "true") continue;
    if (plan.location.includes(",") && !plan.remote && distance !== null && Number.isFinite(distance) && distance > plan.radius) continue;
    const haystack = `${title} ${employer} ${clean(raw?.employer_industry)}`.toLowerCase();
    if (plan.avoid && plan.avoid.split(/[,;\n]+/).some(term => term.trim().length > 2 && sqlLikeContains(haystack, term.trim()))) continue;
    const key = normalizedKey(employer, title, locationText);
    if (seen.has(key)) continue;
    seen.add(key);
    const statedPay = raw?.pay_stated === true || raw?.pay_stated === "true";
    let score = title.toLowerCase().includes(plan.query.toLowerCase()) ? 78 : 70;
    if (plan.minPay !== null && statedPay) score = Math.min(100, score + 5);
    const evidence = [`Role match: ${plan.query}.`, `Search area: ${plan.scope}.`, `The employer site last confirmed this posting on ${confirmed}.`];
    if (employment) evidence.push(`The listing identifies this as ${employment.replaceAll("_", " ")} work.`);
    if (statedPay && pay) evidence.push(`The listing shows pay of ${pay}.`);
    const industry = clean(raw?.employer_industry);
    if (industry) evidence.push(`Employer industry: ${industry}.`);
    result.push({
      canonical_url: url,
      title: title.slice(0, 300),
      employer,
      location_text: locationText || null,
      compensation_text: pay || null,
      source_type: "employer_career_site",
      source_url: url,
      source_snapshot: JSON.stringify({
        provider: "VeritaHire public job search",
        external_id: externalId,
        query: plan.query,
        distance_miles: Number.isFinite(distance) ? distance : null,
        remote: plan.remote,
        employment_type: employment || null,
        employer_status: {
          status: "open",
          last_confirmed_on_employer_site: confirmed,
        },
        provider_listing: clean(raw?.page, 1000) || `https://veritahire.com/j/${encodeURIComponent(externalId)}`,
      }),
      checked_at: now.toISOString(),
      compliance_status: "public_authorized",
      score,
      evidence,
      risks: ["Review the employer posting for duties, schedule, requirements, and current availability."],
    });
  }
  return result;
}

async function searchProfile(profile: Profile, maxQueries: number) {
  const plan = searchPlan(profile, new Date(), maxQueries);
  if (!plan.length) return { matches: [] as Match[], errors: 0 };
  const seen = new Set<string>();
  const matches: Match[] = [];
  let errors = 0;
  for (const item of plan) {
    if (matches.length >= 20) break;
    try {
      const response = await fetchWithTimeout(item.url, { headers: { Accept: "application/json", "User-Agent": "Good Work public job listing reader" }, redirect: "error" });
      if (response.status !== 200) { errors++; continue; }
      const payload = await safeJson(response);
      const rows = matchesFromPayload(payload, item, seen).slice(0, 20 - matches.length);
      matches.push(...rows);
    } catch {
      errors++;
    }
  }
  return { matches, errors };
}

async function persistMatches(profileId: string, matches: Match[]) {
  if (!matches.length) return 0;
  const jobs = matches.map(({ score: _score, evidence: _evidence, risks: _risks, ...job }) => job);
  const url = new URL(`${dbConfig().base}/rest/v1/jobs`);
  url.searchParams.set("on_conflict", "canonical_url");
  const { key } = dbConfig();
  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      "Content-Profile": "job_search",
      "Accept-Profile": "job_search",
      Prefer: "resolution=ignore-duplicates,return=minimal",
    },
    body: JSON.stringify(jobs),
  });
  if (!response.ok) throw new Error(`Job save failed (${response.status})`);

  const lookupUrl = new URL(`${dbConfig().base}/rest/v1/jobs`);
  lookupUrl.searchParams.set("select", "id,canonical_url");
  lookupUrl.searchParams.set("canonical_url", `in.(${matches.map(m => `"${m.canonical_url.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`).join(",")})`);
  const ids = await dbRequest(lookupUrl.toString().replace(`${dbConfig().base}`, ""), {}, "job_search");
  if (!Array.isArray(ids) || !ids.length) return 0;
  const byUrl = new Map(ids.map((row: any) => [row.canonical_url, row.id]));
  const scores = matches.flatMap(match => {
    const jobId = byUrl.get(match.canonical_url);
    return jobId ? [{
      profile_id: profileId, job_id: jobId,
      eligibility_score: match.score, fit_score: match.score, appeal_score: match.score, total_score: match.score,
      evidence: match.evidence, risks: match.risks,
    }] : [];
  });
  if (!scores.length) return 0;
  const scoreUrl = new URL(`${dbConfig().base}/rest/v1/profile_job_scores`);
  scoreUrl.searchParams.set("on_conflict", "profile_id,job_id");
  const scoreResponse = await fetchWithTimeout(scoreUrl, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      "Content-Profile": "job_search",
      "Accept-Profile": "job_search",
      Prefer: "resolution=ignore-duplicates,return=representation",
    },
    body: JSON.stringify(scores.map(score => ({ ...score, risks: score.risks }))),
  });
  if (!scoreResponse.ok) throw new Error(`Profile match save failed (${scoreResponse.status})`);
  const inserted = await safeJson(scoreResponse);
  return Array.isArray(inserted) ? inserted.length : 0;
}

function digestNextStep(row: Profile, newMatches: number, counts: { review_count: number; interested_count: number }) {
  if (newMatches > 0) return "Review the new listings and choose Interested, Maybe, or Pass.";
  if (counts.review_count > 0) return "Review one saved job and choose Interested, Maybe, or Pass.";
  if (counts.interested_count > 0) return "Open one job you marked Interested and review its application materials.";
  if (!clean(row.location_text) || !Array.isArray(row.interests) || row.interests.length === 0) return "Add your location and the kinds of work you would consider in Preferences.";
  return "Choose Find jobs to look for current openings near your selected location.";
}

function localDateAndMinutes(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

function isDue(row: Profile, now: Date) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(row.time_text)) return false;
  let local: ReturnType<typeof localDateAndMinutes>;
  try { local = localDateAndMinutes(now, row.zone_name || "UTC"); } catch { local = localDateAndMinutes(now, "UTC"); }
  const [hour, minute] = row.time_text.split(":").map(Number);
  const target = hour * 60 + minute;
  return local.minutes >= target && local.minutes < target + 5 ? local.date : null;
}

async function claimDispatch(profileId: string, localDate: string) {
  const result = await rpc("good_work_claim_daily_email_dispatch", { p_profile_id: profileId, p_local_date: localDate });
  if (Array.isArray(result)) return result.length ? { attempts: Number(result[0]?.attempts ?? 0) || 1, payload: result[0]?.payload_json ?? null } : null;
  if (result && typeof result === "object") return result.claimed === true ? { attempts: Number(result.attempts ?? 0) || 1, payload: result.payload_json ?? null } : null;
  const attempts = Number(result);
  return Number.isFinite(attempts) && attempts > 0 ? { attempts, payload: null } : null;
}

async function persistDigestPayload(profileId: string, localDate: string, payload: Json) {
  const result = await rpc("good_work_store_daily_email_payload", {
    p_profile_id: profileId, p_local_date: localDate, p_payload: payload,
  });
  if (Array.isArray(result)) return result[0]?.payload_json ?? payload;
  if (result && typeof result === "object") return result.payload_json ?? result;
  return payload;
}

async function updateDispatch(profileId: string, localDate: string, status: "sent" | "failed", providerStatus: number | null) {
  const { base, key } = dbConfig();
  const url = new URL(`${base}/rest/v1/daily_email_dispatches`);
  url.searchParams.set("profile_id", `eq.${profileId}`);
  url.searchParams.set("local_date", `eq.${localDate}`);
  const response = await fetchWithTimeout(url, {
    method: "PATCH",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Content-Profile": "job_search", Prefer: "return=minimal" },
    body: JSON.stringify({ status, sent_at: status === "sent" ? new Date().toISOString() : null, provider_status: providerStatus }),
  });
  if (!response.ok) throw new Error(`Dispatch update failed (${response.status})`);
}

function buildDigestPayload(row: Profile, localDate: string, newMatches: number, counts: { review_count: number; interested_count: number; maybe_count: number }) {
  const next = digestNextStep(row, newMatches, counts);
  const text = `Your job search: ${newMatches} new matches, ${counts.review_count} to review, ${counts.interested_count} interested, and ${counts.maybe_count} maybe.\n\nA useful next step\n${next}\n\nOpen Good Work to continue or change your email settings: ${DIGEST_URL}`;
  const html = `<main style="font-family:Arial,sans-serif;line-height:1.5;color:#24384b;max-width:560px;margin:auto"><h1 style="font-size:24px">Your Good Work update</h1><p><strong>${newMatches}</strong> new matches · <strong>${counts.review_count}</strong> to review · <strong>${counts.interested_count}</strong> interested · <strong>${counts.maybe_count}</strong> maybe</p><h2 style="font-size:18px">A useful next step</h2><p>${next}</p><p><a href="${DIGEST_URL}" style="display:inline-block;background:#f4c558;color:#17324c;padding:12px 18px;border-radius:8px;text-decoration:none;font-weight:bold">Open Good Work</a></p><p style="font-size:13px;color:#667887">Change or turn off daily email in Preferences.</p></main>`;
  return { from: env("RESEND_FROM_EMAIL"), to: [row.email], subject: "Your Good Work update", text, html };
}

async function sendDigest(row: Profile, localDate: string, payload: Json) {
  const apiKey = env("RESEND_API_KEY"), from = env("RESEND_FROM_EMAIL");
  if (!apiKey || !from) throw new Error("Email delivery environment is incomplete");
  const response = await fetchWithTimeout(RESEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `good-work-digest/${row.profile_id}/${localDate}`,
    },
    body: JSON.stringify({ ...payload, from: payload.from || from }),
  });
  return response.status;
}

async function processProfile(row: Profile, now: Date, maxSearches: number) {
  const localDate = isDue(row, now);
  if (!localDate) return { processed: false, sent: false, errors: 0 };
  const claim = await claimDispatch(row.profile_id, localDate);
  if (!claim) return { processed: false, sent: false, errors: 0 };
  let newMatches = 0, searchErrors = 0;
  try {
    let payload = claim.payload;
    if (!payload) {
      // Keep provider usage to at most four searches per profile and local day,
      // even when a later email-delivery attempt retries the dispatch.
      if (claim.attempts === 1) {
        const search = await searchProfile(row, maxSearches);
        searchErrors = search.errors;
        newMatches = await persistMatches(row.profile_id, search.matches);
      }
      const countRows = await rpc("good_work_daily_digest_counts", { p_profile_id: row.profile_id });
      const counts = Array.isArray(countRows) ? countRows[0] : countRows;
      const normalized = {
        review_count: Number(counts?.review_count ?? 0) || 0,
        interested_count: Number(counts?.interested_count ?? 0) || 0,
        maybe_count: Number(counts?.maybe_count ?? 0) || 0,
      };
      payload = await persistDigestPayload(row.profile_id, localDate, buildDigestPayload(row, localDate, newMatches, normalized));
    }
    const providerStatus = await sendDigest(row, localDate, payload);
    const sent = providerStatus >= 200 && providerStatus < 300;
    await updateDispatch(row.profile_id, localDate, sent ? "sent" : "failed", providerStatus);
    return { processed: true, sent, errors: searchErrors };
  } catch (error) {
    try { await updateDispatch(row.profile_id, localDate, "failed", 0); } catch { /* Preserve the original failure and let the stale claim be retried. */ }
    return { processed: true, sent: false, errors: searchErrors + 1 };
  }
}

async function runDigest() {
  const now = new Date();
  const rows = await rpc("good_work_daily_digest_candidates");
  if (!Array.isArray(rows)) throw new Error("Digest candidate RPC returned an invalid result");
  // All scheduled searches share one provider IP. Reserve headroom below its
  // 30 requests per hour free limit, across every opted-in profile.
  const maxSearches = dailySearchLimit(rows.length);
  let processed = 0, sent = 0, errors = 0;
  for (let offset = 0; offset < rows.length; offset += 3) {
    const batch = rows.slice(offset, offset + 3) as Profile[];
    const results = await Promise.all(batch.map(row => processProfile(row, now, maxSearches)));
    processed += results.filter(result => result.processed).length;
    sent += results.filter(result => result.sent).length;
    errors += results.reduce((total, result) => total + result.errors, 0);
  }
  return { processed, sent, errors };
}

Deno.serve(async request => {
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);
  if (!await authorizedCron(request)) return jsonResponse({ error: "Unauthorized" }, 401);
  try {
    const result = await runDigest();
    return jsonResponse({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error";
    console.error(`${FUNCTION_NAME} failed: ${message.slice(0, 180)}`);
    return jsonResponse({ ok: false, error: "Daily digest run failed" }, 500);
  }
});
