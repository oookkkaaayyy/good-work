import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { canonicalJobUrl, isClosedJobPage, parseAshbyJobBoardPosting, parseGreenhouseJobApi, parseLeverPostingApi, parseJobPostingHtml, parseWorkablePublicJob } from "./job-posting.js";
import { fetchPublicJobPage } from "./safe-public-fetch.ts";

const allowedOrigins = new Set([
  "https://goodworkgreatjob.com",
  "https://www.goodworkgreatjob.com",
  "https://goodworkgreatjob.com",
  "https://good-work-primary.goodwork-maintainer.chatgpt.site",
]);
const stopWords = new Set(["a", "an", "and", "assistant", "associate", "coordinator", "for", "full", "in", "of", "part", "representative", "specialist", "the", "to"]);
const clean = (value: unknown, max = 300) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function originFor(request: Request) {
  const origin = request.headers.get("Origin") ?? "";
  if (allowedOrigins.has(origin) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return "https://goodworkgreatjob.com";
}

function headers(request: Request) {
  return {
    "Access-Control-Allow-Origin": originFor(request),
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
    "Cache-Control": "private, no-store",
    "Content-Type": "application/json",
  };
}

function boardFromUrl(value: unknown) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== "https:") return null;
    const parts = url.pathname.split("/").filter(Boolean);
    const host = url.hostname.toLowerCase();
    if ((host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") && parts.length >= 3 && parts[1] === "jobs" && /^[\w.-]+$/.test(parts[0])) {
      return { provider: "greenhouse", token: parts[0] };
    }
    if (host === "jobs.lever.co" && parts.length >= 2 && /^[\w.-]+$/.test(parts[0])) {
      return { provider: "lever", token: parts[0] };
    }
    if (host === "jobs.ashbyhq.com" && parts.length >= 2 && /^[\w.-]+$/.test(parts[0])) {
      return { provider: "ashby", token: parts[0] };
    }
  } catch { /* Reject malformed or unsupported links. */ }
  return null;
}

const words = (value: unknown) => clean(value, 500).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(word => word.length > 2 && !stopWords.has(word));

function matchingQuery(jobText: string, titles: string[]) {
  const jobWords = new Set(words(jobText));
  let best = "";
  let bestScore = 0;
  for (const title of titles) {
    const titleWords = [...new Set(words(title))];
    const hits = titleWords.filter(word => jobWords.has(word)).length;
    const score = hits / Math.max(1, titleWords.length);
    if (hits > 0 && score > bestScore) { best = title; bestScore = score; }
  }
  return best;
}

function metaValue(metadata: unknown, patterns: RegExp[]) {
  if (!Array.isArray(metadata)) return "";
  const row = metadata.find((item: any) => patterns.some(pattern => pattern.test(clean(item?.name, 100))));
  return clean(row?.value, 240);
}

async function fetchJson(url: string) {
  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "Good Work public job listing reader" },
    redirect: "error",
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw new Error(`Source returned ${response.status}`);
  return await response.json();
}

const knownOpenStatuses = new Set(["open", "active", "published"]);
const knownClosedStatuses = new Set(["closed", "expired", "filled", "not_found", "removed", "inactive"]);
const directCheckHosts = [
  "ats.rippling.com", "jobs.jobvite.com", "www.jobvite.com", "www.remotesource.com",
  "boards.greenhouse.io", "job-boards.greenhouse.io", "jobs.lever.co", "jobs.ashbyhq.com",
];

function directCheckAllowed(host: string) {
  return directCheckHosts.some(allowed => host === allowed || host.endsWith(`.${allowed}`));
}

async function readHtml(response: Response, limit = 1_000_000) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value.slice(0, limit - size);
      chunks.push(chunk);
      size += chunk.length;
      if (chunk.length !== value.length) break;
    }
  } finally {
    try { await reader.cancel(); } catch { /* The bounded read is complete. */ }
  }
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length; }
  return new TextDecoder().decode(joined);
}

function structuredPostingStatus(html: string) {
  const scripts = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const match of scripts) {
    try {
      const parsed = JSON.parse(match[1]);
      const queue = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length) {
        const item = queue.shift();
        if (!item || typeof item !== "object") continue;
        if (Array.isArray(item)) { queue.push(...item); continue; }
        if (item["@graph"]) queue.push(...(Array.isArray(item["@graph"]) ? item["@graph"] : [item["@graph"]]));
        const type = Array.isArray(item["@type"]) ? item["@type"] : [item["@type"]];
        if (type.includes("JobPosting")) {
          if (item.validThrough) {
            const expiry = Date.parse(String(item.validThrough));
            if (Number.isFinite(expiry) && expiry < Date.now()) return "closed";
          }
          return clean(item.title, 180) ? "open" : "unknown";
        }
      }
    } catch { /* Ignore malformed structured data and inspect the rendered page. */ }
  }
  return "unknown";
}

async function verifyDirectPosting(target: URL) {
  if (!directCheckAllowed(target.hostname.toLowerCase())) return { open: false, unavailable: true, status: "unknown" };
  try {
    const response = await fetch(target.toString(), {
      headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": "Mozilla/5.0 (compatible; Good Work posting check)" },
      redirect: "follow",
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 404 || response.status === 410) return { open: false, unavailable: false, status: "closed" };
    if (!response.ok) return { open: false, unavailable: true, status: "unknown" };
    const finalUrl = new URL(response.url);
    const html = await readHtml(response);
    const text = html.toLowerCase();
    const closedSignals = /(?:this|the) (?:job|position|listing|posting) (?:is |has been )?(?:no longer available|no longer accepting|closed|filled)|no longer accepting applications|listing unavailable|position has been filled|job not found/;
    if (closedSignals.test(text)) return { open: false, unavailable: false, status: "closed" };
    if (finalUrl.hostname === "www.jobvite.com" && finalUrl.pathname.replace(/\/$/, "") === "/support/job-seeker-support") {
      return { open: false, unavailable: false, status: "closed" };
    }
    const targetParts = target.pathname.split("/").filter(Boolean);
    const finalParts = finalUrl.pathname.split("/").filter(Boolean);
    if (finalUrl.hostname === target.hostname && finalParts.length < targetParts.length &&
      finalParts.every((part, index) => part === targetParts[index])) {
      return { open: false, unavailable: false, status: "closed" };
    }
    const structured = structuredPostingStatus(html);
    if (structured !== "unknown") return { open: structured === "open", unavailable: false, status: structured };
    return { open: false, unavailable: true, status: "unknown" };
  } catch {
    return { open: false, unavailable: true, status: "unknown" };
  }
}

async function verifyPosting(value: unknown) {
  let target: URL;
  const input = String(value ?? "");
  if (!input || input.length > 2048) return { open: false, unavailable: false, status: "invalid_url" };
  try {
    target = new URL(input);
    if (target.protocol !== "https:" || target.username || target.password || target.port ||
      !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(target.hostname) ||
      /^[0-9.]+$/.test(target.hostname) || target.hostname.endsWith(".localhost") || target.hostname.endsWith(".local")) {
      return { open: false, unavailable: false, status: "invalid_url" };
    }
    target.hash = "";
  } catch {
    return { open: false, unavailable: false, status: "invalid_url" };
  }

  const statusUrl = new URL("https://veritahire.com/api/job-status.php");
  statusUrl.searchParams.set("url", target.toString());
  try {
    const response = await fetch(statusUrl, {
      headers: { Accept: "application/json", "User-Agent": "Good Work public job listing reader" },
      redirect: "error",
      signal: AbortSignal.timeout(6500),
    });
    if (response.ok) {
      const data = await response.json();
      const status = clean(data?.status, 40).toLowerCase();
      if (knownOpenStatuses.has(status)) return { open: true, unavailable: false, status: "open", checkedAt: new Date().toISOString() };
      if (knownClosedStatuses.has(status)) return { open: false, unavailable: false, status: "closed", checkedAt: new Date().toISOString() };
    }
  } catch { /* Fall back to the employer or job-board page. */ }
  return { ...await verifyDirectPosting(target), checkedAt: new Date().toISOString() };
}

async function fetchBoard(seed: { provider: string; token: string; employer: string }, titles: string[]) {
  const token = encodeURIComponent(seed.token);
  const data = seed.provider === "greenhouse"
    ? await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs`)
    : seed.provider === "lever"
      ? await fetchJson(`https://api.lever.co/v0/postings/${token}?mode=json`)
      : await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${token}?includeCompensation=true`);
  const now = new Date().toISOString();
  const rows = seed.provider === "greenhouse" || seed.provider === "ashby"
    ? (Array.isArray(data?.jobs) ? data.jobs : [])
    : (Array.isArray(data) ? data : []);
  const normalized = rows.slice(0, 1200).flatMap((row: any) => {
    if (seed.provider === "ashby" && row?.isListed !== true) return [];
    const ashbyId = clean(row?.jobUrl || row?.applyUrl, 700).split("/").filter(Boolean).at(-1);
    const id = clean(row?.id || (seed.provider === "ashby" ? ashbyId : ""), 100);
    const title = clean(row?.title || row?.text, 180);
    const place = clean(row?.location?.name || row?.location || row?.categories?.location || row?.categories?.allLocations?.join(", "), 300);
    const description = clean(row?.content?.descriptionPlain || row?.descriptionPlain, 5000);
    const department = clean((row?.departments || []).map((item: any) => item?.name).join(" ") || row?.categories?.department || row?.categories?.team, 300);
    const query = matchingQuery(`${title} ${department}`, titles);
    if (!id || !title || !query) return [];
    const workplaceType = clean(row?.workplaceType, 40);
    const hybrid = /\bhybrid\b/i.test(`${place} ${workplaceType}`);
    const remote = !hybrid && (row?.isRemote === true || /\bremote\b/i.test(`${place} ${workplaceType}`));
    const greenhouseUrl = `https://boards.greenhouse.io/${token}/jobs/${encodeURIComponent(id)}`;
    const employerUrl = clean(row?.absolute_url || row?.hostedUrl || row?.urls?.show || row?.jobUrl, 700);
    const applyUrl = seed.provider === "greenhouse"
      ? (/^https:\/\/(boards|job-boards)\.greenhouse\.io\//i.test(employerUrl) ? employerUrl : greenhouseUrl)
      : seed.provider === "lever"
        ? clean(row?.hostedUrl || row?.urls?.show, 700)
        : clean(row?.jobUrl || row?.applyUrl, 700);
    if (!/^https:\/\//i.test(applyUrl)) return [];
    const commitment = seed.provider === "greenhouse"
      ? metaValue(row?.metadata, [/employment type|job type|schedule|commitment/i])
      : seed.provider === "lever" ? clean(row?.categories?.commitment, 80) : clean(row?.employmentType, 80);
    const pay = seed.provider === "greenhouse"
      ? metaValue(row?.metadata, [/salary|compensation|pay range/i])
      : seed.provider === "lever" ? clean(row?.salaryDescription || "", 240)
        : clean(row?.compensation?.scrapeableCompensationSalarySummary || row?.compensation?.compensationTierSummary || "", 240);
    const updated = row?.updated_at || row?.updatedAt || row?.createdAt || row?.publishedAt || "";
    const toIso = (value: unknown) => { const date = typeof value === "number" ? new Date(value) : new Date(String(value ?? "")); return Number.isFinite(date.getTime()) ? date.toISOString() : ""; };
    return [{
      job_id: `${seed.provider}:${seed.token.slice(0, 30)}:${id.slice(0, 40)}`.slice(0, 80),
      title,
      employer: seed.employer || "Employer not listed",
      location: place,
      pay_as_posted: pay,
      employment_type: commitment,
      remote,
      hybrid,
      workplace_type: workplaceType || (hybrid ? "Hybrid" : remote ? "Remote" : ""),
      apply_url: applyUrl,
      employer_posting_url: employerUrl || applyUrl,
      posted_at: toIso(row?.createdAt),
      source_updated_at: toIso(updated),
      source_checked_at: now,
      source_label: "Employer career page",
      source_platform: seed.provider,
      source_query: query,
      description,
    }];
  });
  return normalized.slice(0, 30);
}

async function handleEmployerBoards(request: Request, body: { boards?: unknown[]; titles?: unknown[] }) {

  if (request.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: headers(request) });
  if (!request.headers.get("Authorization")?.startsWith("Bearer ")) return new Response(JSON.stringify({ error: "Sign in is required" }), { status: 401, headers: headers(request) });
  if (!Array.isArray(body.boards) || !Array.isArray(body.titles)) return new Response(JSON.stringify({ jobs: [], errors: 0 }), { headers: headers(request) });
  const titles = [...new Set(body.titles.map(value => clean(value, 100)).filter(Boolean))].slice(0, 12);
  const boards = new Map<string, { provider: string; token: string; employer: string }>();
  for (const item of body.boards.slice(0, 8) as any[]) {
    const parsed = ["greenhouse", "lever", "ashby"].includes(item?.provider) && /^[\w.-]{1,100}$/.test(String(item?.token ?? ""))
      ? { provider: item.provider, token: String(item.token) }
      : boardFromUrl(item?.url);
    if (!parsed) continue;
    const key = `${parsed.provider}:${parsed.token.toLowerCase()}`;
    if (!boards.has(key)) boards.set(key, { ...parsed, employer: clean(item?.employer, 200) });
  }
  if (!titles.length || !boards.size) return new Response(JSON.stringify({ jobs: [], boards_checked: 0, errors: 0 }), { headers: headers(request) });
  const results = await Promise.all([...boards.values()].map(async seed => {
    try { return { jobs: await fetchBoard(seed, titles), error: false }; }
    catch { return { jobs: [], error: true }; }
  }));
  const byUrl = new Map<string, any>();
  for (const item of results.flatMap(result => result.jobs)) {
    const key = item.apply_url.toLowerCase().replace(/\/$/, "");
    if (!byUrl.has(key)) byUrl.set(key, item);
  }
  return new Response(JSON.stringify({
    jobs: [...byUrl.values()].slice(0, 120),
    boards_checked: boards.size,
    errors: results.filter(result => result.error).length,
  }), { headers: headers(request) });
}

async function verifyPostings(value: unknown) {
  const urls=[...new Set((Array.isArray(value)?value:[]).map(url=>clean(url,2048)).filter(Boolean))].slice(0,25);
  const results=new Array(urls.length);let next=0;
  await Promise.all(Array.from({length:Math.min(5,urls.length)},async()=>{while(next<urls.length){const index=next++;const url=urls[index];results[index]={url,...await verifyPosting(url)};}}));
  return results;
}

async function requireSignedIn(request: Request) {
  const authorization = request.headers.get("Authorization") || "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) return new Response(JSON.stringify({ error: "This posting could not be opened right now." }), { status: 503, headers: headers(request) });

  let userResponse: Response;
  try {
    userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: authorization },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return new Response(JSON.stringify({ error: "Your sign-in could not be checked. Try again." }), { status: 503, headers: headers(request) });
  }
  if (!userResponse.ok) return new Response(JSON.stringify({ error: "Sign in again to open this posting." }), { status: 401, headers: headers(request) });
  const user = await userResponse.json().catch(() => null);
  if (!user?.id || !user?.email_confirmed_at) return new Response(JSON.stringify({ error: "Confirm your email before opening a posting." }), { status: 403, headers: headers(request) });
  return null;
}

async function readJobPostingContent(request: Request, sourceUrl: string, boardCache = new Map<string, Promise<any>>(), employerHint = "") {
  const source = new URL(sourceUrl);
  if (source.hostname === "apply.workable.com") {
    const path = source.pathname.split("/").filter(Boolean);
    const shortcode = path[0] === "j" ? path[1] : path[1] === "j" ? path[2] : "";
    const accountSlug = path[0] !== "j" ? path[0] : clean(employerHint, 120).toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (shortcode && /^[a-z0-9]{6,20}$/i.test(shortcode) && accountSlug && /^[a-z0-9-]{2,80}$/.test(accountSlug)) {
      for (const endpoint of [
        `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(accountSlug)}?details=true`,
        `https://www.workable.com/api/accounts/${encodeURIComponent(accountSlug)}?details=true`,
      ]) {
        try {
          const response = await fetch(endpoint, {
            headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; GoodWork/1.0)" }, redirect: "error", signal: AbortSignal.timeout(6500)
          });
          if (response.ok && /^application\/json\b/i.test(response.headers.get("content-type") || "")) {
            const raw = await response.text();
            if (raw.length <= 2_500_000) {
              const parsed = parseWorkablePublicJob(JSON.parse(raw), shortcode, employerHint || accountSlug, sourceUrl);
              if (parsed.ok) return new Response(JSON.stringify({ ok: true, posting: parsed.posting }), { status: 200, headers: headers(request) });
            }
          }
        } catch { /* Try the next public Workable source or posting page. */ }
      }
    }
  }
  if (source.hostname === "jobs.ashbyhq.com") {
    const parts = source.pathname.split("/").filter(Boolean);
    const board = parts[0];
    const wanted = parts[1];
    if (board && wanted) {
      try {
        let boardRequest = boardCache.get(`ashby:${board.toLowerCase()}`);
        if (!boardRequest) {
          boardRequest = (async () => {
            const response = await fetch(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}?includeCompensation=true`, { headers: { Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(6500) });
            if (!response.ok || !/^application\/json\b/i.test(response.headers.get("content-type") || "")) throw new Error("Ashby posting feed unavailable");
            const raw = await response.text();
            if (raw.length > 2_000_000) throw new Error("Ashby posting feed too large");
            return JSON.parse(raw);
          })();
          boardCache.set(`ashby:${board.toLowerCase()}`, boardRequest);
        }
        const data = await boardRequest;
        const match = (Array.isArray(data.jobs) ? data.jobs : []).find((job: any) => [job.jobUrl, job.applyUrl].some((candidate: string) => {
          try { const path = new URL(candidate).pathname.split("/").filter(Boolean); return path[0]?.toLowerCase() === board.toLowerCase() && path[1]?.toLowerCase() === wanted.toLowerCase(); } catch { return false; }
        }));
        if (match) {
          const parsed = parseAshbyJobBoardPosting(match, sourceUrl);
          if (parsed.ok) return new Response(JSON.stringify({ ok: true, posting: parsed.posting }), { status: 200, headers: headers(request) });
        }
      } catch { /* Some postings are not exposed on the public job board; try the public page. */ }
    }
  }
  if (source.hostname === "jobs.lever.co" || source.hostname === "jobs.eu.lever.co") {
    const parts = source.pathname.split("/").filter(Boolean);
    const site = parts[0];
    const postingId = parts[1];
    if (site && postingId) {
      try {
        const apiHost = source.hostname === "jobs.eu.lever.co" ? "api.eu.lever.co" : "api.lever.co";
        const apiUrl = `https://${apiHost}/v0/postings/${encodeURIComponent(site)}/${encodeURIComponent(postingId)}?mode=json`;
        const apiResponse = await fetch(apiUrl, { headers: { Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(6500) });
        if (apiResponse.ok && /^application\/json\b/i.test(apiResponse.headers.get("content-type") || "")) {
          const raw = await apiResponse.text();
          if (raw.length <= 1_000_000) {
            const parsed = parseLeverPostingApi(JSON.parse(raw), sourceUrl);
            if (parsed.ok) return new Response(JSON.stringify({ ok: true, posting: parsed.posting }), { status: 200, headers: headers(request) });
          }
        }
      } catch { /* Use the public HTML reader if the Lever API is unavailable. */ }
    }
  }
  const greenhousePath = source.pathname.match(/^\/(?:[^/]+\/)?jobs\/(\d+)(?:\/|$)/);
  if ((source.hostname === "boards.greenhouse.io" || source.hostname === "job-boards.greenhouse.io") && greenhousePath) {
    const board = source.pathname.split("/").filter(Boolean)[0];
    try {
      const apiUrl = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${encodeURIComponent(greenhousePath[1])}?content=true`;
      const apiResponse = await fetch(apiUrl, {
        headers: { Accept: "application/json", "User-Agent": "Good Work public job listing reader" },
        redirect: "error",
        signal: AbortSignal.timeout(6500),
      });
      if (apiResponse.ok && /^application\/json\b/i.test(apiResponse.headers.get("content-type") || "")) {
        const raw = await apiResponse.text();
        if (raw.length <= 1_000_000) {
          const parsed = parseGreenhouseJobApi(JSON.parse(raw), sourceUrl);
          if (parsed.ok) return new Response(JSON.stringify({ ok: true, posting: parsed.posting }), { status: 200, headers: headers(request) });
        }
      }
    } catch { /* Use the ordinary public page reader below if the board API is unavailable. */ }
  }

  let response: Response;
  let finalUrl = sourceUrl;
  try {
    ({ response, finalUrl } = await fetchPublicJobPage(sourceUrl));
  } catch {
    return new Response(JSON.stringify({ error: "This employer page could not be opened. Try the posting link again." }), { status: 422, headers: headers(request) });
  }
  if (!response.ok || !/^text\/html\b|^application\/xhtml\+xml\b/i.test(response.headers.get("content-type") || "")) {
    return new Response(JSON.stringify({ error: "This employer page does not provide readable job details." }), { status: 422, headers: headers(request) });
  }
  const html = await response.text();
  if (html.length > 1_000_000) return new Response(JSON.stringify({ error: "This employer page is too large to read." }), { status: 422, headers: headers(request) });
  const parsed = parseJobPostingHtml(html, finalUrl);
  if (!parsed.ok) return new Response(JSON.stringify({ error: "This employer page does not provide a readable job description." }), { status: 422, headers: headers(request) });
  const posting = { ...parsed.posting, expired: parsed.posting.expired || isClosedJobPage(html), source_url: finalUrl };
  return new Response(JSON.stringify({ ok: true, posting }), { status: 200, headers: headers(request) });
}

async function readJobPosting(request: Request, rawUrl: unknown, alreadyAuthorized = false, employerHint = "") {
  const sourceUrl = canonicalJobUrl(rawUrl);
  if (!sourceUrl) return new Response(JSON.stringify({ error: "Enter a secure job posting link." }), { status: 400, headers: headers(request) });
  if (!alreadyAuthorized) {
    const denied = await requireSignedIn(request);
    if (denied) return denied;
  }
  return readJobPostingContent(request, sourceUrl, new Map(), employerHint);
}

async function readJobPostings(request: Request, rawUrls: unknown, rawEmployers: unknown) {
  const urls = [...new Set((Array.isArray(rawUrls) ? rawUrls : []).map(canonicalJobUrl).filter(Boolean))].slice(0, 8) as string[];
  if (!urls.length) return new Response(JSON.stringify({ results: [] }), { headers: headers(request) });
  const denied = await requireSignedIn(request);
  if (denied) return denied;
  const results = new Array(urls.length);
  const employers = Array.isArray(rawEmployers) ? rawEmployers.slice(0, 8) : [];
  const boardCache = new Map<string, Promise<any>>();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, urls.length) }, async () => {
    while (next < urls.length) {
      const index = next++;
      const sourceUrl = urls[index];
      const response = await readJobPostingContent(request, sourceUrl, boardCache, clean(employers[index], 120));
      const body = await response.json().catch(() => ({}));
      results[index] = { url: urls[index], ...body };
    }
  }));
  return new Response(JSON.stringify({ results }), { headers: headers(request) });
}

async function saveVerifiedDiscoveredJob(request: Request, listing: any) {
  const authorization = request.headers.get("Authorization") || "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return new Response(JSON.stringify({ error: "Saving is temporarily unavailable." }), { status: 503, headers: headers(request) });
  }

  let userResponse: Response;
  try {
    userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: authorization },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return new Response(JSON.stringify({ error: "Sign-in could not be verified. Try again." }), { status: 503, headers: headers(request) });
  }
  if (!userResponse.ok) return new Response(JSON.stringify({ error: "Sign in is required." }), { status: 401, headers: headers(request) });
  const user = await userResponse.json().catch(() => null);
  if (!user?.id || !user?.email_confirmed_at) {
    return new Response(JSON.stringify({ error: "Confirm your email before saving a listing." }), { status: 403, headers: headers(request) });
  }

  const fields = ["p_profile_key", "p_external_id", "p_title", "p_employer", "p_source_url"];
  if (!listing || fields.some(key => !clean(listing[key], key === "p_source_url" ? 2048 : 300))) {
    return new Response(JSON.stringify({ error: "This listing is missing required details." }), { status: 400, headers: headers(request) });
  }
  const checked = await verifyPosting(listing.p_source_url);
  if (checked.unavailable) return new Response(JSON.stringify({ error: "The employer site could not confirm this posting. Try again later." }), { status: 503, headers: headers(request) });
  if (!checked.open) return new Response(JSON.stringify({ error: "This posting is no longer listed as open." }), { status: 409, headers: headers(request) });

  // The provider result is useful for discovery, but it is not enough to
  // overwrite a saved role. Read and match the employer posting before the
  // database write so the durable record has a source-attributed description
  // from its first save. This function never receives profile evidence while
  // doing that read.
  let verifiedPosting: any;
  try {
    const postingResponse = await readJobPostingContent(request, canonicalJobUrl(listing.p_source_url)!, new Map(), listing.p_employer);
    const read = postingResponse.ok ? await postingResponse.json() : null;
    const posting = read?.posting;
    const normalize = (value: unknown) => clean(value, 300).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!posting?.description || posting.expired || normalize(posting.title) !== normalize(listing.p_title) || normalize(posting.employer) !== normalize(listing.p_employer)) {
      return new Response(JSON.stringify({ error: "The employer posting details could not be confirmed for this listing." }), { status: 422, headers: headers(request) });
    }
    verifiedPosting = {
      title: posting.title,
      employer: posting.employer,
      description: clean(posting.description, 12000),
      requirements: typeof posting.requirements === "string" ? clean(posting.requirements, 6000) : "",
      source_url: canonicalJobUrl(listing.p_source_url),
      checked_at: new Date().toISOString(),
    };
  } catch {
    return new Response(JSON.stringify({ error: "The employer posting could not be read well enough to save this listing." }), { status: 422, headers: headers(request) });
  }

  const rpcBody = { ...listing, p_auth_user_id: user.id, p_verified_posting: verifiedPosting };
  let writeResponse: Response;
  try {
    writeResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/good_work_save_verified_discovered_job`, {
      method: "POST",
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(rpcBody),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return new Response(JSON.stringify({ error: "This listing could not be saved. Try again." }), { status: 503, headers: headers(request) });
  }
  if (!writeResponse.ok) {
    const status = writeResponse.status === 403 || writeResponse.status === 401 ? 403 : 400;
    return new Response(JSON.stringify({ error: status === 403 ? "This profile is not available to this account." : "This listing could not be saved. Try again." }), { status, headers: headers(request) });
  }
  const saved = await writeResponse.json().catch(() => null);
  if (!saved?.ok) return new Response(JSON.stringify({ error: "This listing could not be saved. Try again." }), { status: 502, headers: headers(request) });
  return new Response(JSON.stringify(saved), { status: 200, headers: headers(request) });
}

async function prepareUserJob(request: Request, rawUrl: unknown, rawProfileKey: unknown) {
  const authorization = request.headers.get("Authorization") || "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const sourceUrl = canonicalJobUrl(rawUrl);
  const profileKey = clean(rawProfileKey, 80);
  if (!sourceUrl || !profileKey) return new Response(JSON.stringify({ error: "Enter a secure job posting link." }), { status: 400, headers: headers(request) });
  if (!supabaseUrl || !anonKey || !serviceKey) return new Response(JSON.stringify({ error: "This could not be prepared right now. Try again." }), { status: 503, headers: headers(request) });

  let userResponse: Response;
  try {
    userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: authorization },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return new Response(JSON.stringify({ error: "Your sign-in could not be checked. Try again." }), { status: 503, headers: headers(request) });
  }
  if (!userResponse.ok) return new Response(JSON.stringify({ error: "Sign in again to prepare documents." }), { status: 401, headers: headers(request) });
  const user = await userResponse.json().catch(() => null);
  if (!user?.id || !user?.email_confirmed_at) return new Response(JSON.stringify({ error: "Confirm your email before preparing documents." }), { status: 403, headers: headers(request) });

  let response: Response;
  try {
    ({ response } = await fetchPublicJobPage(sourceUrl));
  } catch {
    return new Response(JSON.stringify({ error: "This job page could not be opened. Check the link and try again." }), { status: 422, headers: headers(request) });
  }
  if (!response.ok || !/^text\/html\b|^application\/xhtml\+xml\b/i.test(response.headers.get("content-type") || "")) {
    return new Response(JSON.stringify({ error: "This job page could not be read. Try its employer posting link." }), { status: 422, headers: headers(request) });
  }
  const html = await response.text();
  if (html.length > 1_000_000) return new Response(JSON.stringify({ error: "This job page is too large to read." }), { status: 422, headers: headers(request) });
  if (isClosedJobPage(html)) return new Response(JSON.stringify({ error: "This posting is no longer open." }), { status: 409, headers: headers(request) });
  const parsed = parseJobPostingHtml(html, sourceUrl);
  if (!parsed.ok || parsed.posting.expired) return new Response(JSON.stringify({ error: parsed.posting?.expired ? "This posting has expired." : "This page does not include enough job details to prepare accurate documents." }), { status: 422, headers: headers(request) });
  const posting = parsed.posting;

  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sourceUrl));
  const externalId = `user-link:${[...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("")}`;
  const rpcBody = {
    p_auth_user_id: user.id,
    p_profile_key: profileKey,
    p_external_id: externalId,
    p_title: posting.title,
    p_employer: posting.employer,
    p_location_text: [posting.location, posting.remote ? "Remote" : ""].filter(Boolean).join(" · "),
    p_compensation_text: posting.compensation || "",
    p_source_url: sourceUrl,
    p_employment_type: posting.employment_type || "",
    p_remote: posting.remote,
    p_manual_job: posting,
  };
  let writeResponse: Response;
  try {
    writeResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/good_work_save_user_link_job`, {
      method: "POST",
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(rpcBody),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return new Response(JSON.stringify({ error: "The job could not be added. Try again." }), { status: 503, headers: headers(request) });
  }
  if (!writeResponse.ok) {
    const status = writeResponse.status === 403 || writeResponse.status === 401 ? 403 : 400;
    return new Response(JSON.stringify({ error: status === 403 ? "This profile is not available to this account." : "The job could not be added. Try again." }), { status, headers: headers(request) });
  }
  const saved = await writeResponse.json().catch(() => null);
  if (!saved?.ok || !saved?.job_id) return new Response(JSON.stringify({ error: "The job could not be added. Try again." }), { status: 502, headers: headers(request) });
  return new Response(JSON.stringify({ ok: true, job_id: saved.job_id, posting }), { status: 200, headers: headers(request) });
}

const allowedHosts=new Set(["boards.greenhouse.io","job-boards.greenhouse.io","jobs.ashbyhq.com","jobs.lever.co","www.cambiumlearning.com","www.getalma.com"]);
function isAllowed(url:string){try{const p=new URL(url);if(p.protocol!=="https:")return false;return [...allowedHosts].some(h=>p.hostname===h||p.hostname.endsWith("."+h));}catch{return false;}}
Deno.serve(async(request)=>{
  if(request.method==="OPTIONS")return new Response("ok",{headers:headers(request)});
  if(request.method!=="POST")return new Response("Method not allowed",{status:405,headers:headers(request)});
  const auth=request.headers.get("Authorization");if(!auth?.startsWith("Bearer "))return new Response("Unauthorized",{status:401,headers:headers(request)});
  let body:any;try{body=await request.json();}catch{return new Response("Invalid JSON",{status:400,headers:headers(request)});}
  if(body?.operation==="verify_posting"){
    const result=await verifyPosting(body.url);
    return new Response(JSON.stringify(result),{headers:headers(request),status:result.unavailable?503:200});
  }
  if(body?.operation==="verify_postings"){
    const results=await verifyPostings(body.urls);
    return new Response(JSON.stringify({results}),{headers:headers(request)});
  }
  if(body?.operation==="read_job_posting")return readJobPosting(request,body.url,false,clean(body.employer,120));
  if(body?.operation==="read_job_postings")return readJobPostings(request,body.urls,body.employers);
  if(body?.operation==="save_verified_discovered_job")return saveVerifiedDiscoveredJob(request,body.listing);
  if(body?.operation==="prepare_user_job")return prepareUserJob(request,body.url,body.profile_key);
  if(body?.operation==="employer_boards")return handleEmployerBoards(request,body);
  const urls=[...new Set((body.urls??[]).filter(isAllowed))].slice(0,25);
  if(!urls.length)return new Response(JSON.stringify({accepted:[],rejected:body.urls??[],policy:"public-authorized-only"}),{status:400,headers:headers(request)});
  return new Response(JSON.stringify({accepted:urls,rejected:(body.urls??[]).filter((u:string)=>!urls.includes(u)),policy:"public-authorized-only",rules:{no_linkedin_scraping:true,no_captcha_bypass:true,no_auto_apply:true}}),{status:200,headers:headers(request)});
});
