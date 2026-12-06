import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "@supabase/supabase-js";
import { resolveSupabaseClientConfig } from "./supabase-client-config.js";
import "./style.css";
import {
  CONTENT_GUIDANCE,
  buildJobDocuments,
  coverLetterBlockRole,
  documentBlocks,
  documentBlocksText,
  documentSectionText,
  downloadJobDocumentPdf,
  downloadJobDocumentWord,
  draftApplicationAnswer,
  makeInterviewGuide,
  makeInterviewQuestions,
  publicationContactParts,
  resumeBlocksFromText,
  resolveInterviewAnswer,
  splitExperienceEmployerLocation,
  splitExperienceHeading,
  suggestedInterviewAnswer,
} from "./content-engine.js";
import {
  assessDiscoveredJob,
  buildDiscoveryPlan,
  canSaveEmployerUrl,
  emptySearchActions,
  normalizeWorkplace,
} from "./job-discovery.js";
import { createPostingChecker } from "./posting-verifier.js";
import {
  dedupeJobListings,
  employerBoardSeeds,
  employerLocationMatches,
  mergeEmployerListings,
} from "./ats-sources.js";
import {
  previewJobs,
  previewProfile,
  previewRefinements,
  previewResume,
} from "./qa-preview.js";
import { createSequenceGuard, profileJobCacheKey } from "./profile-session.js";
import { isCurrentMatch, mergePostingStatuses } from "./posting-status.js";
import {
  displayEvidenceText,
  mergeProfileRefinements,
  profileSearchNudge,
} from "./profile-normalization.js";
import { settleLimited } from "./search-requests.js";
import { retryRead } from "./reliable-rpc.js";
import {
  AUTH_CLIENT_OPTIONS,
  authBootstrapView,
  authFailureMessage,
  authRetryDelaySeconds,
  expiredAuthLink,
} from "./auth-flow.js";
import {
  accountStatus,
  accountSummary,
  filterAccounts,
  setupProgress,
} from "./account-dashboard.js";
import {
  jobFitEvidence,
  jobLocationLabel,
  postingDescriptionBlocks,
} from "./listing-content.js";
import {
  documentJobSource,
  hasVerifiedDocumentPosting,
} from "./job-document-source.js";
function useDialogKeys(ref, onClose, enabled = true) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (!enabled) return;
    const root = ref.current;
    if (!root) return;
    const focusable = () =>
      [
        ...root.querySelectorAll(
          'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => el.getClientRects().length);
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current?.();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusable();
      if (!items.length) {
        e.preventDefault();
        root.focus();
        return;
      }
      const first = items[0],
        last = items.at(-1);
      if (
        e.shiftKey &&
        (document.activeElement === first ||
          document.activeElement === root ||
          !root.contains(document.activeElement))
      ) {
        e.preventDefault();
        last.focus();
      } else if (
        !e.shiftKey &&
        (document.activeElement === last ||
          !root.contains(document.activeElement))
      ) {
        e.preventDefault();
        first.focus();
      }
    };
    const first = focusable()[0];
    (first || root).focus();
    root.addEventListener("keydown", onKey);
    return () => root.removeEventListener("keydown", onKey);
  }, [ref, enabled]);
}
// The URL and publishable key are browser-safe. Never place a service-role key here.
const authAwareFetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input.url;
  if (!url.includes("/auth/v1/otp")) return fetch(input, init);
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), 15000),
    upstream = init.signal,
    onAbort = () => controller.abort();
  if (upstream) {
    if (upstream.aborted) controller.abort();
    else upstream.addEventListener("abort", onAbort, { once: true });
  }
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    upstream?.removeEventListener("abort", onAbort);
  }
};
const previewScenario = new URLSearchParams(location.search).get("preview");
const previewMode =
  import.meta.env.DEV &&
  ["localhost", "127.0.0.1"].includes(location.hostname) &&
  ["1", "empty", "one", "many", "results"].includes(previewScenario);
const previewFeed =
  previewScenario === "empty"
    ? []
    : previewScenario === "one"
      ? [previewJobs[0]]
      : previewScenario === "many"
        ? Array.from({ length: 12 }, (_, i) => ({
            ...previewJobs[i % previewJobs.length],
            job_id: "sample-job-" + (i + 1),
            title:
              previewJobs[i % previewJobs.length].title +
              (i > 2 ? " " + (i + 1) : ""),
          }))
        : previewJobs;
const previewResults = previewJobs.map((job) => ({
  ...job,
  apply_url: job.source_url,
  location: job.location_text,
  pay_as_posted: job.compensation_text,
  canSave: true,
  assessment: {
    matches: job.score_evidence.map((item) => item.fact),
    cautions: job.score_risks.map((item) => item.fact),
    score: job.total_score,
    viable: true,
  },
}));
const supabaseConfig = previewMode
  ? null
  : resolveSupabaseClientConfig(import.meta.env);
// AUTH_CLIENT_OPTIONS keeps browser sessions readable across production Site releases.
const supabase = previewMode
  ? null
  : createClient(supabaseConfig.url, supabaseConfig.key, {
      auth: AUTH_CLIENT_OPTIONS,
      global: { fetch: authAwareFetch },
    });
function safeDisplayText(value) {
  return displayEvidenceText(value).replaceAll(
    String.fromCharCode(0x2014),
    ",",
  );
}
function cleanJobTitle(value) {
  return safeDisplayText(value || "");
}
async function postingReadError(error, data, fallback) {
  if (data?.error) return data.error;
  try {
    const response = error?.context;
    if (response?.json) return (await response.json())?.error || fallback;
  } catch {}
  return fallback;
}
function App() {
  const preview = previewMode;
  const [session, setSession] = useState(null),
    [authReady, setAuthReady] = useState(preview),
    [busy, setBusy] = useState(!preview),
    [loadError, setLoadError] = useState(""),
    [isOwner, setIsOwner] = useState(false),
    [profile, setProfile] = useState(preview ? previewProfile : null),
    [profiles, setProfiles] = useState([]),
    [selectedProfileKey, setSelectedProfileKey] = useState(
      preview ? "sample" : "andrew",
    ),
    [feed, setFeed] = useState(preview ? previewFeed : []),
    [homeWork, setHomeWork] = useState([]),
    [refinements, setRefinements] = useState(preview ? previewRefinements : {}),
    [admin, setAdmin] = useState(false),
    [tab, setTab] = useState("home"),
    [active, setActive] = useState(null),
    [notice, setNotice] = useState(""),
    [resume, setResume] = useState(preview ? previewResume : null),
    [resumeOpen, setResumeOpen] = useState(false),
    [wizard, setWizard] = useState(false),
    [answers, setAnswers] = useState({}),
    [siteData, setSiteData] = useState({ jobs: [], profiles: [] }),
    [authSubmitting, setAuthSubmitting] = useState(false),
    [authMessage, setAuthMessage] = useState(""),
    [authEmail, setAuthEmail] = useState(""),
    [authCooldown, setAuthCooldown] = useState({ email: "", until: 0 }),
    [authNow, setAuthNow] = useState(Date.now()),
    [discovery, setDiscovery] = useState(
      previewScenario === "results"
        ? {
            busy: false,
            results: previewResults,
            error: "",
            query: "",
            place: "Pittsburgh, PA",
            plan: { queries: [], nextQueryOffset: null },
            nextPages: [],
            nextQueryOffset: null,
          }
        : { busy: false, results: [], error: "", query: "", place: "" },
    ),
    [preparingJob, setPreparingJob] = useState(false),
    [openJobLinkRequest, setOpenJobLinkRequest] = useState(false);
  const authSubmitLock = useRef(false),
    detailCache = useRef({}),
    postingChecker = useRef(null),
    [savingJobUrl, setSavingJobUrl] = useState("");
  const profileLoadGuard = useRef(null),
    detailGuard = useRef(null),
    discoveryGuard = useRef(null),
    selectedProfileRef = useRef(
      profile?.profile_key || (preview ? "sample" : "andrew"),
    );
  if (!profileLoadGuard.current)
    profileLoadGuard.current = createSequenceGuard();
  if (!detailGuard.current) detailGuard.current = createSequenceGuard();
  if (!discoveryGuard.current) discoveryGuard.current = createSequenceGuard();
  const profileRef = useRef(profile),
    prefSaveQueue = useRef(Promise.resolve());
  profileRef.current = profile;
  const flash = (s) => {
    setNotice(s);
    setTimeout(() => setNotice(""), 3000);
  };
  const requestJobLink = () => {
    setTab("jobs");
    setOpenJobLinkRequest(true);
  };
  const authWait =
    authCooldown.email === authEmail.trim().toLowerCase()
      ? Math.max(0, Math.ceil((authCooldown.until - authNow) / 1000))
      : 0;
  if (!postingChecker.current)
    postingChecker.current = createPostingChecker((url, signal) =>
      supabase.functions.invoke("job-search-ingest-public", {
        body: { operation: "verify_posting", url },
        signal,
      }),
    );
  const checkPosting = postingChecker.current;
  useEffect(() => {
    if (preview) {
      setAuthReady(true);
      return;
    }
    let initialized = false,
      lastUserId = null;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_, s) => {
      setAuthReady(true);
      const userId = s?.user?.id || null;
      if (initialized && userId === lastUserId) return;
      initialized = true;
      lastUserId = userId;
      setSession(s);
      if (!s) setBusy(false);
    });
    return () => subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (session && !preview) initialize();
  }, [session?.user?.id]);
  async function initialize(requestedKey = selectedProfileKey) {
    const request = profileLoadGuard.current.next();
    selectedProfileRef.current = requestedKey;
    detailGuard.current.invalidate();
    discoveryGuard.current.invalidate();
    setBusy(true);
    setLoadError("");
    setActive(null);
    setProfile(null);
    setFeed([]);
    setHomeWork([]);
    setRefinements({});
    setResume(null);
    setAnswers({});
    setWizard(false);
    setSavingJobUrl("");
    setDiscovery({ busy: false, results: [], error: "", query: "", place: "" });
    try {
      const [owners, memberResult] = await Promise.all([
        retryRead(() => supabase.rpc("good_work_owner_profiles")),
        retryRead(() => supabase.rpc("good_work_my_profile")),
      ]);
      if (!profileLoadGuard.current.isCurrent(request)) return;
      if (owners.error) {
        setLoadError(
          "Your account could not load. Check your connection and try again.",
        );
        return;
      }
      const owner = Array.isArray(owners.data) && owners.data.length > 0;
      const all = owner ? owners.data : [];
      setIsOwner(owner);
      setProfiles(all);
      let memberRows = Array.isArray(memberResult.data)
        ? memberResult.data
        : [];
      if (!owner && !memberResult.error && !memberRows.length) {
        const { data: setupRows, error: setupError } = await supabase.rpc(
          "good_work_create_self_service_profile",
        );
        if (!profileLoadGuard.current.isCurrent(request)) return;
        if (!setupError && Array.isArray(setupRows) && setupRows.length)
          memberRows = setupRows;
        else if (setupError) {
          const errorText = String(setupError.message || "");
          setLoadError(
            errorText.includes("GW_PROFILE_INVITATION_PENDING")
              ? "A profile invitation is waiting for this email. Open its link to continue."
              : errorText.includes("GW_SELF_SIGNUP_CLOSED")
                ? "New profile setup is temporarily unavailable. Please try again later."
                : errorText.includes("GW_ACCOUNT_PAUSED")
                  ? "Your Good Work access is paused. Contact the site owner."
                  : errorText.includes("GW_ACCOUNT_REMOVED")
                    ? "This Good Work profile was removed. Contact the site owner if you need access again."
                    : "Your sign-in worked, but profile setup could not finish. Try again.",
          );
          return;
        }
      }
      const preferredOwnerProfile =
        all.find((x) => x.profile_key === "andrew") ||
        all.find(
          (x) =>
            x.is_owner === true ||
            x.role === "owner" ||
            x.owner_profile === true,
        ) ||
        all.find((x) => /^(andrew|owner)([-_]|$)/i.test(x.profile_key || "")) ||
        all.find((x) => /andrew\s+zarnich/i.test(x.display_name || ""));
      const base = owner
        ? all.find((x) => x.profile_key === requestedKey) ||
          preferredOwnerProfile ||
          all.find((x) => x.profile_key === "primary") ||
          all[0]
        : memberRows[0];
      if (!base) {
        setLoadError(
          !owner && memberResult.error
            ? "Your profile could not load. Check your connection and try again."
            : "Your sign-in worked, but setup could not finish. Try again.",
        );
        return;
      }
      const key = base.profile_key;
      selectedProfileRef.current = key;
      setSelectedProfileKey(key);
      const primaryOwner = owner && key === "primary";
      const [feedResult, refResult, docResult, homeResult] = await Promise.all([
        retryRead(() =>
          primaryOwner
            ? supabase.rpc("good_work_primary_owner_feed")
            : owner
              ? supabase.rpc("good_work_owner_feed_for_profile", {
                  p_profile_key: key,
                })
              : supabase.rpc("good_work_feed_for_profile", {
                  p_profile_key: key,
                }),
        ),
        retryRead(() =>
          primaryOwner
            ? supabase.rpc("good_work_primary_owner_refinements")
            : owner
              ? supabase.rpc("good_work_owner_refinements_for_profile", {
                  p_profile_key: key,
                })
              : supabase.rpc("good_work_refinements_for_profile", {
                  p_profile_key: key,
                }),
        ),
        retryRead(() =>
          primaryOwner
            ? supabase.rpc("good_work_primary_owner_document")
            : owner
              ? supabase.rpc("good_work_owner_resume_document_for_profile", {
                  p_profile_key: key,
                })
              : supabase.rpc("good_work_resume_document_for_profile", {
                  p_profile_key: key,
                }),
        ),
        retryRead(() =>
          supabase.rpc("good_work_home_work", { p_profile_key: key }),
        ),
      ]);
      if (!profileLoadGuard.current.isCurrent(request)) return;
      if (feedResult.error) {
        setLoadError("Your job matches could not load. Try again.");
        return;
      }
      const rawFeed = feedResult.data || [];
      let verifiedFeed = rawFeed;
      if (rawFeed.length) {
        const urls = [
          ...new Set(
            rawFeed
              .filter((row) => row.source_type !== "user_shared_link")
              .map((row) => row.source_url)
              .filter(Boolean),
          ),
        ];
        if (urls.length) {
          try {
            const checked = await supabase.functions.invoke(
              "job-search-ingest-public",
              { body: { operation: "verify_postings", urls } },
            );
            if (
              !profileLoadGuard.current.isCurrent(request) ||
              selectedProfileRef.current !== key
            )
              return;
            verifiedFeed = mergePostingStatuses(
              rawFeed,
              checked.data?.results || [],
            );
          } catch {
            verifiedFeed = rawFeed.map((row) => ({
              ...row,
              posting_status: "unconfirmed",
            }));
          }
        }
      }
      const rows = refResult.data || [];
      const normalizedConstraints = mergeProfileRefinements(
        base.constraints_json || {},
        rows,
      );
      setProfile({
        ...base,
        evidence: base.evidence || [],
        constraints_json: normalizedConstraints,
      });
      const onboardingComplete = Boolean(
        normalizedConstraints.product_settings?.onboarding_complete ||
        normalizedConstraints.career_interests?.product_settings
          ?.onboarding_complete,
      );
      const needsGuidedSetup =
        normalizedConstraints.template_version === 2 ||
        base.profile_status === "provisional";
      if (!owner && needsGuidedSetup && !onboardingComplete) {
        setAnswers(
          wizardInitialAnswers({
            ...base,
            constraints_json: normalizedConstraints,
          }),
        );
        setWizard(true);
      }
      setFeed(
        verifiedFeed.map((j) => ({
          ...j,
          title: cleanJobTitle(j.title),
          profile_key: key,
        })),
      );
      setRefinements(Object.fromEntries(rows.map((x) => [x.question_key, x])));
      setResume(docResult.data?.[0] || null);
      setHomeWork(homeResult.data || []);
      if (refResult.error || docResult.error)
        setLoadError("Some profile details could not load. Retry when ready.");
      if (owner) {
        const { data: d, error: de } = await supabase.rpc(
          "good_work_admin_data",
        );
        if (!profileLoadGuard.current.isCurrent(request)) return;
        if (!de) setSiteData(d || { jobs: [], profiles: [] });
      }
    } catch {
      if (profileLoadGuard.current.isCurrent(request))
        setLoadError(
          "Your profile could not load. Check your connection and try again.",
        );
    } finally {
      if (profileLoadGuard.current.isCurrent(request)) setBusy(false);
    }
  }
  async function login(e) {
    e.preventDefault();
    if (authSubmitLock.current) return;
    const email = authEmail.trim().toLowerCase(),
      remaining =
        authCooldown.email === email
          ? Math.ceil((authCooldown.until - Date.now()) / 1000)
          : 0;
    if (remaining > 0) {
      setAuthMessage(
        `A link was just requested. Try again in ${remaining} seconds.`,
      );
      return;
    }
    authSubmitLock.current = true;
    const options = {
      emailRedirectTo: location.origin,
      shouldCreateUser: false,
    };
    setAuthSubmitting(true);
    setAuthMessage("Sending your sign-in link...");
    try {
      const { error } = await supabase.auth.signInWithOtp({ email, options });
      if (error) {
        const wait = authRetryDelaySeconds(error);
        if (wait) setAuthCooldown({ email, until: Date.now() + wait * 1000 });
        setAuthMessage(authFailureMessage(error));
      } else {
        setAuthCooldown({ email, until: Date.now() + 60000 });
        setAuthMessage(
          "Link sent. Open the newest email link once on this device.",
        );
      }
    } catch (error) {
      const wait = authRetryDelaySeconds(error) || 60;
      setAuthCooldown({ email, until: Date.now() + wait * 1000 });
      setAuthMessage(authFailureMessage(error));
    } finally {
      authSubmitLock.current = false;
      setAuthSubmitting(false);
    }
  }
  useEffect(() => {
    if (expiredAuthLink(location.search, location.hash)) {
      setAuthMessage(
        "That link has expired. Request a new one and open the newest email.",
      );
      history.replaceState(null, "", location.pathname);
    }
  }, []);
  useEffect(() => {
    if (!authCooldown.until) return;
    const timer = setInterval(() => setAuthNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [authCooldown.until]);
  async function openJob(job, initialTab = "Overview", initialDoc = "resume") {
    const profileKey = profile?.profile_key;
    if (!profileKey || (job.profile_key && job.profile_key !== profileKey))
      return;
    const cacheKey = profileJobCacheKey(profileKey, job.job_id);
    const request = detailGuard.current.next();
    setActive({
      ...job,
      initialTab,
      initialDoc,
      detail_profile_key: profileKey,
      detailLoading: !preview && !detailCache.current[cacheKey],
    });
    if (preview) return;
    if (detailCache.current[cacheKey]) {
      setActive({
        ...job,
        ...detailCache.current[cacheKey],
        detail_profile_key: profileKey,
        detailLoading: false,
      });
      return;
    }
    const result =
      isOwner && profileKey === "primary"
        ? await supabase.rpc("good_work_primary_owner_job", {
            p_job_id: job.job_id,
          })
        : isOwner
          ? await supabase.rpc("good_work_owner_job_detail_for_profile", {
              p_profile_key: profileKey,
              p_job_id: job.job_id,
            })
          : await supabase.rpc("good_work_job_detail_for_profile", {
              p_profile_key: profileKey,
              p_job_id: job.job_id,
            });
    if (
      !detailGuard.current.isCurrent(request) ||
      selectedProfileRef.current !== profileKey
    )
      return;
    if (result.error) {
      setActive((a) =>
        a?.detail_profile_key === profileKey && a?.job_id === job.job_id
          ? {
              ...a,
              detailLoading: false,
              detailError: "Company details could not load. Try again.",
            }
          : a,
      );
      return;
    }
    const detail = result.data?.[0] || {};
    if (detail.title) detail.title = cleanJobTitle(detail.title);
    detailCache.current[cacheKey] = detail;
    setActive((a) =>
      a?.detail_profile_key === profileKey && a?.job_id === job.job_id
        ? {
            ...a,
            ...detail,
            initialTab,
            initialDoc,
            detail_profile_key: profileKey,
            detailLoading: false,
          }
        : a,
    );
    const sourceUrl =
      detail.source_url || job.source_url || detail.apply_url || job.apply_url;
    if (sourceUrl && !detail.description && canSaveEmployerUrl(sourceUrl)) {
      try {
        const { data, error } = await supabase.functions.invoke(
          "job-search-ingest-public",
          {
            body: {
              operation: "read_job_posting",
              url: sourceUrl,
              employer: detail.employer || job.employer,
            },
          },
        );
        const description = !error && data?.posting?.description;
        if (
          description &&
          detailGuard.current.isCurrent(request) &&
          selectedProfileRef.current === profileKey
        ) {
          const enriched = { ...detail, description };
          detailCache.current[cacheKey] = enriched;
          setActive((a) =>
            a?.detail_profile_key === profileKey && a?.job_id === job.job_id
              ? { ...a, description: a.description || description }
              : a,
          );
        }
      } catch {}
    }
  }
  async function savePref(key, val, status = "answered") {
    const pending = prefSaveQueue.current.then(() =>
      savePrefNow(key, val, status),
    );
    prefSaveQueue.current = pending.catch(() => false);
    return pending;
  }
  async function savePrefNow(key, val, status = "answered") {
    const profile = profileRef.current;
    if (!profile) return false;
    const saved =
      key === "career_interests" && typeof val === "string"
        ? {
            ...(profile.constraints_json?.career_interests || {}),
            interests: val
              .split(/[,;\n]+/)
              .map((x) => x.trim())
              .filter(Boolean),
          }
        : val;
    const ev = [
      ...(profile.evidence || []).filter((x) => x.key !== key),
      {
        key,
        fact: saved,
        source: "user_selected",
        updated_at: new Date().toISOString(),
      },
    ];
    const constraints = { ...(profile.constraints_json || {}), [key]: saved };
    const currentInterests = constraints.career_interests || {};
    if (key === "career_interests") {
      if (saved.product_settings)
        constraints.product_settings = saved.product_settings;
      if (Object.hasOwn(saved, "location_notes"))
        constraints.work_preferences = saved.location_notes || "";
      if (Object.hasOwn(saved, "schedule"))
        constraints.schedule_pattern = saved.schedule || [];
      if (Object.hasOwn(saved, "pay"))
        constraints.pay_preferences = saved.pay || "";
    } else if (key === "work_preferences")
      constraints.career_interests = {
        ...currentInterests,
        location_notes: saved,
      };
    else if (key === "schedule_pattern")
      constraints.career_interests = {
        ...currentInterests,
        schedule: Array.isArray(saved) ? saved : [saved],
      };
    else if (key === "pay_preferences")
      constraints.career_interests = { ...currentInterests, pay: saved };
    if (preview) {
      profileRef.current = {
        ...profile,
        evidence: ev,
        constraints_json: constraints,
      };
      setProfile(profileRef.current);
      setRefinements((v) => ({ ...v, [key]: { value_json: saved, status } }));
      setFeed((a) =>
        rankFeed(a, { ...profile, constraints_json: constraints }),
      );
      flash("Sample preview only.");
      return true;
    }
    const args = {
      p_profile_key: profile.profile_key,
      p_evidence: ev,
      p_constraints: constraints,
      p_question_key: key,
      p_value: saved,
      p_status: status,
    };
    const result =
      isOwner && profile.profile_key === "primary"
        ? await supabase.rpc("good_work_primary_owner_save_preferences", {
            p_profile_id: profile.profile_id || profile.id,
            p_evidence: ev,
            p_constraints: constraints,
            p_question_key: key,
            p_value: saved,
            p_status: status,
          })
        : isOwner
          ? await supabase.rpc(
              key === "resume_profile"
                ? "good_work_owner_save_resume_profile"
                : "good_work_owner_save_preferences_for_profile",
              key === "resume_profile"
                ? {
                    p_profile_key: profile.profile_key,
                    p_resume_profile: saved,
                  }
                : args,
            )
          : await supabase.rpc("good_work_save_preferences_for_profile", args);
    const { error } = result;
    if (error) {
      flash(
        "Your changes are still here. Check your connection and try again.",
      );
      return false;
    } else {
      profileRef.current = {
        ...profile,
        evidence: ev,
        constraints_json: constraints,
      };
      setProfile(profileRef.current);
      setRefinements((v) => ({ ...v, [key]: { value_json: saved, status } }));
      const fresh =
        isOwner && profile.profile_key === "primary"
          ? await supabase.rpc("good_work_primary_owner_feed")
          : isOwner
            ? await supabase.rpc("good_work_owner_feed_for_profile", {
                p_profile_key: profile.profile_key,
              })
            : await supabase.rpc("good_work_feed_for_profile", {
                p_profile_key: profile.profile_key,
              });
      if (fresh.data)
        setFeed(
          fresh.data.map((j) => ({
            ...j,
            title: cleanJobTitle(j.title),
            profile_key: profile.profile_key,
          })),
        );
      return true;
    }
  }
  async function upload(file) {
    if (!file) return;
    if (
      file.size > 10 * 1024 * 1024 ||
      ![
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/msword",
      ].includes(file.type)
    ) {
      flash("Choose a PDF or Word résumé under 10 MB.");
      return;
    }
    let extracted;
    try {
      const { extractResumeFile } = await import("./resume-import.js");
      extracted = await extractResumeFile(file);
    } catch {
      extracted = {
        profile: null,
        message: "Could not extract text. Enter the résumé details below.",
      };
    }
    const raw = await file.arrayBuffer();
    let binary = "";
    new Uint8Array(raw).forEach((b) => (binary += String.fromCharCode(b)));
    const base64 = btoa(binary);
    const uploadArgs = {
      p_profile_key: profile.profile_key,
      p_file_name: file.name,
      p_mime_type: file.type,
      p_base64: base64,
    };
    const result =
      isOwner && profile.profile_key === "primary"
        ? await supabase.rpc("good_work_primary_owner_upload_document", {
            p_file_name: file.name,
            p_mime_type: file.type,
            p_base64: base64,
          })
        : isOwner
          ? await supabase.rpc(
              "good_work_owner_upload_resume_for_profile",
              uploadArgs,
            )
          : await supabase.rpc(
              "good_work_upload_resume_for_profile",
              uploadArgs,
            );
    if (result.error) {
      flash(
        "The résumé file is still available on your device. Check your connection and try again.",
      );
      return;
    }
    setResume({ file_name: file.name, mime_type: file.type });
    if (extracted?.profile) {
      const saved = await savePref("resume_profile", {
        ...extracted.profile,
        name: extracted.profile?.name || profile?.display_name || "",
      });
      if (!saved)
        flash(
          "The file is available, but its details could not sync yet. Try again when connected.",
        );
      return;
    }
    if (!extracted?.profile && extracted?.message) flash(extracted.message);
  }
  async function finishWizard() {
    const root = profile?.constraints_json || {},
      settings = root.product_settings || answers.product_settings || {},
      payload = {
        location: answers.location || [],
        location_notes: answers.location_text || "",
        radius_miles: Number(answers.radius_miles) || 25,
        interests: answers.interests || [],
        interests_notes: answers.interests_text || "",
        schedule: answers.schedule || [],
        pay: answers.pay || "",
        strengths: answers.strengths || [],
        strengths_notes: answers.strengths_text || "",
        tasks_done: answers.tasks_done || [],
        tasks_try: answers.tasks_try || [],
        experience_notes: answers.experience_text || "",
        product_settings: {
          ...settings,
          experience_mode:
            answers.experience_mode || settings.experience_mode || "simple",
          setup_steps: {
            ...(settings.setup_steps || {}),
            ...(answers.setup_steps || {}),
          },
          onboarding_complete: true,
          daily_email: settings.daily_email || {
            enabled: false,
            local_time: "08:00",
            time_zone:
              Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          },
        },
      };
    if (await savePref("career_interests", payload)) {
      try {
        localStorage.removeItem(
          `goodwork:${profile?.profile_key || "primary"}:preferences-setup`,
        );
      } catch {}
      setWizard(false);
      setTab("home");
    }
  }
  async function fetchDiscoveryPage(query, plan, page) {
    const url = new URL("https://veritahire.com/api/jobs-search.php");
    url.search = new URLSearchParams({
      what: query.title,
      where: query.where || plan.location || "United States",
      radius_miles: String(plan.radiusMiles || 25),
      ...(plan.employmentTypes?.length === 1
        ? { employment_type: plan.employmentTypes[0] }
        : {}),
      ...(plan.minimumPay ? { min_pay: String(plan.minimumPay) } : {}),
      ...(query.remoteOnly ? { remote_only: "1" } : {}),
      ...(page ? { page: String(page) } : {}),
    });
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 429) {
      const error = new Error("Search provider limit reached");
      error.code = "rate_limited";
      error.retryAfterSeconds = Math.max(
        60,
        Number(data.retry_after_seconds) || 300,
      );
      throw error;
    }
    if (!response.ok || data.error)
      throw new Error("This search could not be completed.");
    if (data.place_found === false)
      throw new Error(
        "That location could not be matched. Check the city or ZIP code in Preferences.",
      );
    return data;
  }
  async function enrichDiscoveredJobs(jobs) {
    const candidates = jobs
      .filter((job) => job.apply_url && !job.description)
      .slice(0, 8);
    if (!candidates.length) return jobs;
    try {
      const { data, error } = await supabase.functions.invoke(
        "job-search-ingest-public",
        {
          body: {
            operation: "read_job_postings",
            urls: candidates.map((job) => job.apply_url),
          },
        },
      );
      if (error || !Array.isArray(data?.results)) return jobs;
      const byUrl = new Map(data.results.map((result) => [result.url, result]));
      return jobs.map((job) => {
        const result = byUrl.get(job.apply_url),
          description = result?.posting?.description;
        if (!result) return job;
        return {
          ...job,
          ...(description ? { description } : {}),
          ...(result.posting?.expired ? { posting_status: "closed" } : {}),
        };
      });
    } catch {
      return jobs;
    }
  }
  function cleanDiscoveryListing(job, query, place) {
    const resolved =
      typeof place === "string"
        ? place
        : place && typeof place === "object"
          ? place.label || place.name || place.formatted || ""
          : "";
    return {
      ...normalizeWorkplace({
        ...job,
        workplace_type: job.workplace_type || job.workplaceType,
      }),
      title: cleanJobTitle(job.title),
      employer: cleanJobTitle(job.employer),
      location: cleanJobTitle(job.location),
      pay_as_posted: cleanJobTitle(job.pay_as_posted),
      pay_text: cleanJobTitle(job.pay_text),
      employer_industry: cleanJobTitle(job.employer_industry),
      employer_size: cleanJobTitle(job.employer_size),
      size_range: cleanJobTitle(job.size_range),
      req_edu_level: cleanJobTitle(job.req_edu_level),
      req_fields: cleanJobTitle(job.req_fields),
      req_licenses: cleanJobTitle(job.req_licenses),
      search_query: query.title,
      search_scope: query.remoteOnly
        ? "Remote, nationwide"
        : resolved || query.label,
    };
  }
  async function fetchEmployerSourceJobs(jobs, plan, resolvedLocation = "") {
    const boards = employerBoardSeeds(jobs, 8);
    if (!boards.length) return { jobs: [], errors: 0, boards: 0 };
    const response = await supabase.functions.invoke(
      "job-search-ingest-public",
      {
        body: {
          operation: "employer_boards",
          boards,
          titles: [
            ...new Set((plan.queries || []).map((query) => query.title)),
          ].slice(0, 12),
        },
      },
    );
    if (response.error)
      return { jobs: [], errors: boards.length, boards: boards.length };
    const prefs = profile?.constraints_json?.career_interests || {},
      allowRemote =
        (prefs.location || []).includes("Remote") ||
        (prefs.location || []).includes("Open to any"),
      allowHybrid =
        (prefs.location || []).includes("Hybrid") ||
        (prefs.location || []).includes("Open to any");
    const results = Array.isArray(response.data?.jobs)
      ? response.data.jobs.filter((job) =>
          employerLocationMatches(
            job,
            plan.location,
            resolvedLocation,
            plan.remoteOnly,
            plan.radiusMiles,
            allowRemote,
            allowHybrid,
          ),
        )
      : [];
    return {
      jobs: results,
      errors: Number(response.data?.errors) || 0,
      boards: Number(response.data?.boards_checked) || boards.length,
    };
  }
  function rankDiscovered(jobs, plan) {
    const assessed = [...jobs].map((job) => {
      const assessment = assessDiscoveredJob(job, profile, refinements, plan);
      if (
        job.source_label === "Employer career page" &&
        job.distance_miles == null &&
        !job.remote
      )
        assessment.cautions = [
          ...assessment.cautions,
          "The listed city matches your search area, but the distance is not provided.",
        ];
      return { ...job, assessment, canSave: canSaveEmployerUrl(job.apply_url) };
    });
    return {
      results: assessed
        .filter(
          (job) => job.assessment.recommended && job.posting_status !== "closed",
        )
        .sort(
          (a, b) =>
            b.assessment.score - a.assessment.score ||
            (Date.parse(b.posted_at || b.first_seen_at || 0) || 0) -
              (Date.parse(a.posted_at || a.first_seen_at || 0) || 0) ||
            (a.distance_miles ?? Infinity) - (b.distance_miles ?? Infinity),
        ),
    };
  }
  async function findJobs(offset = 0, append = false) {
    const profileKey = profile?.profile_key;
    if (discovery.retryAfterUntil > Date.now()) return;
    if (!profileKey) {
      setTab("jobs");
      flash("Your job search is still loading. Try again in a moment.");
      return;
    }
    setTab("jobs");
    const request = discoveryGuard.current.next();
    const initialPlan = buildDiscoveryPlan(profile, refinements, offset);
    if (!initialPlan.location && !initialPlan.remoteOnly) {
      setTab("preferences");
      flash("Add a city or ZIP code, or choose remote work, to search.");
      return;
    }
    if (!initialPlan.queries.length) {
      setTab("preferences");
      flash("Choose a work area or add experience to guide your search.");
      return;
    }
    if (!preview)
      void supabase
        .rpc("good_work_record_activity", {
          p_profile_key: profileKey,
          p_kind: "search",
        })
        .then(
          () => {},
          () => {},
        );
    setDiscovery((v) => ({
      ...v,
      busy: true,
      error: "",
      statusMessage: "",
      profileKey,
      place: initialPlan.location || "United States",
      queries: append
        ? [...(v.queries || []), ...initialPlan.queries]
        : initialPlan.queries,
      plan: initialPlan,
      results: append ? v.results : [],
      nextQueryOffset: initialPlan.nextQueryOffset,
      nextPages: append ? v.nextPages || [] : [],
    }));
    try {
      let queryOffset = offset,
        nextQueryOffset = offset,
        failed = 0,
        rateLimitError = null;
      const records = [],
        searchedQueries = [];
      const maxBatches = append ? 1 : 2;
      for (let batchIndex = 0; batchIndex < maxBatches; batchIndex++) {
        const batchPlan = buildDiscoveryPlan(profile, refinements, queryOffset);
        if (!batchPlan.queries.length) {
          nextQueryOffset = null;
          break;
        }
        searchedQueries.push(...batchPlan.queries);
        const settled = await settleLimited(
          batchPlan.queries,
          3,
          (query) => fetchDiscoveryPage(query, batchPlan),
          (error) => error?.code === "rate_limited",
        );
        if (
          !discoveryGuard.current.isCurrent(request) ||
          selectedProfileRef.current !== profileKey
        )
          return;
        settled.forEach((item, index) => {
          if (item.status === "fulfilled")
            records.push({ data: item.value, query: batchPlan.queries[index] });
          else if (item.status === "rejected") {
            if (item.reason?.code === "rate_limited")
              rateLimitError = rateLimitError || item.reason;
            else failed++;
          }
        });
        const rawSoFar = records.flatMap(({ data, query }) =>
          (data.jobs || []).map((job) =>
            cleanDiscoveryListing(job, query, data.place),
          ),
        );
        const preliminary = rankDiscovered(
          mergeEmployerListings(append ? discovery.results : [], rawSoFar),
          { ...initialPlan, queries: searchedQueries },
        );
        nextQueryOffset = batchPlan.nextQueryOffset;
        if (
          rateLimitError ||
          preliminary.results.length >= 6 ||
          nextQueryOffset === null ||
          batchIndex === maxBatches - 1
        )
          break;
        queryOffset = nextQueryOffset;
      }
      if (!records.length) {
        if (rateLimitError) {
          const retryAfterUntil =
              Date.now() + rateLimitError.retryAfterSeconds * 1000,
            minutes = Math.max(
              1,
              Math.ceil(rateLimitError.retryAfterSeconds / 60),
            ),
            message = `Search will be ready to try again in about ${minutes} minutes.`;
          setDiscovery((v) => ({
            ...v,
            busy: false,
            error: message,
            statusMessage: "",
            results: append ? v.results : [],
            retryAfterUntil,
          }));
          window.setTimeout(
            () =>
              setDiscovery((v) =>
                v.retryAfterUntil === retryAfterUntil
                  ? { ...v, retryAfterUntil: 0 }
                  : v,
              ),
            rateLimitError.retryAfterSeconds * 1000,
          );
          return;
        }
        throw new Error("This search could not be completed. Try again.");
      }
      const firstPlace = records.find(({ data }) => data.place)?.data.place;
      const resolvedLocation =
        typeof firstPlace === "string"
          ? firstPlace
          : firstPlace?.label ||
            firstPlace?.name ||
            firstPlace?.formatted ||
            "";
      const raw = records.flatMap(({ data, query }) =>
        (data.jobs || []).map((job) =>
          cleanDiscoveryListing(job, query, data.place),
        ),
      );
      const searchPlan = {
        ...initialPlan,
        queries: searchedQueries,
        nextQueryOffset,
      };
      const source = await fetchEmployerSourceJobs(
        raw,
        searchPlan,
        resolvedLocation,
      );
      if (
        !discoveryGuard.current.isCurrent(request) ||
        selectedProfileRef.current !== profileKey
      )
        return;
      const merged = mergeEmployerListings(
        [...(append ? discovery.results : []), ...raw],
        source.jobs,
      );
      const uniqueJobs = dedupeJobListings(
        merged.filter(
          (j) => j.title && j.apply_url && j.apply_url.startsWith("https://"),
        ),
      );
      const ordered = rankDiscovered(uniqueJobs, {
        ...searchPlan,
        queries: searchedQueries,
      }).results;
      const enriched = await enrichDiscoveredJobs(ordered);
      if (
        !discoveryGuard.current.isCurrent(request) ||
        selectedProfileRef.current !== profileKey
      )
        return;
      const ranked = rankDiscovered(enriched, {
        ...searchPlan,
        queries: searchedQueries,
      });
      const nextPages = records
        .filter(({ data }) => data.next_page)
        .map(({ data, query }) => ({ query, page: data.next_page }));
      const retryAfterUntil = rateLimitError
        ? Date.now() + rateLimitError.retryAfterSeconds * 1000
        : 0;
      const partial = rateLimitError
        ? `Search will be ready to try again in about ${Math.max(1, Math.ceil(rateLimitError.retryAfterSeconds / 60))} minutes. `
        : failed ||
            records.some(({ data }) => data.partial === true) ||
            source.errors
          ? "Some results could not be loaded. "
          : "";
      const count = ranked.results.length;
      const finalState = {
        busy: false,
        profileKey,
        results: ranked.results,
        error: partial,
        statusMessage: count
          ? "Found " +
            count +
            " current " +
            (count === 1 ? "match" : "matches") +
            "."
          : "",
        nextPages: append
          ? [...(discovery.nextPages || []), ...nextPages]
          : nextPages,
        place: initialPlan.location || "United States",
        queries: append
          ? [...(discovery.queries || []), ...searchedQueries]
          : searchedQueries,
        plan: searchPlan,
        nextQueryOffset,
        searchCount: (append ? discovery.searchCount || 0 : 0) + records.length,
        retryAfterUntil,
      };
      setDiscovery((v) => ({ ...v, ...finalState }));
      if (retryAfterUntil)
        window.setTimeout(
          () =>
            setDiscovery((v) =>
              v.retryAfterUntil === retryAfterUntil
                ? { ...v, retryAfterUntil: 0 }
                : v,
            ),
          rateLimitError.retryAfterSeconds * 1000,
        );
    } catch (e) {
      if (
        discoveryGuard.current.isCurrent(request) &&
        selectedProfileRef.current === profileKey
      )
        setDiscovery((v) => ({
          ...v,
          busy: false,
          error: e.message || "Job search could not be completed.",
          statusMessage: "",
          results: append ? v.results : [],
        }));
    }
  }
  async function loadMoreDiscoveredJobs() {
    const profileKey = profile?.profile_key,
      pending = discovery.nextPages || [];
    if (
      !profileKey ||
      !pending.length ||
      discovery.busy ||
      discovery.retryAfterUntil > Date.now()
    )
      return;
    const request = discoveryGuard.current.next();
    setDiscovery((v) => ({ ...v, busy: true, error: "" }));
    const settled = await settleLimited(
      pending,
      3,
      (item) => fetchDiscoveryPage(item.query, discovery.plan, item.page),
      (error) => error?.code === "rate_limited",
    );
    if (
      !discoveryGuard.current.isCurrent(request) ||
      selectedProfileRef.current !== profileKey
    )
      return;
    const fulfilled = settled
        .filter((x) => x.status === "fulfilled")
        .map((x) => x.value),
      rateLimit = settled.find(
        (x) => x.status === "rejected" && x.reason?.code === "rate_limited",
      )?.reason;
    if (!fulfilled.length) {
      const seconds = rateLimit?.retryAfterSeconds || 0,
        retryAfterUntil = seconds ? Date.now() + seconds * 1000 : 0,
        error = rateLimit
          ? `Search will be ready to try again in about ${Math.max(1, Math.ceil(seconds / 60))} minutes.`
          : "More results could not be loaded. Try again.";
      setDiscovery((v) => ({ ...v, busy: false, error, retryAfterUntil }));
      if (seconds)
        window.setTimeout(
          () =>
            setDiscovery((v) =>
              v.retryAfterUntil === retryAfterUntil
                ? { ...v, retryAfterUntil: 0 }
                : v,
            ),
          seconds * 1000,
        );
      return;
    }
    const raw = fulfilled.flatMap((data) =>
      (data.jobs || []).map((job) =>
        cleanDiscoveryListing(
          job,
          pending[
            settled.findIndex(
              (x) => x.status === "fulfilled" && x.value === data,
            )
          ]?.query,
          data.place,
        ),
      ),
    );
    const more = mergeEmployerListings(discovery.results, raw);
    const ranked = rankDiscovered(more, discovery.plan),
      seconds = rateLimit?.retryAfterSeconds || 0,
      retryAfterUntil = seconds ? Date.now() + seconds * 1000 : 0,
      error = rateLimit
        ? `Search will be ready to try again in about ${Math.max(1, Math.ceil(seconds / 60))} minutes.`
        : fulfilled.length < pending.length
          ? "Some results could not be loaded."
          : "";
    setDiscovery((v) => ({
      ...v,
      busy: false,
      results: ranked.results,
      nextPages: fulfilled.flatMap((data) =>
        data.next_page
          ? [
              {
                query:
                  pending[
                    settled.findIndex(
                      (x) => x.status === "fulfilled" && x.value === data,
                    )
                  ]?.query,
                page: data.next_page,
              },
            ]
          : [],
      ),
      error,
      retryAfterUntil,
    }));
    if (seconds)
      window.setTimeout(
        () =>
          setDiscovery((v) =>
            v.retryAfterUntil === retryAfterUntil
              ? { ...v, retryAfterUntil: 0 }
              : v,
          ),
        seconds * 1000,
      );
  }
  async function saveDiscoveredJob(j) {
    if (savingJobUrl) return;
    const profileKey = profile?.profile_key;
    if (
      !profileKey ||
      (discovery.profileKey && discovery.profileKey !== profileKey)
    )
      return;
    setSavingJobUrl(j.apply_url);
    try {
      const assessment = assessDiscoveredJob(
        j,
        profile,
        refinements,
        discovery.plan || {},
      );
      const evidence = [
        ...assessment.matches.map((x) => `Profile match: ${x}.`),
        `Search matched the role keywords “${j.search_query}”.`,
        ...(j.last_confirmed_on_employer_site
          ? [
              `The employer’s site last confirmed this posting on ${String(j.last_confirmed_on_employer_site).slice(0, 10)}.`,
            ]
          : []),
        ...(j.pay_as_posted || j.pay_text
          ? [`Pay shown by the source: ${j.pay_as_posted || j.pay_text}.`]
          : []),
      ];
      const listing = {
        p_profile_key: profileKey,
        p_external_id: String(j.job_id || ""),
        p_title: String(j.title || ""),
        p_employer: j.employer || "Employer not listed",
        p_location_text: [
          j.location,
          j.distance_miles != null ? `${j.distance_miles} miles away` : null,
          j.remote ? "Remote" : j.hybrid ? "Hybrid" : null,
          j.employment_type?.replaceAll("_", " "),
        ]
          .filter(Boolean)
          .join(" · "),
        p_compensation_text: j.pay_as_posted || j.pay_text || "Not listed",
        p_source_url: j.apply_url,
        p_query: j.search_query,
        p_distance: j.distance_miles ?? null,
        p_remote: !!j.remote,
        p_employment_type: j.employment_type || null,
        p_evidence: evidence,
        p_total_score: assessment.score,
      };
      const { data, error } = await supabase.functions.invoke(
        "job-search-ingest-public",
        { body: { operation: "save_verified_discovered_job", listing } },
      );
      if (error || !data?.ok) {
        flash(data?.error || "This listing could not be added. Try again.");
        return;
      }
      if (selectedProfileRef.current !== profileKey) return;
      setDiscovery((v) => ({
        ...v,
        results: v.results.map((x) =>
          x.apply_url === j.apply_url ? { ...x, saved: true } : x,
        ),
      }));
      const fresh =
        profileKey === "primary" && isOwner
          ? await supabase.rpc("good_work_primary_owner_feed")
          : isOwner
            ? await supabase.rpc("good_work_owner_feed_for_profile", {
                p_profile_key: profileKey,
              })
            : await supabase.rpc("good_work_feed_for_profile", {
                p_profile_key: profileKey,
              });
      if (selectedProfileRef.current !== profileKey) return;
      let saved = null;
      if (!fresh.error) {
        const rows = (fresh.data || []).map((row) => ({
          ...row,
          title: cleanJobTitle(row.title),
          profile_key: profileKey,
        }));
        setFeed(rows);
        saved = rows.find((row) => row.source_url === j.apply_url) || null;
      }
      if (!saved)
        saved = {
          ...j,
          job_id: data.job_id || j.job_id,
          source_url: j.apply_url,
          profile_key: profileKey,
        };
      else
        saved = {
          ...saved,
          description: j.description || saved.description || "",
        };
      flash("Your application workspace is ready.");
      return saved;
    } finally {
      setSavingJobUrl("");
    }
  }
  async function prepareJobFromUrl(url) {
    if (preparingJob)
      return { ok: false, error: "A job is already being prepared." };
    const profileKey = profile?.profile_key;
    if (!profileKey)
      return { ok: false, error: "Your profile could not load. Try again." };
    setPreparingJob(true);
    try {
      const { data, error } = await supabase.functions.invoke(
        "job-search-ingest-public",
        {
          body: { operation: "prepare_user_job", url, profile_key: profileKey },
        },
      );
      if (error || !data?.ok || !data?.posting) {
        let serverError = data?.error || "";
        try {
          if (!serverError && error?.context?.json)
            serverError = (await error.context.json())?.error || "";
        } catch {}
        return {
          ok: false,
          error:
            serverError ||
            "This job could not be prepared. Check the link and try again.",
        };
      }
      if (selectedProfileRef.current !== profileKey)
        return {
          ok: false,
          error:
            "Your profile changed. Open the link again for the selected profile.",
        };
      const posting = data.posting;
      const job = {
        job_id: data.job_id,
        title: posting.title,
        employer: posting.employer,
        location_text:
          [
            posting.location,
            posting.remote ? "Remote" : "",
            posting.employment_type?.replaceAll("_", " "),
          ]
            .filter(Boolean)
            .join(" · ") || "Location not listed",
        compensation_text: posting.compensation || "Pay not listed",
        source_type: "user_shared_link",
        source_url: posting.source_url,
        source_snapshot: JSON.stringify({
          provider: "User shared posting link",
          posting,
        }),
        checked_at: new Date().toISOString(),
        total_score: 0,
        score_evidence: [],
        score_risks: [],
        posting_status: "open",
        user_added_link: true,
        description: posting.description,
        manual_job: posting,
      };
      const fresh =
        profileKey === "primary" && isOwner
          ? await supabase.rpc("good_work_primary_owner_feed")
          : isOwner
            ? await supabase.rpc("good_work_owner_feed_for_profile", {
                p_profile_key: profileKey,
              })
            : await supabase.rpc("good_work_feed_for_profile", {
                p_profile_key: profileKey,
              });
      if (selectedProfileRef.current !== profileKey)
        return { ok: false, error: "Your profile changed. Try again." };
      if (!fresh.error)
        setFeed(
          (fresh.data || []).map((row) => ({
            ...row,
            title: cleanJobTitle(row.title),
            profile_key: profileKey,
            ...(row.job_id === job.job_id ? job : {}),
          })),
        );
      else
        setFeed((current) => [
          job,
          ...current.filter((row) => row.job_id !== job.job_id),
        ]);
      flash("Your documents are ready.");
      return { ok: true, job };
    } catch {
      return {
        ok: false,
        error: "This job could not be prepared. Check the link and try again.",
      };
    } finally {
      setPreparingJob(false);
    }
  }
  function openWizard() {
    let recovery = {};
    try {
      recovery = JSON.parse(
        localStorage.getItem(
          `goodwork:${profile?.profile_key || "primary"}:preferences-setup`,
        ) || "{}",
      );
    } catch {}
    setAnswers({ ...wizardInitialAnswers(profile), ...recovery });
    setWizard(true);
  }
  function changeWizardAnswers(update) {
    setAnswers((current) => {
      const next = typeof update === "function" ? update(current) : update;
      if (!preview) {
        try {
          localStorage.setItem(
            `goodwork:${profile?.profile_key || "primary"}:preferences-setup`,
            JSON.stringify(next),
          );
        } catch {}
      }
      return next;
    });
  }
  async function mark(job, value) {
    const next = value === job.feedback ? null : value;
    setFeed((a) =>
      a.map((j) => (j.job_id === job.job_id ? { ...j, feedback: next } : j)),
    );
    if (preview) {
      flash("Sample preview only.");
      return;
    }
    const feedbackArgs = {
      p_profile_key: profile.profile_key,
      p_job_id: job.job_id,
      p_feedback: next || "",
      p_reason: null,
    };
    const result =
      isOwner && profile.profile_key === "primary"
        ? await supabase.rpc("good_work_primary_owner_save_feedback", {
            p_job_id: job.job_id,
            p_feedback: next || "",
            p_reason: null,
          })
        : isOwner
          ? await supabase.rpc(
              "good_work_owner_set_feedback_for_profile",
              feedbackArgs,
            )
          : await supabase.rpc(
              "good_work_set_feedback_for_profile",
              feedbackArgs,
            );
    if (result.error) {
      setFeed((a) =>
        a.map((j) =>
          j.job_id === job.job_id ? { ...j, feedback: job.feedback } : j,
        ),
      );
      flash("Could not update this job. Try again.");
    }
  }
  async function savePacket(job, resumeDraft, letter, gaps, answers = {}) {
    if (preview) {
      return true;
    }
    const packetArgs = {
      p_profile_key: profile.profile_key,
      p_job_id: job.job_id,
      p_resume_guidance: resumeDraft,
      p_cover_letter_draft: letter,
      p_answers: answers,
      p_gaps_risks: gaps,
    };
    const result =
      isOwner && profile.profile_key === "primary"
        ? await supabase.rpc("good_work_primary_owner_save_packet", {
            p_job_id: job.job_id,
            p_resume: resumeDraft,
            p_letter: letter,
            p_answers: answers,
            p_gaps: gaps,
          })
        : isOwner
          ? await supabase.rpc(
              "good_work_owner_save_application_packet_for_profile",
              packetArgs,
            )
          : await supabase.rpc(
              "good_work_save_application_packet_for_profile",
              packetArgs,
            );
    if (result.error) {
      flash(
        "Your changes are still here. Check your connection and try again.",
      );
      return false;
    } else {
      setHomeWork((rows) => [
        {
          job_id: job.job_id,
          application_status: answers?.application_status || "Not started",
          packet_updated_at: new Date().toISOString(),
        },
        ...rows.filter((row) => row.job_id !== job.job_id),
      ]);
      return true;
    }
  }
  if (busy)
    return (
      <div className="loading">
        <div className="spinner" />
        Loading…
      </div>
    );
  if (loadError && !profile)
    return (
      <div className="login-screen">
        <div className="login-card">
          <Brand />
          <h1>Let’s finish setting up</h1>
          <p role="alert">{loadError}</p>
          <button className="btn primary" onClick={() => initialize()}>
            Try again
          </button>
          <button className="text-btn" onClick={() => supabase.auth.signOut()}>
            Sign out
          </button>
        </div>
      </div>
    );
  if (authBootstrapView(authReady, session) === "restoring" && !preview)
    return (
      <div className="login-screen">
        <div className="login-card">
          <Brand />
          <p role="status" aria-live="polite">
            Loading...
          </p>
        </div>
      </div>
    );
  if (!session && !preview)
    return (
      <div className="login-screen">
        <form className="login-card" onSubmit={login}>
          <Brand />
          <h1>Good Work</h1>
          <p>Sign in to open your private workspace.</p>
          <label>
            Email address
            <input
              name="email"
              type="email"
              autoComplete="email"
              required
              value={authEmail}
              onChange={(e) => {
                setAuthEmail(e.target.value);
                setAuthMessage("");
              }}
              disabled={authSubmitting}
            />
          </label>
          <button
            className="btn primary"
            disabled={authSubmitting || authWait > 0}
          >
            {authSubmitting
              ? "Sending link..."
              : authWait
                ? `Try again in ${authWait}s`
                : "Email a sign-in link"}
          </button>
          {authMessage && (
            <p className="auth-status" role="status" aria-live="polite">
              {authMessage}
            </p>
          )}
        </form>
      </div>
    );
  return (
    <div className="shell">
      {preview && (
        <div className="preview-bar">SAMPLE PREVIEW · Example profile</div>
      )}
      <header className="top">
        <Brand />
      </header>
      <div className="frame">
        <aside className="side">
          <div className="profile-chip">
            <div className="round">
              {(profile?.display_name || "G").slice(0, 1)}
            </div>
            <div>
              <b>{profile?.display_name || "Good Work"}</b>
            </div>
          </div>
          {isOwner && (
            <label className="owner-profile-select">
              Profile
              <select
                value={profile?.profile_key || "primary"}
                onChange={(e) => initialize(e.target.value)}
              >
                {profiles.map((p) => (
                  <option key={p.profile_key} value={p.profile_key}>
                    {p.display_name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <nav>
            <button
              className={tab === "home" ? "current" : ""}
              onClick={() => {
                setTab("home");
                setActive(null);
              }}
            >
              {" "}
              <span>Home</span>
            </button>
            <button
              className={tab === "jobs" ? "current" : ""}
              onClick={() => {
                setTab("jobs");
                setActive(null);
              }}
            >
              {" "}
              <span>Jobs</span>
            </button>
            <button
              className={tab === "preferences" ? "current" : ""}
              onClick={() => setTab("preferences")}
            >
              {" "}
              <span>Preferences</span>
            </button>
            {isOwner && (
              <>
                <button
                  className={tab === "admin" ? "current" : ""}
                  onClick={() => setTab("admin")}
                >
                  {" "}
                  <span>Owner Console</span>
                </button>
                <button
                  className={tab === "people" ? "current" : ""}
                  onClick={() => setTab("people")}
                >
                  {" "}
                  <span>Profiles</span>
                </button>
              </>
            )}
          </nav>
          <button
            className="signout"
            onClick={() => {
              if (preview) {
                location.href = location.pathname;
              } else supabase.auth.signOut();
            }}
          >
            {preview ? "Exit preview" : "Sign out"}
          </button>
        </aside>
        <main className="main">
          {loadError && (
            <div role="alert" className="load-banner">
              {loadError} <button onClick={initialize}>Retry</button>
            </div>
          )}
          {tab === "people" && isOwner ? (
            <ProfileSetup
              onOpen={(key) => {
                setTab("home");
                initialize(key);
              }}
              flash={flash}
            />
          ) : tab === "admin" && isOwner ? (
            <Review
              data={siteData}
              refresh={initialize}
              profile={profile}
              flash={flash}
            />
          ) : tab === "home" ? (
            <Home
              feed={rankFeed(feed, profile)}
              homeWork={homeWork}
              profile={profile}
              refinements={refinements}
              resume={resume}
              upload={
                preview
                  ? (f) => flash("File upload is off in preview.")
                  : upload
              }
              saveSetupStep={(key, status) => {
                const root = profile?.constraints_json || {},
                  ci = root.career_interests || {},
                  settings = root.product_settings || ci.product_settings || {};
                return savePref("career_interests", {
                  ...ci,
                  product_settings: {
                    ...settings,
                    setup_steps: {
                      ...(settings.setup_steps || {}),
                      [key]: status,
                    },
                  },
                });
              }}
              openJob={openJob}
              goJobs={() => setTab("jobs")}
              findJobs={() => {
                setTab("jobs");
                void findJobs();
              }}
              openSetup={openWizard}
              openJobLink={requestJobLink}
              advanced={
                (profile?.constraints_json?.product_settings?.experience_mode ||
                  profile?.constraints_json?.career_interests?.product_settings
                    ?.experience_mode) == "advanced"
              }
            />
          ) : tab === "jobs" ? (
            <Jobs
              feed={rankFeed(feed, profile)}
              profile={profile}
              refinements={refinements}
              resume={resume}
              open={openJob}
              mark={mark}
              wizard={openWizard}
              findJobs={findJobs}
              loadMoreJobs={loadMoreDiscoveredJobs}
              discovery={discovery}
              saveDiscoveredJob={saveDiscoveredJob}
              savingJobUrl={savingJobUrl}
              prepareJobFromUrl={prepareJobFromUrl}
              preparingJob={preparingJob}
              openLinkRequest={openJobLinkRequest}
              clearOpenLinkRequest={() => setOpenJobLinkRequest(false)}
              advanced={
                (profile?.constraints_json?.product_settings?.experience_mode ||
                  profile?.constraints_json?.career_interests?.product_settings
                    ?.experience_mode) == "advanced"
              }
            />
          ) : (
            <Preferences
              profile={profile}
              refinements={refinements}
              save={savePref}
              upload={
                preview
                  ? (f) => flash("File upload is off in preview.")
                  : upload
              }
              resume={resume}
              preview={preview}
              resumeOpen={resumeOpen}
              setResumeOpen={setResumeOpen}
              wizard={openWizard}
            />
          )}
        </main>
      </div>
      {active && (
        <JobPanel
          key={`${profile?.profile_key || ""}:${active.job_id}`}
          checkPosting={checkPosting}
          job={{
            ...active,
            feedback: feed.find((x) => x.job_id === active.job_id)?.feedback,
          }}
          close={() => setActive(null)}
          mark={mark}
          savePacket={savePacket}
          profile={profile}
          isOwner={isOwner}
          refinements={refinements}
          preview={preview}
          retryDetail={() => openJob(active)}
          changeAppTab={setTab}
          setResumeOpen={setResumeOpen}
        />
      )}
      {wizard && (
        <Wizard
          answers={answers}
          setAnswers={changeWizardAnswers}
          close={() => setWizard(false)}
          finish={finishWizard}
          firstUse={
            !profile?.evidence?.some((x) => x.source === "user_selected")
          }
        />
      )}
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}

function rankFeed(feed, profile) {
  const profilePrefs = profile?.constraints_json || {};
  const prefs = profilePrefs.career_interests || {};
  const prefText = (v) =>
    Array.isArray(v)
      ? v.join(" ")
      : v && typeof v === "object"
        ? Object.values(v).flat().join(" ")
        : String(v || "");
  const taxonomy = {
    "Customer service & hospitality": [
      "customer service",
      "customer support",
      "guest services",
      "front desk",
      "host",
      "server",
      "barista",
      "cashier",
      "retail associate",
      "sales associate",
      "restaurant",
      "food service",
      "hospitality",
      "store associate",
      "concierge",
      "receptionist",
    ],
    "Office & coordination": [
      "administrative assistant",
      "office assistant",
      "data entry",
      "coordinator",
      "operations coordinator",
      "scheduler",
      "records clerk",
      "operations assistant",
      "intake specialist",
    ],
    "Technology & digital work": [
      "it support",
      "technical support",
      "help desk",
      "web content",
      "digital operations",
      "quality assurance",
      "computer support",
    ],
    "Creative & communications": [
      "content assistant",
      "social media",
      "communications assistant",
      "marketing assistant",
      "design assistant",
    ],
    "Hands-on & field work": [
      "warehouse associate",
      "production assistant",
      "lab assistant",
      "animal care",
      "delivery",
      "field technician",
      "inventory associate",
    ],
    "Community & care": [
      "program assistant",
      "classroom aide",
      "youth program",
      "community outreach",
      "patient access",
      "care assistant",
    ],
    "Sales & business": [
      "sales representative",
      "account assistant",
      "customer success",
      "business development",
    ],
  };
  const rolePrefs = prefs.interests || profilePrefs.career_interests;
  const selectedRoles = (
    Array.isArray(rolePrefs)
      ? rolePrefs
      : prefText(rolePrefs)
          .split(/[,;\n]+/)
          .filter(Boolean)
  ).flatMap((x) => taxonomy[x] || (!Object.hasOwn(taxonomy, x) ? [x] : []));
  const doneMap = {
    "Helping customers": [
      "customer service",
      "customer support",
      "guest services",
      "retail",
      "hospitality",
    ],
    "Taking payments": ["cashier", "point of sale", "register", "retail"],
    "Preparing products or orders": [
      "food service",
      "production",
      "order preparation",
      "kitchen",
    ],
    "Restocking supplies": ["stocking", "inventory", "warehouse"],
    "Keeping a work area organized": [
      "organization",
      "operations",
      "cleaning",
      "stocking",
    ],
    "Working during busy periods": [
      "fast paced",
      "high volume",
      "customer service",
      "restaurant",
    ],
    "Helping teammates": ["teamwork", "collaboration", "support"],
    "Using a register or software": [
      "point of sale",
      "pos",
      "computer",
      "software",
      "data entry",
    ],
    "Solving customer problems": [
      "customer support",
      "customer service",
      "problem solving",
    ],
  };
  const doneTerms = (prefs.tasks_done || []).flatMap((x) => doneMap[x] || [x]);
  const tryMap = {
    "Customer support": ["customer support", "customer service", "help desk"],
    "Office organization": ["office assistant", "administrative", "records"],
    Scheduling: ["scheduler", "coordinator", "dispatch"],
    "Scheduling or coordination": ["scheduler", "coordinator", "dispatch"],
    "Computer or tech support": [
      "it support",
      "technical support",
      "help desk",
    ],
    "Writing or creating content": [
      "content",
      "communications",
      "social media",
    ],
    "Creating content or design": [
      "content",
      "communications",
      "social media",
      "design",
    ],
    "Design or visual work": ["design", "creative"],
    "Hands-on tasks": ["production", "warehouse", "field technician"],
    "Helping people": ["community", "care assistant", "program assistant"],
    "Retail or sales": ["retail", "sales associate", "store associate"],
  };
  const tryTerms = (prefs.tasks_try || []).flatMap((x) => tryMap[x] || [x]);
  const strengths = Array.isArray(prefs.strengths) ? prefs.strengths : [];
  const freeText = [
    prefs.location_notes,
    prefs.interests_notes,
    prefs.strengths_notes,
    prefs.experience_notes,
    profilePrefs.work_preferences,
    profilePrefs.skills_strengths,
    profilePrefs.employer_preferences,
    profilePrefs.education_training,
  ]
    .map(prefText)
    .filter((x) => typeof x === "string" && x.trim().length > 2);
  const terms = [
    ...selectedRoles,
    ...doneTerms.map((x) => `done:${x}`),
    ...tryTerms.map((x) => `try:${x}`),
    ...strengths,
    ...freeText.flatMap((x) =>
      x
        .split(/[,;\n]+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 2),
    ),
  ];
  const workModeText =
    prefText(prefs.location) + " " + prefText(profilePrefs.work_preferences);
  const modeText = workModeText.toLowerCase();
  const anyMode = /open to any|open to options/.test(modeText);
  const hasRemote =
    /\bremote\b/.test(modeText) && !anyMode && !/\bin person\b/.test(modeText);
  const hasHybrid = /\bhybrid\b/.test(modeText) && !anyMode;
  const placeText = (
    String(prefs.location_notes || "") +
    " " +
    prefText(profilePrefs.work_preferences)
  ).toLowerCase();
  const scheduleText = (
    prefText(prefs.schedule) +
    " " +
    prefText(profilePrefs.schedule_pattern)
  ).toLowerCase();
  const words = (j) =>
    [
      j.title,
      j.employer,
      j.location_text,
      j.description,
      j.source_snapshot,
      ...(Array.isArray(j.score_evidence)
        ? j.score_evidence.map((x) =>
            typeof x === "string" ? x : x.fact || x.reason || "",
          )
        : []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
  const rank = (j) => {
    const t = words(j);
    let score = Number(j.total_score) || 0;
    if (
      /food service|restaurant|hospitality|cafe|bakery|grocery|retail|cashier|frozen yogurt/.test(
        t,
      )
    )
      score += 2;
    for (const term of terms) {
      const [kind, phrase] = term.includes(":")
        ? term.split(":", 2)
        : ["role", term];
      if (t.includes(phrase.toLowerCase()))
        score += kind === "done" ? 3 : kind === "try" ? 2 : 1;
    }
    if (hasRemote)
      score += /remote|work from home/.test(t)
        ? 5
        : /on[- ]?site|in person/.test(t)
          ? -5
          : 0;
    if (hasHybrid) score += /hybrid/.test(t) ? 3 : 0;
    const hasInPerson = /\bin person\b|on[- ]?site/.test(modeText);
    if (hasInPerson)
      score += /\bin person\b|on[- ]?site/.test(t)
        ? 3
        : /remote|work from home/.test(t)
          ? -3
          : 0;
    if (
      placeText &&
      placeText
        .split(/[,;\n]+/)
        .map((x) => x.trim())
        .filter((x) => x.length > 2)
        .some((x) => t.includes(x))
    )
      score += 4;
    if (scheduleText.includes("part time"))
      score += /part[- ]time|part time/.test(t) ? 2 : 0;
    if (scheduleText.includes("full time"))
      score += /full[- ]time|full time/.test(t) ? 2 : 0;
    const payText = prefText(
      prefs.pay || profilePrefs.pay_preferences,
    ).toLowerCase();
    const payPosting = String(j.compensation_text || "").toLowerCase();
    const payMatch = payPosting.match(/\$\s?(\d+(?:\.\d+)?)/);
    const min = Number(payText.match(/\d+(?:\.\d+)?/)?.[0]);
    const hourly =
      /per hour|hourly|\bhour\b|\bhr\b/.test(payText) &&
      /per hour|hourly|\bhour\b|\bhr\b/.test(payPosting);
    const annual =
      /per year|annual|salary|salaried/.test(payText) &&
      /per year|annual|salary|salaried/.test(payPosting);
    if (min && payMatch && (hourly || annual) && Number(payMatch[1]) >= min)
      score += 2;
    const avoidText = prefText(profilePrefs.avoid_preferences).toLowerCase();
    if (
      avoidText
        .split(/[,;\n]+/)
        .map((x) => x.trim())
        .filter((x) => x.length > 2)
        .some((x) => t.includes(x))
    )
      score -= 4;
    const requirements = [
      j.description,
      j.source_snapshot,
      j.requirements,
      ...(Array.isArray(j.score_risks)
        ? j.score_risks.map((x) =>
            typeof x === "string" ? x : x.fact || x.reason || "",
          )
        : []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (
      /bachelor.{0,20}(required|must have)|required.{0,20}bachelor|must have.{0,20}degree/.test(
        requirements,
      ) &&
      !/or equivalent|equivalent experience|degree preferred/.test(requirements)
    )
      score -= 20;
    return score;
  };
  return [...feed].sort(
    (a, b) =>
      Number(b.source_type === "user_shared_link") -
        Number(a.source_type === "user_shared_link") || rank(b) - rank(a),
  );
}
function Brand() {
  return (
    <div className="brand">
      <div className="brand-icon">✓</div>
      <div>
        <strong>Good Work</strong>
      </div>
    </div>
  );
}
function PageTitle({ title, right }) {
  return (
    <div className="page-title">
      <h1>{title}</h1>
      {right && <div className="page-title-actions">{right}</div>}
    </div>
  );
}
function SetupProgressCard({ progress, openSetup, openResume }) {
  const next = progress.remaining[0];
  const actionLabel =
    next?.key === "resume"
      ? "Add your experience"
      : next?.key === "location"
        ? "Set your location"
        : next?.key === "work_style"
          ? "Choose a work style"
          : "Choose job interests";
  return (
    <section
      className="setup-progress-card"
      aria-labelledby="setup-progress-title"
    >
      <div className="setup-progress-heading">
        <div>
          <h2 id="setup-progress-title">Your setup</h2>
          <p>
            {progress.completed} of {progress.total} steps complete
            {progress.skipped ? ` · ${progress.skipped} skipped` : ""}
          </p>
        </div>
        <b>{progress.percent}%</b>
      </div>
      <div
        className="setup-progress-track"
        role="progressbar"
        aria-label="Setup completed"
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={progress.percent}
      >
        <span style={{ width: `${progress.percent}%` }} />
      </div>
      {next ? (
        <div className="setup-next-step">
          <p>
            <b>Next:</b> {next.label}. This makes the job list more useful and
            keeps application materials grounded in your actual experience.
          </p>
          <button
            type="button"
            className="btn primary small"
            onClick={next.key === "resume" ? openResume : openSetup}
          >
            {actionLabel}
          </button>
        </div>
      ) : (
        <p className="setup-complete-note">Your search details are in place.</p>
      )}
    </section>
  );
}

function Home({
  feed,
  homeWork = [],
  profile,
  refinements,
  resume,
  upload,
  saveSetupStep,
  goJobs,
  findJobs,
  openJob,
  openSetup,
}) {
  const resumeInput = useRef(null);
  const currentFeed = feed.filter(isCurrentMatch);
  const counts = {
    review: currentFeed.filter((j) => !j.feedback).length,
    interested: currentFeed.filter((j) => j.feedback === "interested").length,
    maybe: currentFeed.filter((j) => j.feedback === "maybe").length,
    passed: currentFeed.filter((j) => j.feedback === "pass").length,
  };
  const byDate = (a, b) =>
    Date.parse(b.checked_at || b.published_at || 0) -
    Date.parse(a.checked_at || a.published_at || 0);
  const firstReview = [...currentFeed]
    .filter((j) => !j.feedback)
    .sort(
      (a, b) => (Number(b.total_score) || 0) - (Number(a.total_score) || 0),
    )[0];
  const prefs = profile?.constraints_json || {},
    career = prefs.career_interests || {},
    progress = setupProgress(profile, resume, refinements);
  const hasSearchArea = Boolean(
    String(career.location_notes || prefs.work_preferences || "").trim() ||
    (career.location || []).some((x) => ["Remote", "Open to any"].includes(x)),
  );
  const needsSetup = !progress.resolved;
  const nextJob =
    firstReview ||
    currentFeed.find((j) => j.feedback === "interested") ||
    currentFeed.find((j) => j.feedback === "maybe") ||
    null;
  const nextKind = needsSetup
    ? "setup"
    : nextJob
    ? firstReview
      ? "review"
      : nextJob.feedback === "interested"
        ? "prepare"
        : "revisit"
    : null;
  const recent = [...currentFeed]
    .filter((j) => !nextJob || j.job_id !== nextJob.job_id)
    .sort(byDate)
    .slice(0, 5);
  const pendingApplications = homeWork
    .filter((row) =>
      ["Preparing", "Interview scheduled"].includes(row.application_status),
    )
    .map((row) => ({
      work: row,
      job: currentFeed.find((job) => job.job_id === row.job_id),
    }))
    .filter((item) => item.job)
    .slice(0, 3);
  const readyDocuments = homeWork
    .map((row) => ({
      work: row,
      job: currentFeed.find((job) => job.job_id === row.job_id),
    }))
    .filter((item) => item.job)
    .sort(
      (a, b) =>
        Date.parse(b.work.packet_updated_at || 0) -
        Date.parse(a.work.packet_updated_at || 0),
    )
    .slice(0, 2);
  const statusLabel = (j) =>
    j.feedback === "interested"
      ? "Interested"
      : j.feedback === "maybe"
        ? "Maybe"
        : j.feedback === "pass"
          ? "Passed"
          : "To review";
  const place = (j) => {
    const raw = (j.location_text || "Location not listed").split("·")[0].trim(),
      parts = raw
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
    return parts.length > 1 ? parts.slice(-2).join(", ") : raw;
  };
  return (
    <>
      <div className="home-intro">
        <h1>Your job search</h1>
      </div>
      {needsSetup && (
        <SetupProgressCard
          progress={progress}
          openSetup={openSetup}
          openResume={() => resumeInput.current?.click()}
        />
      )}
      <input
        ref={resumeInput}
        className="sr-only"
        type="file"
        accept=".pdf,.doc,.docx"
        aria-label="Upload résumé"
        onChange={(e) => {
          void upload(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {(pendingApplications.length > 0 || readyDocuments.length > 0) && (
        <div className="home-work-grid">
          {pendingApplications.length > 0 && (
            <section className="home-work-card">
              <h2>Applications needing action</h2>
              {pendingApplications.map(({ job, work }) => (
                <button
                  type="button"
                  key={job.job_id}
                  onClick={() =>
                    openJob(
                      job,
                      work.application_status === "Interview scheduled"
                        ? "Application kit"
                        : "Apply & track",
                      work.application_status === "Interview scheduled"
                        ? "guide"
                        : "resume",
                    )
                  }
                >
                  <b>{cleanJobTitle(job.title)}</b>
                  <span>{work.application_status}</span>
                </button>
              ))}
            </section>
          )}
          {readyDocuments.length > 0 && (
            <section className="home-work-card">
              <h2>Documents ready to review</h2>
              {readyDocuments.map(({ job }) => (
                <button
                  type="button"
                  key={job.job_id}
                  onClick={() => openJob(job, "Application kit", "resume")}
                >
                  <b>{cleanJobTitle(job.title)}</b>
                  <span>Open documents</span>
                </button>
              ))}
            </section>
          )}
        </div>
      )}

      <section
        className="home-dashboard-panel home-jobs-panel"
        aria-labelledby="recent-matches-title"
      >
        <header>
          <div>
            <h2 id="recent-matches-title">Current jobs</h2>
            <p className="home-counts">
              {counts.review} to review · {counts.interested} interested ·{" "}
              {counts.maybe} maybe · {counts.passed} passed
            </p>
          </div>
        </header>
        {nextKind && (
          <section className="home-next" aria-label="Next step">
            <div className="home-next-copy">
              <div className="kicker">NEXT STEP</div>
              <h2>
                {nextKind === "setup"
                  ? "Finish your search setup"
                  : nextKind === "review"
                  ? `Review ${cleanJobTitle(nextJob.title)}`
                  : nextKind === "prepare"
                    ? `Prepare ${cleanJobTitle(nextJob.title)}`
                    : nextKind === "revisit"
                      ? `Revisit ${cleanJobTitle(nextJob.title)}`
                      : "Find more matches"}
              </h2>
              {nextKind === "setup" ? (
                <p>
                  Add the few details that let Good Work screen jobs against
                  your preferences and experience.
                </p>
              ) : nextJob && (
                <p className="home-job-employer">
                  {nextJob.employer} · {place(nextJob)}
                </p>
              )}
            </div>
            <button
              className="btn primary small"
              onClick={() =>
                nextKind === "setup"
                  ? openSetup()
                  : nextKind === "search"
                    ? findJobs()
                  : openJob(
                      nextJob,
                      nextKind === "prepare" ? "Application kit" : "Overview",
                      "resume",
                    )
              }
            >
              {nextKind === "setup"
                ? "Continue setup"
                : nextKind === "review"
                ? "Review match"
                : nextKind === "prepare"
                  ? "Prepare for this job"
                  : nextKind === "revisit"
                    ? "Review this job"
                    : "Find jobs"}
            </button>
          </section>
        )}
        {recent.length ? (
          <div className="home-recent-list">
            {recent.map((j) => (
              <button
                className="home-recent-item"
                key={j.job_id}
                onClick={() => openJob(j)}
              >
                <span className="home-recent-main">
                  <b>{cleanJobTitle(j.title)}</b>
                  <small>
                    {j.employer} · {place(j)}
                  </small>
                </span>
                <span className="home-recent-meta">
                  <span
                    className={"home-status status-" + (j.feedback || "review")}
                  >
                    {statusLabel(j)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        ) : currentFeed.length === 0 ? (
          <div className="home-dashboard-empty">
            <p>No jobs on your list yet.</p>
            <div className="home-empty-actions">
              <button
                className="btn primary small"
                onClick={hasSearchArea ? findJobs : openSetup}
              >
                {hasSearchArea ? "Find jobs" : "Set preferences"}
              </button>
            </div>
          </div>
        ) : null}
      </section>
    </>
  );
}

function PostingDescription({ text }) {
  return (
    <div className="posting-description">
      {postingDescriptionBlocks(text).map((block, index) =>
        block.type === "heading" ? (
          <h4 key={index}>{block.text}</h4>
        ) : block.type === "paragraph" ? (
          <p key={index}>{block.text}</p>
        ) : block.type === "ordered" ? (
          <ol key={index}>
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex}>{item}</li>
            ))}
          </ol>
        ) : (
          <ul key={index}>
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex}>{item}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
function postingDecisionDetails(description = "") {
  const blocks = postingDescriptionBlocks(description);
  const text = (block) =>
    block.type === "paragraph"
      ? block.text
      : Array.isArray(block.items)
        ? block.items.join(" ")
        : "";
  const afterHeading = (pattern, limit) => {
    const heading = blocks.findIndex(
      (block) => block.type === "heading" && pattern.test(block.text),
    );
    if (heading < 0) return [];
    return blocks
      .slice(heading + 1)
      .filter((block) => block.type !== "heading")
      .flatMap((block) => (Array.isArray(block.items) ? block.items : [text(block)]))
      .map((item) => safeDisplayText(item).trim())
      .filter(Boolean)
      .slice(0, limit);
  };
  const all = blocks
    .flatMap((block) => (Array.isArray(block.items) ? block.items : [text(block)]))
    .map((item) => safeDisplayText(item).trim())
    .filter(Boolean);
  const duties = afterHeading(
    /responsibilit|what you.ll do|the role|position overview|duties/i,
    3,
  );
  const requirements = afterHeading(
    /qualifications?|requirements?|what you.ll need|what we.re looking for|skills/i,
    3,
  );
  return {
    summary: all.find((item) => item.length > 55) || "",
    duties: duties.length ? duties : all.slice(1, 4),
    requirements: requirements.length
      ? requirements
      : all
          .filter((item) => /required|must|degree|license|years? of experience/i.test(item))
          .slice(0, 3),
  };
}
function JobDecisionBrief({ job, description = "", matches = [], cautions = [] }) {
  const details = postingDecisionDetails(description);
  const evidence = jobFitEvidence(matches)
    .filter((item) => !/last confirmed|^about the employer/i.test(item))
    .slice(0, 3);
  const checks = [...new Set(cautions)].slice(0, 3);
  return (
    <section className="job-decision-brief" aria-label="Job decision brief">
      {details.summary && <p className="job-decision-summary">{details.summary}</p>}
      <div className="job-decision-grid">
        {details.duties.length > 0 && (
          <section>
            <h4>What you would do</h4>
            <ul>{details.duties.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>
        )}
        {details.requirements.length > 0 && (
          <section>
            <h4>Requirements stated</h4>
            <ul>{details.requirements.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>
        )}
        {evidence.length > 0 && (
          <section className="job-decision-fit">
            <h4>Your evidence</h4>
            <ul>{evidence.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>
        )}
        {checks.length > 0 && (
          <section className="job-decision-checks">
            <h4>Decide before applying</h4>
            <ul>{checks.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>
        )}
      </div>
      {!description && (
        <p className="job-decision-unavailable">
          The official posting text is not available yet, so this role is not
          presented as a recommendation.
        </p>
      )}
    </section>
  );
}
function EmployerPostingReader({ url, title, fallbackDescription = "" }) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [posting, setPosting] = useState(null),
    [error, setError] = useState("");
  async function toggle() {
    const next = !open;
    setOpen(next);
    if (!next || posting || busy) return;
    if (previewMode) {
      setPosting({ title, description: fallbackDescription, source_url: url });
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { data, error: invokeError } = await supabase.functions.invoke(
        "job-search-ingest-public",
        { body: { operation: "read_job_posting", url } },
      );
      if (invokeError || !data?.ok || !data?.posting)
        throw new Error(
          await postingReadError(
            invokeError,
            data,
            "The employer posting could not be opened.",
          ),
        );
      setPosting(data.posting);
    } catch (err) {
      setError(err.message || "The employer posting could not be opened.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="employer-posting-reader">
      <button
        type="button"
        className="link-button"
        aria-expanded={open}
        onClick={toggle}
      >
        {open ? "Hide job description" : "See full job description"}
      </button>
      {open && (
        <div className="posting-readout">
          {busy ? (
            <p role="status">Opening the employer posting…</p>
          ) : (
            <>
              <h3>{posting?.title || title}</h3>
              {posting?.description ? (
                <PostingDescription text={posting.description} />
              ) : fallbackDescription ? (
                <>
                  <p className="posting-source">Available job description</p>
                  <PostingDescription text={fallbackDescription} />
                </>
              ) : (
                <p role={error ? "alert" : "status"}>
                  {error ||
                    "The employer page does not provide a readable job description."}
                </p>
              )}
              {error && posting?.description && (
                <p className="posting-read-error" role="status">
                  The employer page could not be refreshed. Showing the
                  available description.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
function LinkJobInsights({ job, profile, refinements }) {
  const assessment = assessDiscoveredJob(job, profile, refinements, {}),
    matches = jobFitEvidence(
      assessment.matches.filter(
        (item) => !item.startsWith("Employer site last confirmed"),
      ),
    ),
    cautions = [...new Set(assessment.cautions)];
  return <JobDecisionBrief job={job} description={job.description || ""} matches={matches} cautions={cautions} />;
}
function DiscoveryResultCard({ job, feed, saving, onSave, onOpen, onMark }) {
  const [expanded, setExpanded] = useState(false),
    [reading, setReading] = useState(false),
    [readError, setReadError] = useState(""),
    [posting, setPosting] = useState(null),
    [working, setWorking] = useState(false);
  const savedJob = feed.find((item) => item.source_url === job.apply_url);
  const evidence = jobFitEvidence(job.assessment?.matches || [])
    .filter((item) => !/last confirmed|^About the employer:/i.test(item))
    .slice(0, 2);
  const cautions = (job.assessment?.cautions || [])
    .filter(
      (item) =>
        !/^schedule is not specified in the search result/i.test(item) ||
        !job.employment_type,
    )
    .slice(0, 2);
  const facts = [
    jobLocationLabel(
      [job.location, job.remote ? "Remote" : job.hybrid ? "Hybrid" : ""]
        .filter(Boolean)
        .join(" · "),
    ) || "Location not listed",
    job.employment_type?.replaceAll("_", " "),
    job.pay_as_posted || job.pay_text || "Pay not listed",
  ].filter(Boolean);
  async function openListing() {
    const next = !expanded;
    setExpanded(next);
    if (!next || posting || reading) return;
    if (job.description) {
      setPosting({
        title: job.title,
        employer: job.employer,
        location: job.location,
        compensation: job.pay_as_posted || job.pay_text,
        description: job.description,
      });
      return;
    }
    setReading(true);
    setReadError("");
    try {
      const { data, error } = await supabase.functions.invoke(
        "job-search-ingest-public",
        {
          body: {
            operation: "read_job_posting",
            url: job.apply_url,
            employer: job.employer,
          },
        },
      );
      if (error || !data?.ok || !data?.posting)
        throw new Error(
          await postingReadError(
            error,
            data,
            "The job description could not be loaded.",
          ),
        );
      setPosting(data.posting);
    } catch (error) {
      setReadError(error.message || "The job description could not be loaded.");
    } finally {
      setReading(false);
    }
  }
  async function act(tab, doc, feedback) {
    if (working || saving) return;
    setWorking(true);
    try {
      const target = savedJob || (await onSave(job));
      if (!target) return;
      if (feedback) {
        await onMark(target, feedback);
        return;
      }
      onOpen(target, tab, doc);
    } finally {
      setWorking(false);
    }
  }
  return (
    <article className="discovery-card">
      <div className="discovery-main">
        <h3>{cleanJobTitle(job.title)}</h3>
        <p className="discovery-employer">{job.employer}</p>
        <ul className="discovery-facts">
          {facts.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
        <JobDecisionBrief
          job={job}
          description={posting?.description || job.description || ""}
          matches={evidence}
          cautions={cautions}
        />
        <button
          type="button"
          className="btn outline small listing-read-button"
          aria-expanded={expanded}
          onClick={openListing}
        >
          {expanded ? "Hide full posting" : "Read full posting"}
        </button>
        {expanded && (
          <section
            className="posting-readout"
            aria-label={"Job description for " + cleanJobTitle(job.title)}
          >
            {reading ? (
              <p role="status">Loading job description…</p>
            ) : readError && !job.description ? (
              <p role="alert">{readError}</p>
            ) : (
              <>
                <h4>{posting?.title || cleanJobTitle(job.title)}</h4>
                <p className="posting-source">
                  {posting?.employer || job.employer}
                  {posting?.location ? " · " + posting.location : ""}
                  {posting?.compensation ? " · " + posting.compensation : ""}
                </p>
                {(posting?.expired || job.posting_status === "closed") && (
                  <p className="posting-availability closed">
                    This posting is closed.
                  </p>
                )}
                {posting?.description ? (
                  <PostingDescription text={posting.description} />
                ) : job.description ? (
                  <PostingDescription text={job.description} />
                ) : (
                  <p role="status">
                    Good Work could not verify enough posting detail to assess
                    this role. It is not being presented as a recommendation.
                  </p>
                )}
              </>
            )}
          </section>
        )}
      </div>
      <div
        className="discovery-action discovery-quick-actions"
        aria-label="Job actions"
      >
        <button
          type="button"
          className="btn primary small"
          disabled={!job.canSave || working || saving}
          onClick={() => act("Overview")}
        >
          Review job
        </button>
        <div className="card-actions" aria-label="Mark this job">
          {["interested", "maybe", "pass"].map((value) => (
            <button
              key={value}
              type="button"
              disabled={!job.canSave || working || saving}
              aria-pressed={savedJob?.feedback === value}
              className={savedJob?.feedback === value ? "chosen" : ""}
              onClick={() => act(null, null, value)}
            >
              {value === "pass"
                ? "Pass"
                : value[0].toUpperCase() + value.slice(1)}
            </button>
          ))}
        </div>
      </div>
    </article>
  );
}

function Jobs({
  feed,
  profile,
  refinements,
  resume,
  open,
  mark,
  wizard,
  findJobs,
  loadMoreJobs,
  discovery,
  saveDiscoveredJob,
  savingJobUrl,
  prepareJobFromUrl,
  preparingJob,
  openLinkRequest,
  clearOpenLinkRequest,
  advanced = false,
}) {
  const [filter, setFilter] = useState("all"),
    [postings, setPostings] = useState({}),
    [linkOpen, setLinkOpen] = useState(false),
    [linkValue, setLinkValue] = useState(""),
    [linkError, setLinkError] = useState("");
  const linkDialog = useRef(null),
    linkReturnFocus = useRef(null);
  useEffect(() => {
    if (!linkOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
      if (linkReturnFocus.current?.isConnected) {
        linkReturnFocus.current.focus();
        linkReturnFocus.current = null;
      }
    };
  }, [linkOpen]);
  useDialogKeys(linkDialog, () => setLinkOpen(false), linkOpen);
  useEffect(() => {
    if (linkOpen) linkDialog.current?.querySelector("input")?.focus();
  }, [linkOpen]);
  useEffect(() => {
    if (openLinkRequest) {
      setLinkError("");
      setLinkOpen(true);
      clearOpenLinkRequest();
    }
  }, [openLinkRequest, clearOpenLinkRequest]);
  const nudge = profileSearchNudge(profile, refinements, resume);
  const fallbackActions = emptySearchActions(discovery),
    feedSourceKey = feed.map((j) => j.source_url || "").join("|");
  useEffect(() => {
    if (previewMode || !feed.length) return;
    const wanted = feed
      .filter((j) => j.source_url && canSaveEmployerUrl(j.source_url))
      .slice(0, 8);
    if (!wanted.length) return;
    let cancelled = false;
    void supabase.functions
      .invoke("job-search-ingest-public", {
        body: {
          operation: "read_job_postings",
          urls: wanted.map((j) => j.source_url),
          employers: wanted.map((j) => j.employer),
        },
      })
      .then(({ data, error }) => {
        if (cancelled || error || !Array.isArray(data?.results)) return;
        setPostings(
          Object.fromEntries(
            data.results
              .filter((item) => item.posting?.description)
              .map((item) => [item.url, item.posting]),
          ),
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [profile?.profile_key, feedSourceKey]);
  const filters = [
    ["all", "All jobs"],
    ["review", "To review"],
    ["interested", "Interested"],
    ["maybe", "Maybe"],
    ["pass", "Passed"],
  ];
  const availableFeed = feed
    .filter(isCurrentMatch)
    .filter(
      (j) =>
        !discovery.results?.some((result) => result.apply_url === j.source_url),
    );
  // Older saved rows are re-screened against the current profile and the
  // employer text available in the browser. A previously saved search hit is
  // not allowed to keep presenting itself as a fresh recommendation.
  const recommendedFeed = availableFeed.filter((job) => {
    if (job.feedback) return true;
    const description = postings[job.source_url]?.description || job.description || "";
    return assessDiscoveredJob(
      { ...job, description, location: job.location_text, pay_as_posted: job.compensation_text },
      profile,
      refinements || {},
      {},
    ).recommended;
  });
  const visible =
    filter === "all"
      ? recommendedFeed
      : filter === "review"
        ? recommendedFeed.filter((j) => !j.feedback)
        : recommendedFeed.filter((j) => j.feedback === filter);
  return (
    <>
      <PageTitle
        title="Jobs"
        right={
          <div className="job-header-actions">
            <button
              className="link-button"
              type="button"
              onClick={(e) => {
                linkReturnFocus.current = e.currentTarget;
                setLinkError("");
                setLinkOpen(true);
              }}
            >
              Paste a job link
            </button>
            <button
              className="btn primary small"
              onClick={() => findJobs()}
              disabled={
                discovery.busy || discovery.retryAfterUntil > Date.now()
              }
            >
              {discovery.retryAfterUntil > Date.now()
                ? "Try again soon"
                : discovery.busy
                  ? "Searching…"
                  : "Find jobs"}
            </button>
          </div>
        }
      />
      {nudge && (
        <div className="profile-nudge">
          <p>{nudge}</p>
          <button className="btn outline small" onClick={wizard}>
            Update preferences
          </button>
        </div>
      )}
      {discovery.error && (
        <p className="discovery-error" role="status">
          {discovery.error}
        </p>
      )}
      {discovery.plan && (
        <section className="discovery-results">
          <header className="discovery-heading">
            <div>
              <h2>New job matches</h2>
            </div>
          </header>
          {discovery.results.length > 0 ? (
            <>
              <div className="discovery-list">
                {discovery.results.map((j) => (
                  <DiscoveryResultCard
                    key={j.job_id || j.apply_url}
                    job={j}
                    feed={feed}
                    saving={savingJobUrl === j.apply_url}
                    onSave={saveDiscoveredJob}
                    onOpen={open}
                    onMark={mark}
                  />
                ))}
              </div>
              {(fallbackActions.includes("load_more") ||
                fallbackActions.includes("search_more")) && (
                <div className="discovery-more">
                  {fallbackActions.includes("load_more") && (
                    <button
                      className="btn outline"
                      onClick={loadMoreJobs}
                      disabled={
                        discovery.busy || discovery.retryAfterUntil > Date.now()
                      }
                    >
                      {discovery.retryAfterUntil > Date.now()
                        ? "Try again soon"
                        : discovery.busy
                          ? "Loading…"
                          : "Load more results"}
                    </button>
                  )}
                  {fallbackActions.includes("search_more") && (
                    <button
                      className="btn outline"
                      onClick={() => findJobs(discovery.nextQueryOffset, true)}
                      disabled={
                        discovery.busy || discovery.retryAfterUntil > Date.now()
                      }
                    >
                      {discovery.retryAfterUntil > Date.now()
                        ? "Try again soon"
                        : discovery.busy
                          ? "Searching…"
                          : "Search more job titles"}
                    </button>
                  )}
                </div>
              )}
            </>
          ) : discovery.busy ? (
            <p className="discovery-loading" role="status">
              Looking for current openings…
            </p>
          ) : (
            <div className="empty centered">
              <h3>No current matches yet</h3>
              <p>Try another search area or update your preferences.</p>
              <div className="discovery-empty-actions">
                <button className="btn outline" onClick={wizard}>
                  Edit preferences
                </button>
                <div className="discovery-more">
                  {fallbackActions.includes("load_more") && (
                    <button
                      className="btn outline"
                      onClick={loadMoreJobs}
                      disabled={
                        discovery.busy || discovery.retryAfterUntil > Date.now()
                      }
                    >
                      {discovery.retryAfterUntil > Date.now()
                        ? "Try again soon"
                        : discovery.busy
                          ? "Loading…"
                          : "Load more results"}
                    </button>
                  )}
                  {fallbackActions.includes("search_more") && (
                    <button
                      className="btn outline"
                      onClick={() => findJobs(discovery.nextQueryOffset, true)}
                      disabled={
                        discovery.busy || discovery.retryAfterUntil > Date.now()
                      }
                    >
                      {discovery.retryAfterUntil > Date.now()
                        ? "Try again soon"
                        : discovery.busy
                          ? "Searching…"
                          : "Search more job titles"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      )}
      {visible.length ? (
        <>
          <div
            className="status-tabs job-filters"
            role="tablist"
            aria-label="Filter jobs"
          >
            {filters.map(([value, label]) => (
              <button
                type="button"
                role="tab"
                aria-selected={filter === value}
                className={filter === value ? "selected" : ""}
                onClick={() => setFilter(value)}
              >
                {label}
                <span>
                  {value === "all"
                    ? recommendedFeed.length
                    : value === "review"
                      ? recommendedFeed.filter((j) => !j.feedback).length
                      : recommendedFeed.filter((j) => j.feedback === value)
                          .length}
                </span>
              </button>
            ))}
          </div>
          <div className="list">
            {visible.map((j) => (
              <JobCard
                key={j.job_id}
                job={j}
                posting={postings[j.source_url]}
                profile={profile}
                refinements={refinements}
                open={(target, doc) => open(j, target || "Overview", doc)}
                mark={mark}
                wide
                advanced={advanced}
              />
            ))}
          </div>
        </>
      ) : !discovery.results.length && !discovery.plan ? (
        <div className="empty centered">
          <h3>No jobs on your list yet</h3>
          <p>Search current openings, or update your preferences first.</p>
          <div className="discovery-empty-actions">
            <button className="btn outline" onClick={wizard}>
              Edit preferences
            </button>
            <button
              className="btn primary"
              onClick={() => findJobs()}
              disabled={
                discovery.busy || discovery.retryAfterUntil > Date.now()
              }
            >
              {discovery.retryAfterUntil > Date.now()
                ? "Try again soon"
                : discovery.busy
                  ? "Searching…"
                  : "Find jobs"}
            </button>
          </div>
        </div>
      ) : null}
      {linkOpen && (
        <div
          className="job-link-overlay"
          onMouseDown={(e) =>
            e.target === e.currentTarget && setLinkOpen(false)
          }
        >
          <section
            className="job-link-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="job-link-title"
            tabIndex="-1"
            ref={linkDialog}
          >
            <button
              className="x"
              type="button"
              onClick={() => setLinkOpen(false)}
              aria-label="Close"
            >
              ×
            </button>
            <h2 id="job-link-title">Review a job posting</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setLinkError("");
                const result = await prepareJobFromUrl(linkValue);
                if (!result?.ok) {
                  setLinkError(
                    result?.error ||
                      "This job could not be prepared. Check the link and try again.",
                  );
                  return;
                }
                setLinkOpen(false);
                setLinkValue("");
                open(result.job);
              }}
            >
              <label>
                Job posting link
                <input
                  type="url"
                  inputMode="url"
                  autoComplete="url"
                  required
                  maxLength={2048}
                  value={linkValue}
                  onChange={(e) => setLinkValue(e.target.value)}
                  placeholder="https://…"
                />
              </label>
              <p>
                Good Work reads the posting and prepares your documents here.
                Your résumé, profile, and drafts are never sent to the employer.
              </p>
              {linkError && (
                <p className="job-link-error" role="alert">
                  {linkError}
                </p>
              )}
              <div className="job-link-actions">
                <button
                  type="button"
                  className="btn outline"
                  onClick={() => setLinkOpen(false)}
                  disabled={preparingJob}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn primary"
                  disabled={preparingJob}
                >
                  {preparingJob ? "Checking posting…" : "Review this job"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  );
}
function Saved({ feed, open, mark, advanced = false }) {
  const [filter, setFilter] = useState(() =>
    feed.some((j) => j.feedback === "interested")
      ? "interested"
      : feed.some((j) => j.feedback === "maybe")
        ? "maybe"
        : feed.some((j) => j.feedback === "pass")
          ? "pass"
          : "interested",
  );
  const groups = [
    ["interested", "Interested"],
    ["maybe", "Maybe"],
    ["pass", "Passed"],
  ];
  const visible = feed.filter((j) => j.feedback === filter);
  return (
    <>
      <PageTitle title="Reviewed jobs" />
      <div className="status-tabs" role="tablist" aria-label="Job decisions">
        {groups.map(([value, label]) => (
          <button
            type="button"
            role="tab"
            aria-selected={filter === value}
            className={filter === value ? "selected" : ""}
            onClick={() => setFilter(value)}
          >
            {label}
            <span>{feed.filter((j) => j.feedback === value).length}</span>
          </button>
        ))}
      </div>
      {visible.length ? (
        <div className="list">
          {visible.map((j) => (
            <JobCard
              key={j.job_id}
              job={j}
              open={(target, doc) => open(j, target || "Overview", doc)}
              mark={mark}
              wide
              advanced={advanced}
            />
          ))}
        </div>
      ) : (
        <div className="empty centered">
          <h3>
            No jobs marked{" "}
            {filter === "pass"
              ? "Passed"
              : filter[0].toUpperCase() + filter.slice(1)}
          </h3>
          <p>Choose Interested, Maybe or Pass on a job to keep it here.</p>
        </div>
      )}
    </>
  );
}
function PreferenceChoices({ label, options, value, onSave, multiple = true }) {
  const choices = Array.isArray(value)
    ? value.filter(Boolean)
    : value
      ? [String(value)]
      : [];
  const [custom, setCustom] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function commit(next) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!(await onSave(multiple ? next : next[0] || "")))
        setError("Could not save. Try again.");
    } catch {
      setError("Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }
  const toggle = (item) =>
    commit(
      multiple
        ? choices.includes(item)
          ? choices.filter((x) => x !== item)
          : [...choices, item]
        : choices.includes(item)
          ? []
          : [item],
    );
  return (
    <section className="preference-choice" aria-label={label}>
      <h3>{label}</h3>
      <div className="preference-options">
        {options.map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={choices.includes(item)}
            disabled={busy}
            className={choices.includes(item) ? "chosen" : ""}
            onClick={() => toggle(item)}
          >
            {item}
          </button>
        ))}
      </div>
      {choices.length > 0 && (
        <div
          className="preference-chips"
          aria-label={"Selected " + label.toLowerCase()}
        >
          {choices.map((item) => (
            <button
              key={item}
              type="button"
              disabled={busy}
              aria-label={"Remove " + item}
              onClick={() => commit(choices.filter((x) => x !== item))}
            >
              {item} <span aria-hidden="true">×</span>
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="link-button add-own"
        aria-expanded={adding}
        onClick={() => setAdding((v) => !v)}
      >
        {adding ? "Close" : "Add your own"}
      </button>
      {adding && (
        <form
          className="preference-add"
          onSubmit={(e) => {
            e.preventDefault();
            const item = custom.trim();
            if (item && !choices.includes(item)) {
              void commit(multiple ? [...choices, item] : [item]);
              setCustom("");
              setAdding(false);
            }
          }}
        >
          <label
            className="sr-only"
            htmlFor={"add-" + label.replace(/\W/g, "")}
          >
            Add {label}
          </label>
          <input
            id={"add-" + label.replace(/\W/g, "")}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            maxLength={120}
          />
          <button
            className="btn outline small"
            type="submit"
            disabled={busy || !custom.trim()}
          >
            Add
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
function Preferences({
  profile,
  refinements,
  save,
  upload,
  resume,
  wizard,
  preview,
  resumeOpen,
  setResumeOpen,
}) {
  const vals = profile?.constraints_json || {},
    ci = vals.career_interests || {},
    resumeProfile =
      refinements.resume_profile?.value_json || vals.resume_profile || {};
  const workStyles = Array.isArray(ci.location) ? ci.location : [];
  const saveCareer = (patch) => save("career_interests", { ...ci, ...patch });
  const toggleWorkStyle = (value) => {
    let next;
    if (value === "Open to any")
      next = workStyles.includes(value) ? [] : [value];
    else {
      next = workStyles.filter((item) => item !== "Open to any");
      next = next.includes(value)
        ? next.filter((item) => item !== value)
        : [...next, value];
    }
    void saveCareer({ location: next });
  };
  const locationValue = ci.location_notes || vals.work_preferences || "";
  const roleValues = [
    ...(ci.interests || []),
    ...(ci.interests_notes ? [ci.interests_notes] : []),
  ];
  const skillValues =
    Array.isArray(ci.strengths) && ci.strengths.length
      ? ci.strengths
      : Array.isArray(vals.skills_strengths)
        ? vals.skills_strengths
        : vals.skills_strengths
          ? [String(vals.skills_strengths)]
          : [];
  const emailSettings = vals.product_settings || ci.product_settings || {};
  return (
    <>
      <PageTitle
        title="Search profile"
        right={
          <button className="btn outline small" onClick={wizard}>
            Guided setup
          </button>
        }
      />
      <section className="preferences-intro">
        <h2>Shape the jobs you see</h2>
        <p>
          These choices guide the search. Your experience record is separate,
          so a role you want is never treated as experience you already have.
        </p>
      </section>
      <section className="settings-section">
        <header>
          <h2>Search boundaries</h2>
          <p>Where, when, and under what conditions a job needs to work for you.</p>
        </header>
        <div className="search-boundaries">
          <LocationPreference
            value={locationValue}
            save={(v) => save("work_preferences", v)}
            storageKey={
              "goodwork:" +
              (profile?.profile_key || "primary") +
              ":pref:work_preferences"
            }
            preview={preview}
          />
          <div className="work-style-preference">
            <b>Work style</b>
            <WorkStyleChoices value={workStyles} onChange={toggleWorkStyle} />
          </div>
          {!workStyles.includes("Remote") && (
            <label className="radius-pref">
              Travel range{" "}
              <select
                value={ci.radius_miles || 25}
                onChange={(e) =>
                  void saveCareer({ radius_miles: Number(e.target.value) })
                }
              >
                <option value={10}>10 miles</option>
                <option value={25}>25 miles</option>
                <option value={50}>50 miles</option>
                <option value={100}>100 miles</option>
              </select>
            </label>
          )}
          <div className="preference-grid search-boundary-choices">
            <PreferenceChoices
              label="Schedule"
              options={[
                "Full time",
                "Part time",
                "Flexible hours",
                "Temporary or seasonal",
                "Open to options",
              ]}
              value={ci.schedule || vals.schedule_pattern || []}
              onSave={(next) => saveCareer({ schedule: next })}
            />
            <PreferenceChoices
              label="Pay"
              options={[
                "At least $20 per hour",
                "At least $25 per hour",
                "At least $30 per hour",
                "At least $60,000 per year",
                "At least $80,000 per year",
                "Open to offers",
              ]}
              value={ci.pay || vals.pay_preferences || ""}
              onSave={(next) => saveCareer({ pay: next })}
              multiple={false}
            />
          </div>
        </div>
      </section>
      <section className="settings-section">
        <header>
          <h2>Roles and strengths</h2>
          <p>Choose work you would consider, then add only strengths you can explain with a real example.</p>
        </header>
        <div className="preference-grid">
          <PreferenceChoices
            label="Role interests"
            options={[
              "Customer service & hospitality",
              "Office & coordination",
              "Technology & digital work",
              "Creative & communications",
              "Hands-on & field work",
              "Community & care",
              "Sales & business",
              "Still exploring",
            ]}
            value={roleValues}
            onSave={(next) =>
              saveCareer({ interests: next, interests_notes: "" })
            }
          />
          <PreferenceChoices
            label="Strengths you can support"
            options={[
              "Helping customers",
              "Organizing work",
              "Scheduling",
              "Using software",
              "Writing",
              "Teaching or training",
              "Leading a team",
              "Solving problems",
            ]}
            value={skillValues}
            onSave={(next) =>
              saveCareer({ strengths: next, strengths_notes: "" })
            }
          />
        </div>
      </section>
      <details className="advanced settings-section">
        <summary>
          <b>More search filters</b>
          <small>Optional details to narrow results, not application claims.</small>
        </summary>
        <div className="preference-grid adv-grid">
          <PreferenceChoices
            label="Workplace preferences"
            options={[
              "Supportive team",
              "Independent work",
              "Small team",
              "Public-facing work",
              "Predictable routine",
              "Flexible setting",
            ]}
            value={vals.employer_preferences}
            onSave={(next) => save("employer_preferences", next)}
          />
          <PreferenceChoices
            label="Avoid"
            options={[
              "Sales quotas",
              "Temporary work",
              "Overnight shifts",
              "Frequent travel",
              "Heavy lifting",
            ]}
            value={vals.avoid_preferences}
            onSave={(next) => save("avoid_preferences", next)}
          />
          <PreferenceChoices
            label="Training interests"
            options={[
              "Office software",
              "Customer support",
              "Project coordination",
              "Technology",
              "Healthcare",
              "Trades",
            ]}
            value={vals.education_training}
            onSave={(next) => save("education_training", next)}
          />
        </div>
      </details>
      <section className="settings-section resume-section">
        <header>
          <h2>Experience record</h2>
          <p>
            {resume?.file_name ||
              "Add real roles, training, projects, and credentials. Good Work will not turn a preference into an application claim."}
          </p>
        </header>
        <div className="resume-actions">
          <label className="btn outline upload">
            {resume ? "Replace source file" : "Upload a résumé"}
            <input
              type="file"
              accept=".pdf,.doc,.docx"
              onChange={(e) => {
                void upload(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          <button
            className="btn outline"
            onClick={() => setResumeOpen(!resumeOpen)}
          >
            {resumeOpen ? "Hide experience record" : "Edit experience record"}
          </button>
        </div>
        {resumeOpen && (
          <ResumeBuilder
            value={resumeProfile}
            save={(v) => save("resume_profile", v)}
            uploaded={resume}
            preview={preview}
            profileKey={profile?.profile_key}
            name={profile?.display_name}
          />
        )}
      </section>
      <details className="advanced settings-section">
        <summary>
          <b>Daily email</b>
          <small>Optional delivery preference.</small>
        </summary>
        <div className="advanced-content">
        <label className="daily-email-toggle">
          <input
            type="checkbox"
            checked={Boolean(emailSettings.daily_email?.enabled)}
            onChange={(e) => {
              const old = emailSettings.daily_email || {};
              void saveCareer({
                product_settings: {
                  ...emailSettings,
                  daily_email: {
                    ...old,
                    enabled: e.target.checked,
                    local_time: old.local_time || "08:00",
                    time_zone:
                      old.time_zone ||
                      Intl.DateTimeFormat().resolvedOptions().timeZone ||
                      "UTC",
                  },
                },
              });
            }}
          />{" "}
          Email me a daily job update
        </label>
        {emailSettings.daily_email?.enabled && (
          <label className="daily-email-time">
            Preferred time{" "}
            <input
              type="time"
              value={emailSettings.daily_email?.local_time || "08:00"}
              onChange={(e) => {
                const old = emailSettings.daily_email || {};
                void saveCareer({
                  product_settings: {
                    ...emailSettings,
                    daily_email: {
                      ...old,
                      local_time: e.target.value,
                      time_zone:
                        Intl.DateTimeFormat().resolvedOptions().timeZone ||
                        old.time_zone ||
                        "UTC",
                    },
                  },
                });
              }}
            />
          </label>
        )}
        </div>
      </details>
    </>
  );
}
function formatPreference(value) {
  if (value == null || value === "") return "";
  if (Array.isArray(value))
    return value.map(formatPreference).filter(Boolean).join(", ");
  if (typeof value === "object") {
    const human = displayEvidenceText(value);
    if (human) return human;
    return Object.entries(value)
      .filter(
        ([key]) =>
          ![
            "type",
            "id",
            "key",
            "status",
            "created_at",
            "updated_at",
            "source",
            "confidence",
          ].includes(key),
      )
      .map(([, item]) => formatPreference(item))
      .filter(Boolean)
      .join(" · ");
  }
  return displayEvidenceText(String(value));
}
function LocationPicker({ value, onChange }) {
  const [message, setMessage] = useState("");
  const useLocation = () => {
    setMessage("");
    if (!navigator.geolocation) {
      setMessage("Location is unavailable here. Enter a city or ZIP code.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = Math.round(pos.coords.latitude * 10000) / 10000,
            lon = Math.round(pos.coords.longitude * 10000) / 10000;
          const response = await fetch(
              `https://geocoding.geo.census.gov/geocoder/locations/coordinates?x=${lon}&y=${lat}&benchmark=Public_AR_Current&format=json`,
            ),
            data = await response.json(),
            match = data?.result?.addressMatches?.[0];
          if (match) {
            const address = match.addressComponents;
            onChange(
              [address.city, address.state, address.zip]
                .filter(Boolean)
                .join(", "),
            );
            setMessage("Location added.");
          } else setMessage("Enter a city or ZIP code instead.");
        } catch {
          setMessage("Enter a city or ZIP code instead.");
        }
      },
      () => setMessage("Enter a city or ZIP code instead."),
      { maximumAge: 60000, timeout: 10000 },
    );
  };
  return (
    <div className="location-picker">
      <button type="button" className="btn outline small" onClick={useLocation}>
        Use my location
      </button>
      <label>
        Or enter a city, state, or ZIP
        <input
          value={value || ""}
          onChange={(e) => {
            setMessage("");
            onChange(e.target.value);
          }}
          placeholder="City or ZIP code"
        />
      </label>
      {message && <small role="status">{message}</small>}
    </div>
  );
}
function LocationPreference({ value, save, storageKey, preview }) {
  const readDraft = () => {
      try {
        return storageKey && !preview ? localStorage.getItem(storageKey) : null;
      } catch {
        return null;
      }
    },
    [draft, setDraft] = useState(readDraft),
    [text, setText] = useState(() => readDraft() ?? String(value || "")),
    [error, setError] = useState(""),
    timer = useRef(null);
  useEffect(() => {
    if (draft === null) setText(String(value || ""));
  }, [value, draft]);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function persist(next) {
    if (preview) return;
    const result = await save(next.trim());
    if (result) {
      setError("");
      try {
        if (localStorage.getItem(storageKey) === next)
          localStorage.removeItem(storageKey);
      } catch {}
      setDraft(null);
    } else setError("Your location is still here. Try again.");
  }
  function change(next) {
    setText(next);
    setDraft(next);
    if (!preview) {
      try {
        localStorage.setItem(storageKey, next);
      } catch {}
      clearTimeout(timer.current);
      timer.current = setTimeout(() => persist(next), 850);
    }
  }
  return (
    <div className="location-preference">
      <LocationPicker value={text} onChange={change} />
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
function WorkStyleChoices({ value = [], onChange }) {
  const choices = ["In person", "Hybrid", "Remote", "Open to any"];
  return (
    <div className="setup-mode-grid">
      {choices.map((choice) => (
        <button
          key={choice}
          type="button"
          aria-pressed={value.includes(choice)}
          className={value.includes(choice) ? "chosen" : ""}
          onClick={() => onChange(choice)}
        >
          {choice}
        </button>
      ))}
    </div>
  );
}
function PrefEditor({ label, hint, value, save, storageKey, preview }) {
  const displayValue = () => formatPreference(value).replace(/[\r\n]+/g, " · "),
    readDraft = () => {
      try {
        return storageKey && !preview
          ? (localStorage.getItem(storageKey)?.replace(/[\r\n]+/g, " · ") ??
              null)
          : null;
      } catch {
        return null;
      }
    },
    [editing, setEditing] = useState(false),
    [error, setError] = useState(""),
    [localDraft, setLocalDraft] = useState(readDraft),
    [v, setV] = useState(() => readDraft() ?? displayValue()),
    timer = useRef(null);
  useEffect(() => {
    if (!editing && localDraft === null) setV(displayValue());
  }, [JSON.stringify(value), editing, localDraft]);
  async function persist(next) {
    if (preview) return;
    const ok = await save(next.trim());
    if (ok) {
      setError("");
      try {
        if (localStorage.getItem(storageKey) === next)
          localStorage.removeItem(storageKey);
      } catch {}
      setLocalDraft(null);
      setV(next.trim());
    } else
      setError("Your text is still here. Check your connection and try again.");
  }
  function change(next) {
    setV(next);
    setLocalDraft(next);
    if (!preview) {
      try {
        localStorage.setItem(storageKey, next);
      } catch {}
      clearTimeout(timer.current);
      timer.current = setTimeout(() => persist(next), 850);
    }
  }
  function toggleEditing() {
    if (editing) {
      setEditing(false);
      return;
    }
    const draft = readDraft();
    setV(draft ?? displayValue());
    setLocalDraft(draft);
    setEditing(true);
  }
  return (
    <div className="pref-item">
      <div className="pref-copy">
        <b>{label}</b>
        <small>{hint}</small>
        <span>{formatPreference(value) || "Not set"}</span>
      </div>
      <button className="edit" onClick={toggleEditing}>
        {editing ? "Close" : "Edit"}
      </button>
      {editing && (
        <div className="inline-edit">
          <label htmlFor={"pref-" + label.replace(/\W/g, "")}>
            {label}
            <small>{hint}</small>
          </label>
          <input
            id={"pref-" + label.replace(/\W/g, "")}
            value={v}
            onChange={(e) => change(e.target.value)}
            placeholder="Your answer"
          />
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
function StructuredBlocksEditor({
  blocks = [],
  onChange,
  label,
  allowSubheading = true,
}) {
  const safeBlocks = Array.isArray(blocks) ? blocks : [];
  function change(index, key, value) {
    onChange(
      safeBlocks.map((block, i) =>
        i === index ? { ...block, [key]: value } : block,
      ),
    );
  }
  function move(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= safeBlocks.length) return;
    const next = [...safeBlocks];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  }
  function add(type) {
    onChange([...safeBlocks, { type, text: "" }]);
  }
  return (
    <div className="structured-block-editor">
      {safeBlocks.map((block, index) => (
        <div
          className={"structured-block " + (block.type || "paragraph")}
          key={`${index}-${block.type}`}
        >
          <div className="structured-block-tools">
            <label>
              <span className="sr-only">
                Format {label} line {index + 1}
              </span>
              <select
                value={block.type || "paragraph"}
                onChange={(e) => change(index, "type", e.target.value)}
              >
                <option value="paragraph">Paragraph</option>
                <option value="bullet">Bullet</option>
                {allowSubheading && <option value="subheading">Heading</option>}
              </select>
            </label>
            <button
              type="button"
              className="block-order"
              aria-label={`Move ${label} line ${index + 1} up`}
              disabled={index === 0}
              onClick={() => move(index, -1)}
            >
              Up
            </button>
            <button
              type="button"
              className="block-order"
              aria-label={`Move ${label} line ${index + 1} down`}
              disabled={index === safeBlocks.length - 1}
              onClick={() => move(index, 1)}
            >
              Down
            </button>
            <button
              type="button"
              className="block-remove"
              aria-label={`Remove ${label} line ${index + 1}`}
              onClick={() => onChange(safeBlocks.filter((_, i) => i !== index))}
            >
              Remove
            </button>
          </div>
          {block.type === "bullet" ? (
            <ul className="editable-bullet">
              <li>
                <textarea
                  aria-label={`${label}, bullet ${index + 1}`}
                  rows={Math.min(
                    5,
                    Math.max(1, Math.ceil((block.text || "").length / 85)),
                  )}
                  value={block.text || ""}
                  onChange={(e) => change(index, "text", e.target.value)}
                  placeholder="Add one detail"
                />
              </li>
            </ul>
          ) : block.type === "subheading" ? (
            <textarea
              className="editable-subheading"
              aria-label={`${label}, heading ${index + 1}`}
              rows="1"
              value={block.text || ""}
              onChange={(e) => change(index, "text", e.target.value)}
              placeholder="Section heading"
            />
          ) : (
            <textarea
              className="editable-paragraph"
              aria-label={`${label}, paragraph ${index + 1}`}
              rows={Math.min(
                6,
                Math.max(2, Math.ceil((block.text || "").length / 95)),
              )}
              value={block.text || ""}
              onChange={(e) => change(index, "text", e.target.value)}
              placeholder="Add a paragraph"
            />
          )}
        </div>
      ))}
      <div className="structured-add-row">
        <label>
          <span className="sr-only">Add content to {label}</span>
          <select
            aria-label={`Add content to ${label}`}
            value=""
            onChange={(e) => {
              if (e.target.value) add(e.target.value);
            }}
          >
            <option value="" disabled>
              Add to {label.toLowerCase()}…
            </option>
            <option value="paragraph">Add paragraph</option>
            <option value="bullet">Add bullet</option>
            {allowSubheading && <option value="subheading">Add heading</option>}
          </select>
        </label>
      </div>
    </div>
  );
}
function DocumentPaper({
  kind = "resume",
  sections = [],
  title = "",
  readOnly = false,
  onSectionChange,
}) {
  const byHeading = new Map(
    sections.map((section) => [section.heading, section]),
  );
  const name = byHeading.get("Name")?.text || "";
  const contact = byHeading.get("Contact")?.text || "";
  const headline = byHeading.get("Professional headline")?.text || "";
  const body = sections.filter(
    (section) =>
      !["Name", "Contact", "Professional headline"].includes(section.heading),
  );
  return (
    <article
      className={`print-document document-paper ${kind}`}
      aria-label={title || "Document preview"}
    >
      <header className="document-identity">
        <h1>{name || (kind === "cover" ? "Application letter" : "Résumé")}</h1>
        {contact && (
          <p className="document-contact" aria-label="Contact details">
            {publicationContactParts(contact).map((part, index) => (
              <span className="document-contact-part" key={`${index}-${part}`}>
                {part}
              </span>
            ))}
          </p>
        )}
        {headline && kind === "resume" && (
          <p className="document-headline">{headline}</p>
        )}
      </header>
      {body.map((section) => {
        const blocks = documentBlocks(
          section,
          kind === "resume" && section.heading === "Relevant skills"
            ? "bullet"
            : "paragraph",
        );
        const update = (next) => onSectionChange?.(section, next);
        if (kind === "cover")
          return (
            <section
              className="document-body-section cover-body"
              key={section.heading}
              aria-label="Cover letter"
            >
              {readOnly ? (
                <CoverLetterView blocks={blocks} />
              ) : (
                <StructuredBlocksEditor
                  label="Cover letter"
                  blocks={blocks}
                  allowSubheading={false}
                  onChange={(next) =>
                    update({
                      ...section,
                      blocks: next,
                      text: undefined,
                      items: undefined,
                    })
                  }
                />
              )}
            </section>
          );
        return (
          <section className="document-body-section" key={section.heading}>
            <h2>{section.heading}</h2>
            {readOnly &&
            kind === "resume" &&
            section.heading === "Relevant skills" ? (
              <div className="document-blocks-view skills-view">
                <p>{blocks.map((block) => block.text).join("  ·  ")}</p>
              </div>
            ) : readOnly ? (
              <DocumentBlocksView
                blocks={blocks}
                experience={
                  kind === "resume" && section.heading === "Experience"
                }
              />
            ) : (
              <StructuredBlocksEditor
                label={section.heading}
                blocks={blocks}
                onChange={(next) =>
                  update({
                    ...section,
                    blocks: next,
                    text: undefined,
                    items: undefined,
                  })
                }
              />
            )}
          </section>
        );
      })}
    </article>
  );
}
function DocumentEditorWorkspace({ doc, onSectionChange, onEditProfile }) {
  const editableSections = doc.sections.filter(
    (section) =>
      !["Name", "Contact", "Professional headline"].includes(section.heading),
  );
  return (
    <div className="document-workspace">
      <section className="document-edit-pane" aria-label="Edit document content">
        <h4>Edit content</h4>
        <p className="document-edit-help">
          Contact details come from your profile so the preview, Word file, and PDF
          stay consistent.
        </p>
        <button type="button" className="link-button" onClick={onEditProfile}>
          Edit contact details
        </button>
        {editableSections.map((section) => {
          const blocks = documentBlocks(
            section,
            doc.key === "resume" && section.heading === "Relevant skills"
              ? "bullet"
              : "paragraph",
          );
          return (
            <section className="document-edit-section" key={section.heading}>
              <h5>{section.heading}</h5>
              <StructuredBlocksEditor
                label={section.heading}
                blocks={blocks}
                allowSubheading={doc.key !== "cover"}
                onChange={(next) => onSectionChange(section, next)}
              />
            </section>
          );
        })}
      </section>
      <section className="document-preview-pane" aria-label="Document preview">
        <div className="document-preview-label">Preview</div>
        <DocumentPaper
          kind={doc.key}
          title={doc.title}
          sections={doc.sections}
          readOnly
        />
      </section>
    </div>
  );
}
function EvidenceVettingCard({ documents, onAddEvidence }) {
  const audit = documents.find((doc) => doc.key === "resume")?.audit;
  const gaps = [
    ...(audit?.editorial_plan?.critical_gaps || []),
    ...(audit?.editorial_plan?.priority_gaps || []),
  ]
    .map((item) => item?.requirement?.text)
    .filter(Boolean)
    .filter((item, index, all) => all.indexOf(item) === index)
    .slice(0, 4);
  return (
    <article className="evidence-vetting-card" role="status">
      <div className="kicker">EVIDENCE CHECK</div>
      <h3>Documents are not ready yet</h3>
      <p>
        Good Work did not generate a résumé or cover letter because the current
        profile does not establish the qualifications this posting needs.
      </p>
      {gaps.length > 0 && (
        <>
          <b>What needs evidence</b>
          <ul>
            {gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        </>
      )}
      <p className="evidence-vetting-next">
        Add only real experience, training, credentials, or work examples. Once
        there is enough evidence, Good Work will reassess the packet.
      </p>
      <button type="button" className="btn primary small" onClick={onAddEvidence}>
        Add evidence
      </button>
    </article>
  );
}
function CoverContextCard({ documents, context, onSave }) {
  const audit = documents.find((doc) => doc.key === "cover")?.audit;
  const missing = audit?.editorial_plan?.cover_context_missing || [];
  const [intent, setIntent] = useState(context?.application_intent || "");
  const [perspective, setPerspective] = useState(
    context?.application_perspective || "",
  );
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const needsEmployerFact = missing.some((item) => /employer|mission|operating context/i.test(item));
  const needsApplicantContext = missing.some((item) => /applicant|perspective/i.test(item));
  return (
    <article className="evidence-vetting-card cover-context-card" role="status">
      <div className="kicker">LETTER CHECK</div>
      <h3>One more step before a letter</h3>
      {needsEmployerFact && (
        <p>
          Good Work needs a verified detail from the employer’s posting before it
          can write a company-specific letter. It will not make one up.
        </p>
      )}
      {needsApplicantContext && (
        <>
          <p>
            A good letter needs your own reason and point of view, not a guessed
            version of either. Two short notes are enough.
          </p>
          <label className="document-edit-field">
            <span>Why does this role or employer interest you?</span>
            <textarea
              value={intent}
              maxLength={500}
              rows="3"
              onChange={(event) => setIntent(event.target.value)}
              placeholder="For example: I want to…"
            />
          </label>
          <label className="document-edit-field">
            <span>What should the reader understand about how you approach this work?</span>
            <textarea
              value={perspective}
              maxLength={700}
              rows="4"
              onChange={(event) => setPerspective(event.target.value)}
              placeholder="For example: I have learned that…"
            />
          </label>
          <button
            type="button"
            className="btn primary small"
            disabled={busy || !intent.trim() || !perspective.trim()}
            onClick={async () => {
              setBusy(true);
              setStatus("");
              const ok = await onSave({
                intent: intent.trim(),
                perspective: perspective.trim(),
              });
              setStatus(
                ok
                  ? "Saved. Rechecking this letter now."
                  : "Could not save yet. Your notes are still here.",
              );
              setBusy(false);
            }}
          >
            {busy ? "Saving…" : "Save and recheck"}
          </button>
          {status && <p className="document-save-note">{status}</p>}
        </>
      )}
    </article>
  );
}
function DocumentBlocksView({ blocks = [], experience = false }) {
  const normalized = documentBlocks({ blocks });
  const groups = [];
  for (const block of normalized) {
    const last = groups.at(-1);
    if (experience && block.type === "subheading") {
      groups.push({
        type: "role-heading",
        ...splitExperienceHeading(block.text),
      });
      continue;
    }
    if (experience && block.type === "paragraph") {
      const employer = splitExperienceEmployerLocation(block.text);
      if (employer) {
        groups.push({ type: "employer-location", ...employer });
        continue;
      }
    }
    if (block.type === "bullet" && last?.type === "list")
      last.items.push(block);
    else if (block.type === "bullet")
      groups.push({ type: "list", items: [block] });
    else
      groups.push({
        type: block.type === "subheading" ? "heading" : "paragraph",
        text: block.text,
      });
  }
  return (
    <div
      className={
        "document-blocks-view" + (experience ? " experience-view" : "")
      }
    >
      {groups.map((group, index) =>
        group.type === "list" ? (
          <ul key={index}>
            {group.items.map((item, i) => (
              <li key={i}>{item.text}</li>
            ))}
          </ul>
        ) : group.type === "role-heading" ? (
          <div className="resume-role-heading" key={index}>
            <b>{group.title}</b>
            {group.dates && <span>{group.dates}</span>}
          </div>
        ) : group.type === "employer-location" ? (
          <div className="resume-employer-location" key={index}>
            <b>{group.employer}</b>
            <span>{group.location}</span>
          </div>
        ) : group.type === "heading" ? (
          <h3 key={index}>{group.text}</h3>
        ) : (
          <p key={index}>{group.text}</p>
        ),
      )}
    </div>
  );
}
function CoverLetterView({ blocks = [] }) {
  const normalized = documentBlocks({ blocks });
  return (
    <div className="document-blocks-view cover-letter-view">
      {normalized.map((block, index) => (
        <p
          className={`cover-${coverLetterBlockRole(normalized, index)}`}
          key={`${index}-${block.text}`}
        >
          {block.text}
        </p>
      ))}
    </div>
  );
}
function ResumeBuilder({ value, save, uploaded, preview, profileKey, name }) {
  const storageKey = "goodwork:" + (profileKey || "primary") + ":resume",
    personName = name || "";
  const empty = {
    name: personName,
    contact: "",
    headline: "",
    summary: "",
    skills: "",
    experience: "",
    education: "",
    projects: "",
    certifications: "",
  };
  const profileForm = { ...empty, ...value };
  const incomingKey = JSON.stringify(profileForm);
  const [form, setForm] = useState(() => {
    try {
      return {
        ...profileForm,
        ...(!preview
          ? JSON.parse(localStorage.getItem(storageKey) || "{}")
          : {}),
        name: personName,
      };
    } catch {
      return profileForm;
    }
  });
  const [error, setError] = useState("");
  const timer = useRef(null),
    lastIncoming = useRef(incomingKey);
  useEffect(() => {
    if (lastIncoming.current === incomingKey) return;
    const previous = lastIncoming.current;
    lastIncoming.current = incomingKey;
    setForm((current) => {
      try {
        const draft = !preview
          ? JSON.parse(localStorage.getItem(storageKey) || "null")
          : null;
        if (draft) return { ...profileForm, ...draft, name: personName };
      } catch {}
      return JSON.stringify(current) === previous ? profileForm : current;
    });
  }, [incomingKey, storageKey, personName, preview]);
  async function persist(next) {
    if (preview) return;
    const ok = await save(next);
    if (ok) {
      setError("");
      try {
        if (localStorage.getItem(storageKey) === JSON.stringify(next))
          localStorage.removeItem(storageKey);
      } catch {}
    } else
      setError(
        "Your résumé details are still here. Check your connection and try again.",
      );
  }
  function update(key, value) {
    setForm((current) => {
      const next = { ...current, [key]: value };
      if (!preview) {
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {}
        clearTimeout(timer.current);
        timer.current = setTimeout(() => persist(next), 900);
      }
      return next;
    });
  }
  function profileBlocks(field, type) {
    const blockKey = `${field}_blocks`;
    const arrange = (blocks) =>
      ["experience", "education"].includes(field)
        ? documentBlocks({
            heading:
              field === "experience" ? "Experience" : "Education and training",
            blocks,
          })
        : blocks;
    if (Array.isArray(form[blockKey])) {
      const saved = form[blockKey];
      if (
        field === "experience" &&
        !Number(form.experience_format_version) &&
        !saved.some((block) => block?.type === "subheading")
      )
        return arrange(
          resumeBlocksFromText(
            saved.map((block) => block?.text || "").join("\n"),
            type,
          ),
        );
      return arrange(saved);
    }
    return arrange(resumeBlocksFromText(form[field], type));
  }
  function updateBlocks(field, blocks) {
    setForm((current) => {
      const next = {
        ...current,
        [field + "_blocks"]: blocks,
        [field]: documentBlocksText(blocks),
        ...(field === "experience" ? { experience_format_version: 1 } : {}),
      };
      if (!preview) {
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {}
        clearTimeout(timer.current);
        timer.current = setTimeout(() => persist(next), 900);
      }
      return next;
    });
  }
  const sections = [
    { heading: "Name", text: personName },
    ...(form.contact ? [{ heading: "Contact", text: form.contact }] : []),
    ...(form.headline
      ? [{ heading: "Professional headline", text: form.headline }]
      : []),
    ...(form.summary
      ? [
          {
            heading: "Professional summary",
            blocks: resumeBlocksFromText(form.summary),
          },
        ]
      : []),
    ...["experience", "projects", "skills", "education", "certifications"]
      .map((field) => ({
        field,
        heading: {
          experience: "Experience",
          projects: "Projects and community experience",
          skills: "Relevant skills",
          education: "Education and training",
          certifications: "Certifications",
        }[field],
        blocks: profileBlocks(
          field,
          field === "skills" ||
            field === "projects" ||
            field === "certifications"
            ? "bullet"
            : field === "experience"
              ? "experience"
              : "paragraph",
        ),
      }))
      .filter((section) => section.blocks.length),
  ];
  const title = (personName || "Résumé") + " résumé";
  const fields = [
    ["skills", "Skills", "bullet"],
    ["experience", "Experience", "experience"],
    ["projects", "Projects and community experience", "bullet"],
    ["education", "Education and training", "paragraph"],
    ["certifications", "Certifications", "bullet"],
  ];
  return (
    <div className="resume-builder">
      <div className="resume-builder-head">
        <div>
          <b>Your experience record</b>
          <small>
            {uploaded
              ? "Check imported details before they are used as evidence."
              : "Add only facts you could stand behind with an employer."}
          </small>
        </div>
      </div>
      <p className="experience-record-note">
        Good Work creates downloadable application documents only after it has
        matched this evidence to a specific posting and passed the evidence check.
      </p>
      <div className="builder-grid">
        <label>
          Contact details
          <input
            value={form.contact}
            onChange={(e) => update("contact", e.target.value)}
            placeholder="Email, phone, or location"
          />
        </label>
        <label>
          Factual role or specialty <span>Optional</span>
          <input
            value={form.headline}
            onChange={(e) => update("headline", e.target.value)}
            placeholder="For example, Operations coordinator"
          />
        </label>
        <label className="span2">
          Factual context <span>Optional</span>
          <textarea
            rows="3"
            value={form.summary}
            onChange={(e) => update("summary", e.target.value)}
            placeholder="Context about your experience. Do not add results or qualifications you cannot support."
          />
        </label>
        {fields.map(([field, label, type]) => (
          <section className="profile-structured-field" key={field}>
            <h3>{label}</h3>
            <StructuredBlocksEditor
              label={label}
              blocks={profileBlocks(field, type)}
              onChange={(blocks) => updateBlocks(field, blocks)}
            />
          </section>
        ))}
      </div>
      {sections.length > 1 && (
        <details className="resume-preview">
          <summary>Preview experience record</summary>
          <DocumentPaper
            kind="resume"
            title={title}
            sections={sections}
            readOnly
          />
        </details>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
function JobCard({
  job,
  posting,
  profile,
  refinements,
  open,
  mark,
  wide,
  advanced = false,
}) {
  const items = Array.isArray(job.score_evidence)
    ? job.score_evidence
        .map((x) => safeDisplayText(displayEvidenceText(x)))
        .filter(Boolean)
    : [];
  const assessment =
    posting?.description && profile
      ? assessDiscoveredJob(
          {
            ...job,
            description: posting.description,
            location: job.location_text,
            pay_as_posted: job.compensation_text,
          },
          profile,
          refinements || {},
          {},
        )
      : null;
  const evidence = jobFitEvidence([
      ...items,
      ...(assessment?.matches || []),
    ])
      .filter((item) => !/last confirmed|^About the employer:/i.test(item))
      .slice(0, 2),
    cautions = [
      ...(job.score_risks || []).map(displayEvidenceText).filter(Boolean),
      ...(assessment?.cautions || []),
    ]
      .filter((item, index, list) => list.indexOf(item) === index)
      .slice(0, 2),
    schedule = job.employment_type?.replaceAll("_", " ");
  const postingText = posting?.description || job.description || "";
  return (
    <article className={"job-card " + (wide ? "wide" : "")}>
      <div className="job-card-top">
        <div className="employer-dot">{(job.employer || "?").slice(0, 1)}</div>
      </div>
      <small className="employer">{job.employer}</small>
      <h3>{cleanJobTitle(job.title)}</h3>
      <div className="meta">
        <span>
          {jobLocationLabel(job.location_text) || "Location not listed"}
        </span>
        {schedule && <span>{schedule}</span>}
        <span>{job.compensation_text || "Pay not listed"}</span>
      </div>
      <JobDecisionBrief
        job={job}
        description={postingText}
        matches={evidence}
        cautions={cautions}
      />
      <div className="job-tool-actions">
        <button
          type="button"
          className="btn primary small"
          onClick={() => open("Overview")}
        >
          Review job
        </button>
      </div>
      {job.posting_status === "closed" && (
        <p className="posting-availability closed">This posting is closed.</p>
      )}
      {job.source_type === "user_shared_link" && (
        <p className="job-origin">Added from your link</p>
      )}
      <div className="card-actions" aria-label="Mark this job">
        {["interested", "maybe", "pass"].map((v) => (
          <button
            key={v}
            type="button"
            className={job.feedback === v ? "chosen" : ""}
            aria-pressed={job.feedback === v}
            onClick={() => mark(job, v)}
          >
            {v === "pass" ? "Pass" : v[0].toUpperCase() + v.slice(1)}
          </button>
        ))}
      </div>
    </article>
  );
}
function GuideBullets({ items = [] }) {
  return (
    <ul className="guide-bullets">
      {items.map((item, index) => (
        <li className={item.level === 1 ? "guide-child" : ""} key={index}>
          <div>
            {item.label && (
              <b>
                {item.label}
                {item.detail ? ":" : ""}
              </b>
            )}
            {item.detail && (
              <>
                <span> </span>
                <span className={item.strongDetail ? "strong-detail" : ""}>
                  {item.detail}
                </span>
              </>
            )}
            {item.children?.length > 0 && (
              <ul>
                {item.children.map((child, i) => (
                  <li key={i}>
                    <b>
                      {child.label}
                      {child.detail ? ":" : ""}
                    </b>
                    {child.detail && (
                      <>
                        <span> </span>
                        {child.detail}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
function GuidanceSources({ items = [] }) {
  if (!items.length) return null;
  return (
    <details className="guidance-sources">
      <summary>Guidance behind this content</summary>
      <p>
        The examples use information you have shared and the job details. The
        advice follows published career-services guidance.
      </p>
      <ul>
        {items.map((item) => (
          <li key={item.url}>
            <a href={item.url} target="_blank" rel="noopener noreferrer">
              {item.name}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
function interviewDocumentSections(sections, answers, profile, refinements) {
  const docs = sections.map((section) => {
    if (!section.question)
      return {
        heading: section.heading,
        items: section.items || [{ label: "", detail: section.text }],
      };
    const suggestion = suggestedInterviewAnswer(section, profile, refinements),
      answer = resolveInterviewAnswer(answers, section.id, suggestion);
    return {
      heading: section.heading,
      items: [
        { label: "Question", detail: section.question, strongDetail: true },
        { label: "How to answer", detail: section.guidance, level: 1 },
        ...(section.profileFact
          ? [
              {
                label: "Relevant experience",
                detail: section.profileFact,
                level: 1,
              },
            ]
          : []),
        ...(answer
          ? [{ label: "Suggested answer", detail: answer, level: 1 }]
          : []),
        ...(suggestion.coaching
          ? [
              {
                label: "To make this answer specific",
                detail: suggestion.coaching,
                level: 1,
              },
            ]
          : []),
      ],
    };
  });
  for (const item of answers?.application_questions || [])
    docs.push({
      heading: "Application question",
      items: [
        { label: "Question", detail: item.question, strongDetail: true },
        ...(item.answer
          ? [{ label: "Answer", detail: item.answer, level: 1 }]
          : []),
        ...(item.coaching
          ? [
              {
                label: "To make this answer specific",
                detail: item.coaching,
                level: 1,
              },
            ]
          : []),
        ...(item.needs
          ? [{ label: "Information needed", detail: item.needs, level: 1 }]
          : []),
      ],
    });
  return docs;
}
function ApplicationQuestionTool({
  answers,
  onChange,
  job,
  profile,
  refinements,
}) {
  const saved = Array.isArray(answers.application_questions)
      ? answers.application_questions
      : [],
    [activeId, setActiveId] = useState(saved.at(-1)?.id || "");
  useEffect(() => {
    if (!activeId && saved.length) setActiveId(saved.at(-1).id);
  }, [saved.length, activeId]);
  const question = answers.application_question_pending || "";
  function draft() {
    const result = draftApplicationAnswer(question, job, profile, refinements);
    const id =
      globalThis.crypto?.randomUUID?.() ||
      `app-question-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const record = { id, question: question.trim(), ...result };
    onChange((current) => ({
      ...current,
      application_questions: [...(current.application_questions || []), record],
    }));
    setActiveId(id);
  }
  const selected = saved.find((item) => item.id === activeId),
    active =
      selected && selected.question === question.trim() ? selected : null,
    earlier = saved.filter((item) => !active || item.id !== activeId);
  function updateAnswer(value) {
    onChange((current) => ({
      ...current,
      application_questions: (current.application_questions || []).map(
        (item) => (item.id === activeId ? { ...item, answer: value } : item),
      ),
    }));
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(active?.answer || "");
    } catch {}
  }
  return (
    <details className="application-question-tool">
      <summary>Answer a question from an application</summary>
      <p>
        Paste one question. Good Work uses only details in this profile and
        creates the draft on this device. It will say when a personal detail is
        missing.
      </p>
      <label>
        Application question
        <textarea
          value={question}
          onChange={(e) =>
            onChange(
              (current) => ({
                ...current,
                application_question_pending: e.target.value,
              }),
              false,
            )
          }
          placeholder="Paste the employer’s question"
          rows="3"
        />
      </label>
      <button
        className="btn outline small"
        type="button"
        disabled={!question.trim()}
        onClick={draft}
      >
        Draft answer
      </button>
      {active && (
        <article className="application-answer-result">
          <h4>Draft for this question</h4>
          <p className="application-question-quote">{active.question}</p>
          {active.needs ? (
            <p className="application-answer-needs">{active.needs}</p>
          ) : (
            <>
              <label>
                Your answer
                <textarea
                  value={active.answer}
                  onChange={(e) => updateAnswer(e.target.value)}
                  rows="4"
                />
              </label>
              {active.coaching && (
                <p className="answer-coaching-note">
                  <b>To make this answer specific:</b> {active.coaching}
                </p>
              )}
              <button
                type="button"
                className="btn outline small"
                disabled={!active.answer.trim()}
                onClick={copy}
              >
                Copy answer
              </button>
            </>
          )}
        </article>
      )}
      {earlier.length > 0 && (
        <details className="saved-application-answers">
          <summary>Saved application answers ({earlier.length})</summary>
          <ul>
            {earlier.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    setActiveId(item.id);
                    onChange((current) => ({
                      ...current,
                      application_question_pending: item.question,
                    }));
                  }}
                >
                  {item.question}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </details>
  );
}
function DocumentSectionView({ section }) {
  if (section.items) return <GuideBullets items={section.items} />;
  if (section.blocks)
    return <DocumentBlocksView blocks={documentBlocks(section)} />;
  if (section.text)
    return (
      <div className="document-copy">
        {String(section.text)
          .split(/\n\s*\n/)
          .map((part, i) => (
            <p key={i}>{part}</p>
          ))}
      </div>
    );
  return null;
}
function SourceDetails({ snapshot }) {
  const raw = safeDisplayText(
    snapshot || "Further posting information is not available yet.",
  );
  const sourceLine =
    raw.match(/(?:^|\n)Employer sources:\s*([^\n]*)/i)?.[1] || "";
  const body = raw.replace(/\n?Employer sources:\s*[^\n]*/gi, "").trim();
  const contextAt = body.search(/\n\s*Employer context\s*\(/i);
  const posting = contextAt < 0 ? body : body.slice(0, contextAt).trim();
  const context =
    contextAt < 0
      ? ""
      : body
          .slice(contextAt)
          .replace(/^\s*Employer context\s*\([^)]*\):\s*/i, "")
          .trim();
  const urls = [
    ...new Set(
      [...sourceLine.matchAll(/https?:\/\/[^\s;,]+/g)].map((m) =>
        m[0].replace(/[.)]+$/, ""),
      ),
    ),
  ];
  return (
    <div className="employer-more">
      <h4>Posting information</h4>
      <p>{posting || "The original posting did not provide further detail."}</p>
      {context && (
        <details className="employer-context">
          <summary>About the employer</summary>
          <p>{context}</p>
        </details>
      )}
      {urls.length > 0 && (
        <div className="employer-source-links">
          <b>Sources</b>
          <ul>
            {urls.map((url, i) => (
              <li key={url}>
                <a href={url} target="_blank" rel="noopener noreferrer">
                  {new URL(url).hostname.replace(/^www\./, "")} source {i + 1}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
function JobPanel({
  job,
  close,
  mark,
  savePacket,
  profile,
  isOwner,
  refinements,
  preview,
  retryDetail,
  changeAppTab,
  setResumeOpen,
  checkPosting,
}) {
  const [documentPosting, setDocumentPosting] = useState(null),
    [documentPostingBusy, setDocumentPostingBusy] = useState(false),
    [postingCheck, setPostingCheck] = useState(null),
    [postingBusy, setPostingBusy] = useState(false),
    [postingPopupBlocked, setPostingPopupBlocked] = useState(false);
  const [tab, setTab] = useState(job.initialTab || "Overview"),
    [selectedDocument, setSelectedDocument] = useState(
      job.initialDoc || "resume",
    ),
    [packet, setPacket] = useState(null),
    [packetError, setPacketError] = useState(""),
    [detailsOpen, setDetailsOpen] = useState(false),
    [savingStatus, setSavingStatus] = useState(false),
    [interviewAnswers, setInterviewAnswers] = useState({
      why: "",
      situation: "",
      action: "",
      result: "",
      ask: [],
      responses: {},
      edited_responses: [],
    }),
    [interviewStatus, setInterviewStatus] = useState(""),
    [documentStatus, setDocumentStatus] = useState("");
  const panelRef = useRef(null),
    packetRef = useRef(null),
    docSaveTimer = useRef(null),
    docSaveQueue = useRef(Promise.resolve()),
    interviewSaveTimer = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    panelRef.current?.focus();
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
      previous?.focus?.();
    };
  }, []);
  useDialogKeys(panelRef, close, true);
  useEffect(() => {
    packetRef.current = packet;
  }, [packet]);
  useEffect(() => {
    if (preview) {
      packetRef.current = { answers: {} };
      setPacket(packetRef.current);
      return;
    }
    let live = true;
    (profile?.profile_key === "primary"
      ? supabase.rpc("good_work_primary_owner_packet", { p_job_id: job.job_id })
      : isOwner
        ? supabase.rpc("good_work_owner_application_packet_for_profile", {
            p_profile_key: profile?.profile_key,
            p_job_id: job.job_id,
          })
        : supabase.rpc("good_work_application_packet_for_profile", {
            p_profile_key: profile?.profile_key,
            p_job_id: job.job_id,
          })
    ).then((result) => {
      if (!live) return;
      if (result.error) {
        setPacketError(
          "Could not load this job’s details. Your saved work remains available; try reloading.",
        );
        let recovered = {},
          interviewRecovery = {};
        try {
          recovered = JSON.parse(
            localStorage.getItem(
              `goodwork:${profile?.profile_key || "primary"}:documents:${job.job_id}`,
            ) || "{}",
          );
        } catch {}
        try {
          interviewRecovery = JSON.parse(
            localStorage.getItem(
              `goodwork:${profile?.profile_key || "primary"}:interview:${job.job_id}`,
            ) || "{}",
          );
        } catch {}
        packetRef.current = {
          answers: { documents: recovered, interview_prep: interviewRecovery },
        };
        setPacket(packetRef.current);
        setInterviewAnswers({
          ...{
            why: "",
            situation: "",
            action: "",
            result: "",
            ask: [],
            responses: {},
            edited_responses: [],
          },
          ...(interviewRecovery || {}),
        });
      } else {
        const next = result.data?.[0] || {};
        const answers = { ...(next.answers || {}) };
        let documentRecovery = {};
        try {
          documentRecovery = JSON.parse(
            localStorage.getItem(
              `goodwork:${profile?.profile_key || "primary"}:documents:${job.job_id}`,
            ) || "{}",
          );
        } catch {}
        if (Object.keys(documentRecovery).length)
          answers.documents = {
            ...(answers.documents || {}),
            ...documentRecovery,
          };
        let interviewRecovery = {};
        try {
          interviewRecovery = JSON.parse(
            localStorage.getItem(
              `goodwork:${profile?.profile_key || "primary"}:interview:${job.job_id}`,
            ) || "{}",
          );
        } catch {}
        packetRef.current = { ...next, answers };
        setPacket(packetRef.current);
        if (Object.keys(documentRecovery).length)
          setTimeout(() => {
            const latest = packetRef.current || { ...next, answers };
            savePacket(
              job,
              latest.resume_guidance || "",
              latest.cover_letter_draft || "",
              latest.gaps_risks || [],
              latest.answers || {},
            );
          }, 500);
        setInterviewAnswers({
          ...{
            why: "",
            situation: "",
            action: "",
            result: "",
            ask: [],
            responses: {},
            edited_responses: [],
          },
          ...(next.answers?.interview_prep || {}),
          ...(interviewRecovery || {}),
        });
        if (Object.keys(interviewRecovery).length)
          setTimeout(() => saveInterviewGuide(interviewRecovery), 500);
      }
    });
    return () => {
      live = false;
    };
  }, [job.job_id]);
  useEffect(() => {
    if (
      preview ||
      tab !== "Application kit" ||
      !job?.source_url ||
      hasVerifiedDocumentPosting(job)
    )
      return;
    let live = true;
    setDocumentPostingBusy(true);
    supabase.functions
      .invoke("job-search-ingest-public", {
        body: {
          operation: "read_job_posting",
          url: job.source_url,
          employer: job.employer,
        },
      })
      .then(({ data, error }) => {
        if (!live) return;
        if (!error && data?.posting)
          setDocumentPosting({ jobId: job.job_id, posting: data.posting });
      })
      .finally(() => {
        if (live) setDocumentPostingBusy(false);
      });
    return () => {
      live = false;
    };
  }, [job.job_id, job.source_url, tab, preview]);
  async function updateStatus(value) {
    if (preview) {
      setPacket((p) => ({
        ...p,
        answers: { ...(p?.answers || {}), application_status: value },
      }));
      return;
    }
    setSavingStatus(true);
    const current = packetRef.current || packet || {};
    const answers = { ...(current.answers || {}), application_status: value };
    const statusResult =
      isOwner && profile?.profile_key !== "primary"
        ? await supabase.rpc(
            "good_work_owner_save_application_status_for_profile",
            {
              p_profile_key: profile.profile_key,
              p_job_id: job.job_id,
              p_status: value,
            },
          )
        : null;
    const ok =
      isOwner && profile?.profile_key !== "primary"
        ? !statusResult.error
        : await (docSaveQueue.current = docSaveQueue.current.then(() =>
            savePacket(
              job,
              current.resume_guidance || "",
              current.cover_letter_draft || "",
              current.gaps_risks || [],
              answers,
            ),
          ));
    if (ok) {
      const latest = packetRef.current || current;
      packetRef.current = {
        ...latest,
        answers: { ...(latest.answers || {}), application_status: value },
      };
      setPacket(packetRef.current);
    } else
      setPacketError(
        "Your status is still on screen. Check your connection and try again.",
      );
    setSavingStatus(false);
  }
  const manualJob = packet?.answers?.manual_job || job.manual_job,
    docJob = documentJobSource(
      manualJob
        ? {
            ...job,
            ...manualJob,
            location: manualJob.location || job.location_text,
            pay_as_posted: manualJob.compensation || job.compensation_text,
            user_added_link: true,
          }
        : job,
      documentPosting?.jobId === job.job_id ? documentPosting.posting : null,
    ),
    interviewQs = makeInterviewQuestions(docJob),
    quickGuide = makeInterviewGuide(
      docJob,
      interviewAnswers,
      interviewQs,
      profile,
      refinements,
    ),
    baseDocuments = buildJobDocuments(
      docJob,
      profile,
      refinements,
      packet,
      interviewQs,
      interviewAnswers,
    ),
    jobDocuments = baseDocuments,
    resumeBlocked = jobDocuments.find((doc) => doc.key === "resume")?.readiness === "not_ready",
    coverBlocked = jobDocuments.find((doc) => doc.key === "cover")?.readiness === "not_ready",
    activeDocument =
      (selectedDocument === "resume" && resumeBlocked) ||
      (selectedDocument === "cover" && coverBlocked)
        ? resumeBlocked
          ? "guide"
          : "resume"
        : selectedDocument;
  function editDocument(doc, section, blocks) {
    const current = packetRef.current || {},
      answers = { ...(current.answers || {}) },
      allDocs = { ...(answers.documents || {}) },
      prior = allDocs[doc.key] || {},
      saved = {
        ...prior,
        base: { ...(prior.base || {}) },
        sections: { ...(prior.sections || {}) },
        content: { ...(prior.content || {}) },
      };
    const previousText = saved.sections?.[section.heading];
    if (
      !(section.heading in saved.base) ||
      (typeof previousText === "string" &&
        previousText === saved.base[section.heading])
    )
      saved.base[section.heading] = documentSectionText(section);
    const cleanBlocks = blocks.map((block) => ({
      type: block.type || "paragraph",
      text: String(block.text || ""),
    }));
    saved.content[section.heading] = cleanBlocks;
    saved.sections[section.heading] = documentBlocksText(cleanBlocks);
    allDocs[doc.key] = saved;
    answers.documents = allDocs;
    const next = { ...current, answers };
    packetRef.current = next;
    setPacket(next);
    setDocumentStatus("");
    if (preview) return;
    const localKey = `goodwork:${profile?.profile_key || "primary"}:documents:${job.job_id}`;
    try {
      localStorage.setItem(localKey, JSON.stringify(allDocs));
    } catch {
      setDocumentStatus("Keep this window open while your changes sync.");
    }
    clearTimeout(docSaveTimer.current);
    docSaveTimer.current = setTimeout(() => {
      const snapshot = packetRef.current || next;
      docSaveQueue.current = docSaveQueue.current
        .then(async () => {
          const ok = await savePacket(
            job,
            snapshot.resume_guidance || "",
            snapshot.cover_letter_draft || "",
            snapshot.gaps_risks || [],
            snapshot.answers || {},
          );
          if (!ok) {
            setDocumentStatus(
              "Your changes are still available on this device. Check your connection to sync them.",
            );
            return;
          }
          const read =
            isOwner && profile?.profile_key === "primary"
              ? await supabase.rpc("good_work_primary_owner_packet", {
                  p_job_id: job.job_id,
                })
              : isOwner
                ? await supabase.rpc(
                    "good_work_owner_application_packet_for_profile",
                    {
                      p_profile_key: profile.profile_key,
                      p_job_id: job.job_id,
                    },
                  )
                : await supabase.rpc(
                    "good_work_application_packet_for_profile",
                    {
                      p_profile_key: profile?.profile_key,
                      p_job_id: job.job_id,
                    },
                  );
          const savedDoc = read.data?.[0]?.answers?.documents?.[doc.key],
            verified =
              !read.error &&
              JSON.stringify(savedDoc?.content?.[section.heading]) ===
                JSON.stringify(cleanBlocks) &&
              savedDoc?.base?.[section.heading] ===
                snapshot.answers?.documents?.[doc.key]?.base?.[section.heading];
          if (verified) {
            setDocumentStatus("");
            try {
              if (
                localStorage.getItem(localKey) ===
                JSON.stringify(snapshot.answers.documents)
              )
                localStorage.removeItem(localKey);
            } catch {}
          } else
            setDocumentStatus(
              "Your changes are still available on this device. Check your connection to sync them.",
            );
        })
        .catch(() =>
          setDocumentStatus(
            "Your changes are still available on this device. Check your connection to sync them.",
          ),
        );
    }, 700);
  }
  async function saveInterviewGuide(answerDraft = interviewAnswers) {
    const current = packetRef.current || packet || {},
      guideNow = makeInterviewGuide(
        job,
        answerDraft,
        interviewQs,
        profile,
        refinements,
      );
    const prep = { ...answerDraft, guide: guideNow };
    const answers = { ...(current.answers || {}), interview_prep: prep };
    const nextPacket = { ...current, answers };
    packetRef.current = nextPacket;
    setPacket(nextPacket);
    if (preview) {
      setPacket({ ...current, answers });
      setInterviewStatus("");
      return;
    }
    const ok = await (docSaveQueue.current = docSaveQueue.current.then(() =>
      savePacket(
        job,
        current.resume_guidance || "",
        current.cover_letter_draft || "",
        current.gaps_risks || [],
        answers,
      ),
    ));
    if (ok) {
      setInterviewStatus("");
      try {
        const key = `goodwork:${profile?.profile_key || "primary"}:interview:${job.job_id}`;
        if (localStorage.getItem(key) === JSON.stringify(answerDraft))
          localStorage.removeItem(key);
      } catch {}
    } else
      setInterviewStatus(
        "Your answers are still here. Check your connection and try again.",
      );
  }
  function changeInterviewAnswers(update, persist = true) {
    setInterviewAnswers((current) => {
      const next = typeof update === "function" ? update(current) : update;
      if (!preview) {
        try {
          localStorage.setItem(
            `goodwork:${profile?.profile_key || "primary"}:interview:${job.job_id}`,
            JSON.stringify(next),
          );
        } catch {}
        if (persist) {
          clearTimeout(interviewSaveTimer.current);
          interviewSaveTimer.current = setTimeout(
            () => saveInterviewGuide(next),
            900,
          );
        }
      }
      return next;
    });
  }
  async function saveCoverContext({ intent, perspective }) {
    const current = packetRef.current || packet || {};
    const answers = {
      ...(current.answers || {}),
      application_intent: intent,
      application_perspective: perspective,
    };
    const next = { ...current, answers };
    packetRef.current = next;
    setPacket(next);
    if (preview) return true;
    return (docSaveQueue.current = docSaveQueue.current.then(() =>
      savePacket(
        job,
        current.resume_guidance || "",
        current.cover_letter_draft || "",
        current.gaps_risks || [],
        answers,
      ),
    ));
  }
  const evidenceItems = Array.isArray(job.score_evidence)
    ? job.score_evidence
        .map((x) => safeDisplayText(displayEvidenceText(x)))
        .filter(Boolean)
    : [];
  const employerSummary = /^About the employer:/i.test(evidenceItems[0] || "")
    ? evidenceItems[0].replace(/^About the employer:\s*/i, "")
    : "";
  const risks = Array.isArray(job.score_risks)
    ? job.score_risks
        .map((x) => safeDisplayText(displayEvidenceText(x)))
        .filter(Boolean)
    : [];
  const reqText = [
    job.description,
    job.source_snapshot,
    job.requirements,
    ...risks,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (
    /bachelor.{0,20}(required|must have)|required.{0,20}bachelor|must have.{0,20}degree/.test(
      reqText,
    ) &&
    !/or equivalent|equivalent experience|degree preferred/.test(reqText)
  )
    risks.push(
      "The posting mentions a degree requirement. Check whether it is essential or whether equivalent experience is accepted.",
    );
  return (
    <div
      className="shade"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <section
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={job.title + " at " + job.employer}
        tabIndex="-1"
        ref={panelRef}
      >
        <button className="x" onClick={close} aria-label="Close job details">
          ×
        </button>
        <div className="kicker">{job.employer}</div>
        <h1>{cleanJobTitle(job.title)}</h1>
        <div className="meta">
          <span>
            {jobLocationLabel(job.location_text) || "Location not listed"}
          </span>
          {job.employment_type && (
            <span>{job.employment_type.replaceAll("_", " ")}</span>
          )}
          <span>{job.compensation_text || "Pay not disclosed"}</span>
        </div>
        {job.posting_status === "closed" && (
          <p className="posting-availability closed">
            This posting is no longer accepting applications.
          </p>
        )}
        <nav className="tabs" aria-label="Job workspace">
          {[
            ["Overview", "Job review"],
            ["Application kit", "Materials"],
            ["Apply & track", "Apply & track"],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              className={tab === value ? "sel" : ""}
              onClick={() => setTab(value)}
            >
              {label}
            </button>
          ))}
        </nav>
        <div
          className="card-actions job-direct-feedback"
          aria-label="Mark this job"
        >
          {["interested", "maybe", "pass"].map((value) => (
            <button
              key={value}
              type="button"
              className={job.feedback === value ? "chosen" : ""}
              aria-pressed={job.feedback === value}
              onClick={() => mark(job, value)}
            >
              {value === "pass"
                ? "Pass"
                : value[0].toUpperCase() + value.slice(1)}
            </button>
          ))}
        </div>
        {tab === "Overview" ? (
          <div className="job-overview-content">
            {job.source_type !== "user_shared_link" && (
              <JobDecisionBrief
                job={job}
                description={docJob?.description || job.description || ""}
                matches={jobFitEvidence(
                  evidenceItems.slice(employerSummary ? 1 : 0),
                )}
                cautions={risks}
              />
            )}
            {employerSummary && (
              <section className="detail employer-intel">
                <h3>What you should know</h3>
                <p>{employerSummary}</p>
                <button
                  className="link-button"
                  type="button"
                  aria-expanded={detailsOpen}
                  onClick={() => setDetailsOpen((v) => !v)}
                >
                  {detailsOpen ? "Show less" : "See more"}
                </button>
                {detailsOpen && (
                  <div className="employer-more">
                    {job.detailLoading ? (
                      <p role="status">Loading company details...</p>
                    ) : job.detailError ? (
                      <p role="alert">
                        {job.detailError}{" "}
                        <button onClick={retryDetail}>Retry</button>
                      </p>
                    ) : (
                      <SourceDetails snapshot={job.source_snapshot} />
                    )}
                  </div>
                )}
              </section>
            )}
            {job.source_type === "user_shared_link" ? (
              manualJob ? (
                <LinkJobInsights
                  job={docJob}
                  profile={profile}
                  refinements={refinements}
                />
              ) : (
                <p role="status">Loading job details…</p>
              )
            ) : (
              <>
              </>
            )}
            {job.source_url && (
              <EmployerPostingReader
                url={job.source_url}
                title={job.title}
                fallbackDescription={
                  job.description ||
                  packet?.answers?.manual_job?.description ||
                  ""
                }
              />
            )}
          </div>
        ) : tab === "Apply & track" ? (
          <section className="application-plan">
            <h2>Application</h2>
            <div className="application-plan-row">
              <b>Apply on {job.employer}’s site</b>
              {job.source_url ? (
                <div className="posting-check">
                  {(postingCheck?.open || postingCheck?.unavailable) &&
                  postingPopupBlocked ? (
                    <a
                      className="btn primary apply-link"
                      href={job.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open employer listing
                    </a>
                  ) : (
                    <button
                      type="button"
                      className="btn primary apply-link"
                      disabled={postingBusy}
                      onClick={async () => {
                        if (preview) {
                          window.open(
                            job.source_url,
                            "_blank",
                            "noopener,noreferrer",
                          );
                          return;
                        }
                        const popup = window.open("about:blank", "_blank");
                        if (popup) {
                          popup.opener = null;
                          popup.document.title = "Checking employer listing";
                          popup.document.body.textContent =
                            "Checking whether this listing is still open.";
                        }
                        setPostingBusy(true);
                        setPostingCheck(null);
                        setPostingPopupBlocked(!popup);
                        const result = await checkPosting(job.source_url);
                        setPostingCheck(result);
                        setPostingBusy(false);
                        if ((result.open || result.unavailable) && popup) {
                          popup.location.href = job.source_url;
                        } else if (
                          !(result.open || result.unavailable) &&
                          popup
                        ) {
                          popup.close();
                        } else if (result.open || result.unavailable) {
                          setPostingPopupBlocked(true);
                        }
                      }}
                    >
                      {postingBusy
                        ? "Checking employer listing…"
                        : "Open employer listing"}
                    </button>
                  )}
                  {postingCheck &&
                    !postingCheck.open &&
                    !postingCheck.unavailable && (
                      <p className="posting-open-status" role="status">
                        This listing is no longer accepting applications.
                      </p>
                    )}
                </div>
              ) : (
                <p role="alert">A listing link is not available.</p>
              )}
            </div>
            <div className="application-plan-row application-status-row">
              <label className="inline-status">
                <span>Status</span>
                <select
                  value={packet?.answers?.application_status || "Not started"}
                  disabled={!packet || savingStatus}
                  onChange={(e) => updateStatus(e.target.value)}
                >
                  {[
                    "Not started",
                    "Preparing",
                    "Applied",
                    "Interview scheduled",
                    "Closed",
                  ].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              {packetError && (
                <p role="alert">
                  {packetError}{" "}
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => location.reload()}
                  >
                    Reload and try again
                  </button>
                </p>
              )}
            </div>
          </section>
        ) : tab === "Application kit" ? (
          <>
            {packetError ? (
              <p role="alert">
                Some interview details could not load. Your guide still uses the
                job and profile information.
              </p>
            ) : !packet ? (
              <p role="status">Loading your documents…</p>
            ) : null}
            <div className="document-shelf">
              {documentPostingBusy && (
                <p role="status">Reading the job description…</p>
              )}
              <label className="document-picker-label">
                Document or tool
                <select
                  aria-label="Choose document or tool"
                  value={activeDocument}
                  onChange={(e) => setSelectedDocument(e.target.value)}
                >
                  {!resumeBlocked && (
                    <option value="resume">Résumé</option>
                  )}
                  {!coverBlocked && (
                    <option value="cover">Cover letter</option>
                  )}
                  <option value="guide">Interview prep</option>
                  <option value="questions">
                    Answer an application question
                  </option>
                </select>
              </label>
              {resumeBlocked && (
                <EvidenceVettingCard
                  documents={jobDocuments}
                  onAddEvidence={() => {
                    close();
                    changeAppTab("preferences");
                    setResumeOpen(true);
                  }}
                />
              )}
              {coverBlocked && !resumeBlocked && (
                <CoverContextCard
                  documents={jobDocuments}
                  context={packet?.answers}
                  onSave={async ({ intent, perspective }) => {
                    const saved = await saveCoverContext({ intent, perspective });
                    if (saved)
                      setSelectedDocument("cover");
                    return saved;
                  }}
                />
              )}
              {activeDocument === "questions" && (
                <article className="document-card application-question-card">
                  <h3>Answer an application question</h3>
                  <ApplicationQuestionTool
                    answers={interviewAnswers}
                    onChange={changeInterviewAnswers}
                    job={docJob}
                    profile={profile}
                    refinements={refinements}
                  />
                </article>
              )}
              {jobDocuments
                .filter((doc) => doc.key === activeDocument)
                .map((doc) => (
                  <article
                    id={doc.key === "guide" ? "job-interview-guide" : undefined}
                    className="document-card"
                    key={doc.key}
                  >
                    <div className="kicker">
                      {doc.key === "resume"
                        ? "RÉSUMÉ"
                        : doc.key === "cover"
                          ? "COVER LETTER"
                          : "INTERVIEW GUIDE"}
                    </div>
                    <h3>{doc.title}</h3>
                    {doc.key !== "guide" && doc.review?.length > 0 && (
                      <div className="document-quality-note">
                        <div>
                          <b>Check these job requirements</b>
                          <ul>
                            {doc.review.map((item) => (
                              <li key={item}>{item}</li>
                            ))}
                          </ul>
                        </div>
                        <button
                          type="button"
                          className="btn outline small"
                          onClick={() => {
                            close();
                            changeAppTab("preferences");
                            setResumeOpen(true);
                          }}
                        >
                          Add experience
                        </button>
                      </div>
                    )}
                    <div className="document-actions document-actions-top">
                      <button
                        className="btn outline small"
                        disabled={
                          doc.readiness === "not_ready" ||
                          (doc.key === "resume" &&
                            !doc.sections.some(
                              (section) => section.heading !== "Name",
                            ))
                        }
                        onClick={() =>
                          downloadJobDocumentWord(
                            doc.title,
                            doc.key === "guide"
                              ? interviewDocumentSections(
                                  doc.sections,
                                  interviewAnswers,
                                  profile,
                                  refinements,
                                )
                              : doc.sections,
                            { kind: doc.key },
                          )
                        }
                      >
                        Download Word
                      </button>
                      <button
                        className="btn outline small"
                        disabled={
                          doc.readiness === "not_ready" ||
                          (doc.key === "resume" &&
                            !doc.sections.some(
                              (section) => section.heading !== "Name",
                            ))
                        }
                        onClick={async () => {
                          try {
                            await downloadJobDocumentPdf(
                              doc.title,
                              doc.key === "guide"
                                ? interviewDocumentSections(
                                    doc.sections,
                                    interviewAnswers,
                                    profile,
                                    refinements,
                                  )
                                : doc.sections,
                              { kind: doc.key },
                            );
                          } catch {
                            setDocumentStatus(
                              "Could not create the PDF. Try again.",
                            );
                          }
                        }}
                      >
                        Download PDF
                      </button>
                    </div>
                    {doc.key === "guide" ? (
                      <div className="document-editor">
                        {!doc.sections.some(
                          (section) =>
                            !(
                              doc.key === "resume" && section.heading === "Name"
                            ),
                        ) && doc.key === "resume" ? (
                          <div className="document-empty">
                            <p>Add résumé details to build this document.</p>
                            <button
                              className="btn outline small"
                              onClick={() => {
                                close();
                                changeAppTab("preferences");
                                setResumeOpen(true);
                              }}
                            >
                              Add résumé details
                            </button>
                          </div>
                        ) : (
                          doc.sections
                            .filter(
                              (section) =>
                                !(
                                  doc.key === "resume" &&
                                  section.heading === "Name"
                                ),
                            )
                            .map((section) => (
                              <section
                                className="document-section"
                                key={section.heading}
                              >
                                <h4>{section.heading}</h4>
                                {doc.key === "guide" && section.question ? (
                                  <>
                                    <ul className="guide-bullets">
                                      <li>
                                        <b>Question:</b> {section.question}
                                      </li>
                                      <li className="guide-child">
                                        <b>How to answer:</b> {section.guidance}
                                      </li>
                                      {section.profileFact && (
                                        <li className="guide-child">
                                          <b>Relevant experience:</b>{" "}
                                          {section.profileFact}
                                        </li>
                                      )}
                                    </ul>
                                    <label className="answer-field">
                                      <span>Your answer</span>
                                      {suggestedInterviewAnswer(
                                        section,
                                        profile,
                                        refinements,
                                      ).coaching && (
                                        <small className="answer-coaching">
                                          <b>To make this answer specific:</b>{" "}
                                          {
                                            suggestedInterviewAnswer(
                                              section,
                                              profile,
                                              refinements,
                                            ).coaching
                                          }
                                        </small>
                                      )}
                                      {suggestedInterviewAnswer(
                                        section,
                                        profile,
                                        refinements,
                                      ).answer && (
                                        <small className="answer-coaching">
                                          <b>Suggested outline:</b>{" "}
                                          {
                                            suggestedInterviewAnswer(
                                              section,
                                              profile,
                                              refinements,
                                            ).answer
                                          }
                                        </small>
                                      )}
                                      <textarea
                                        aria-label={
                                          "Your answer: " + section.question
                                        }
                                        value={
                                          interviewAnswers.edited_responses?.includes(
                                            section.id,
                                          )
                                            ? interviewAnswers.responses?.[
                                                section.id
                                              ] || ""
                                            : ""
                                        }
                                        onChange={(e) =>
                                          changeInterviewAnswers((v) => ({
                                            ...v,
                                            responses: {
                                              ...(v.responses || {}),
                                              [section.id]: e.target.value,
                                            },
                                            edited_responses: [
                                              ...new Set([
                                                ...(v.edited_responses || []),
                                                section.id,
                                              ]),
                                            ],
                                          }))
                                        }
                                      />
                                    </label>
                                  </>
                                ) : doc.key === "guide" ? (
                                  <DocumentSectionView section={section} />
                                ) : (
                                  <label className="document-edit-field">
                                    <span className="sr-only">
                                      {section.heading}
                                    </span>
                                    <textarea
                                      aria-label={section.heading}
                                      disabled={!packet}
                                      value={documentSectionText(section)}
                                      onChange={(e) =>
                                        editDocument(
                                          doc,
                                          section,
                                          e.target.value,
                                        )
                                      }
                                    />
                                  </label>
                                )}
                              </section>
                            ))
                        )}
                      </div>
                    ) : (
                      <div className="document-editor">
                        <DocumentEditorWorkspace
                          doc={doc}
                          onSectionChange={(section, next) =>
                            editDocument(doc, section, next)
                          }
                          onEditProfile={() => {
                            close();
                            changeAppTab("preferences");
                            setResumeOpen(true);
                          }}
                        />
                      </div>
                    )}
                    {doc.key === "guide" && (
                      <ApplicationQuestionTool
                        answers={interviewAnswers}
                        onChange={changeInterviewAnswers}
                        job={docJob}
                        profile={profile}
                        refinements={refinements}
                      />
                    )}
                    {documentStatus && (
                      <p className="document-save-note" role="status">
                        {documentStatus}
                      </p>
                    )}
                    {doc.key === "guide" && (
                      <GuidanceSources items={doc.guidance} />
                    )}
                  </article>
                ))}
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
function wizardInitialAnswers(profile) {
  const root = profile?.constraints_json || {},
    p = root.career_interests || {},
    hasSaved =
      Object.keys(p).length > 0 ||
      [
        "work_preferences",
        "schedule_pattern",
        "pay_preferences",
        "skills_strengths",
      ].some((k) => Object.hasOwn(root, k)),
    asList = (v) =>
      Array.isArray(v)
        ? v
        : String(v || "")
            .split(/[,;\n]+/)
            .map((x) => x.trim())
            .filter(Boolean);
  return {
    ...p,
    location: Array.isArray(p.location) ? p.location : [],
    location_text: p.location_notes || root.work_preferences,
    radius_miles: Number(p.radius_miles) || 25,
    schedule: Array.isArray(p.schedule)
      ? p.schedule
      : asList(p.schedule || root.schedule_pattern),
    pay: p.pay || root.pay_preferences || "",
    interests: Array.isArray(p.interests) ? p.interests : [],
    interests_text: p.interests_notes || "",
    strengths: Array.isArray(p.strengths) ? p.strengths : [],
    strengths_text: p.strengths_notes || root.skills_strengths || "",
    tasks_done: Array.isArray(p.tasks_done) ? p.tasks_done : [],
    tasks_try: Array.isArray(p.tasks_try) ? p.tasks_try : [],
    experience_text: p.experience_notes || "",
    experience_mode: root.product_settings?.experience_mode || "simple",
    setup_steps:
      root.product_settings?.setup_steps ||
      p.product_settings?.setup_steps ||
      {},
  };
}
function Wizard({ answers, setAnswers, close, finish, firstUse }) {
  const dialogRef = useRef(null),
    returnFocus = useRef(null);
  useEffect(() => {
    returnFocus.current = document.activeElement;
    return () => returnFocus.current?.focus?.();
  }, []);
  useDialogKeys(dialogRef, close);
  const [locationMessage, setLocationMessage] = useState("");
  const roles = [
    "Customer service & hospitality",
    "Office & coordination",
    "Technology & digital work",
    "Creative & communications",
    "Hands-on & field work",
    "Community & care",
    "Sales & business",
    "Still exploring",
  ];
  const modes = ["Remote", "Hybrid", "In person", "Open to any"];
  const schedules = [
    "Full time",
    "Part time",
    "Flexible hours",
    "Temporary or seasonal",
    "Open to options",
  ];
  const tasksDone = [
    "Helping customers",
    "Taking payments",
    "Preparing products or orders",
    "Restocking supplies",
    "Working during busy periods",
    "Helping teammates",
    "Using a register or software",
  ];
  const tasksTry = [
    "Customer support",
    "Office organization",
    "Scheduling",
    "Computer or tech support",
    "Creating content or design",
    "Hands-on tasks",
  ];
  const update = (key, value) => setAnswers((a) => ({ ...a, [key]: value }));
  const useDeviceLocation = () => {
    setLocationMessage("");
    if (!navigator.geolocation) {
      setLocationMessage(
        "Location lookup is not available in this browser. Enter a city or ZIP code instead.",
      );
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = Math.round(pos.coords.latitude * 10) / 10,
            lon = Math.round(pos.coords.longitude * 10) / 10;
          const r = await fetch(
              `https://geocoding.geo.census.gov/geocoder/locations/coordinates?x=${lon}&y=${lat}&benchmark=Public_AR_Current&format=json`,
            ),
            j = await r.json(),
            m = j?.result?.addressMatches?.[0];
          if (m) {
            const a = m.addressComponents;
            update(
              "location_text",
              [a.city, a.state, a.zip].filter(Boolean).join(", "),
            );
            setLocationMessage("Location added.");
          } else
            setLocationMessage(
              "We could not match that location. Enter a city or ZIP code instead.",
            );
        } catch {
          setLocationMessage(
            "Location lookup failed. Enter a city or ZIP code instead.",
          );
        }
      },
      (error) =>
        setLocationMessage(
          error.code === 1
            ? "Location access was not allowed. Enter a city or ZIP code instead."
            : "Location lookup failed. Enter a city or ZIP code instead.",
        ),
      { maximumAge: 60000, timeout: 10000 },
    );
  };
  const toggleMode = (value) =>
    setAnswers((a) => {
      const old = a.location || [];
      if (value === "Open to any")
        return { ...a, location: old.includes(value) ? [] : [value] };
      const next = old.filter((x) => x !== "Open to any");
      return { ...a, location: toggle(next, value) };
    });
  const toggleRole = (value) =>
    setAnswers((a) => {
      const old = a.interests || [];
      if (value === "Still exploring")
        return { ...a, interests: old.includes(value) ? [] : [value] };
      return {
        ...a,
        interests: toggle(
          old.filter((x) => x !== "Still exploring"),
          value,
        ),
      };
    });
  return (
    <div
      className="shade"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <section
        className="wizard setup-modal"
        ref={dialogRef}
        tabIndex="-1"
        role="dialog"
        aria-modal="true"
        aria-labelledby="setup-heading"
      >
        <div className="setup-header">
          <button className="x" onClick={close} aria-label="Close preferences">
            ×
          </button>
          <h1 id="setup-heading">Set preferences</h1>
          <p>
            {firstUse
              ? "Optional · You can change or skip any answer."
              : "Optional · Leave anything blank."}
          </p>
        </div>
        <div className="setup-scroll">
          <section className="setup-section">
            <header>
              <h2>Location</h2>
              <p>Start with where you would like to work.</p>
            </header>
            <LocationPicker
              value={answers.location_text || ""}
              onChange={(value) => update("location_text", value)}
            />
            <button
              type="button"
              className="setup-skip"
              onClick={() =>
                update("setup_steps", {
                  ...(answers.setup_steps || {}),
                  location: "skipped",
                })
              }
            >
              Skip location
            </button>
          </section>
          <section className="setup-section">
            <header>
              <h2>Work style</h2>
              <p>Choose all that suit you.</p>
            </header>
            <div className="setup-mode-grid">
              {modes.map((x) => (
                <button
                  type="button"
                  aria-pressed={(answers.location || []).includes(x)}
                  className={
                    (answers.location || []).includes(x) ? "chosen" : ""
                  }
                  onClick={() => toggleMode(x)}
                >
                  {x}
                </button>
              ))}
            </div>
            {!(answers.location || []).includes("Remote") && (
              <label className="wizard-radius">
                How far are you willing to travel?{" "}
                <select
                  value={answers.radius_miles || 25}
                  onChange={(e) =>
                    update("radius_miles", Number(e.target.value))
                  }
                >
                  <option value={10}>10 miles</option>
                  <option value={25}>25 miles</option>
                  <option value={50}>50 miles</option>
                  <option value={100}>100 miles</option>
                </select>
              </label>
            )}
            <div className="setup-fields">
              <label>
                Minimum pay <span>Optional</span>
                <input
                  value={answers.pay || ""}
                  onChange={(e) => update("pay", e.target.value)}
                  placeholder="For example, $20 per hour"
                />
              </label>
            </div>
            <div className="setup-group">
              <b className="setup-label">Schedule</b>
              <div className="setup-schedule-grid">
                {schedules.map((x) => (
                  <button
                    type="button"
                    aria-pressed={(answers.schedule || []).includes(x)}
                    className={
                      (answers.schedule || []).includes(x) ? "chosen" : ""
                    }
                    onClick={() =>
                      update("schedule", toggle(answers.schedule || [], x))
                    }
                  >
                    {x}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              className="setup-skip"
              onClick={() =>
                update("setup_steps", {
                  ...(answers.setup_steps || {}),
                  work_style: "skipped",
                })
              }
            >
              Skip work style
            </button>
          </section>
          <section className="setup-section">
            <header>
              <h2>Mode</h2>
              <p>
                Simple and Advanced change the detail shown, not your job
                matches.
              </p>
            </header>
            <div className="setup-mode-grid">
              <button
                type="button"
                aria-pressed={
                  (answers.experience_mode || "simple") === "simple"
                }
                className={
                  (answers.experience_mode || "simple") === "simple"
                    ? "chosen"
                    : ""
                }
                onClick={() => update("experience_mode", "simple")}
              >
                Simple
              </button>
              <button
                type="button"
                aria-pressed={answers.experience_mode === "advanced"}
                className={
                  answers.experience_mode === "advanced" ? "chosen" : ""
                }
                onClick={() => update("experience_mode", "advanced")}
              >
                Advanced
              </button>
            </div>
          </section>
          <section className="setup-section">
            <header>
              <h2>Work interests</h2>
              <p>Choose any areas you would consider.</p>
            </header>
            <div className="setup-role-grid">
              {roles.map((x) => (
                <button
                  type="button"
                  aria-pressed={(answers.interests || []).includes(x)}
                  className={
                    (answers.interests || []).includes(x) ? "chosen" : ""
                  }
                  onClick={() => toggleRole(x)}
                >
                  {x}
                  <span>
                    {(answers.interests || []).includes(x) ? "✓" : "+"}
                  </span>
                </button>
              ))}
            </div>
            <label className="setup-other">
              Other role areas <span>Optional</span>
              <input
                value={answers.interests_text || ""}
                onChange={(e) => update("interests_text", e.target.value)}
                placeholder="Add your own"
              />
            </label>
            <button
              type="button"
              className="setup-skip"
              onClick={() =>
                update("setup_steps", {
                  ...(answers.setup_steps || {}),
                  interests: "skipped",
                })
              }
            >
              Skip job interests
            </button>
          </section>
          <details className="setup-advanced">
            <summary>
              <span>
                <b>Tasks and strengths</b>
                <small>Optional</small>
              </span>
              <span className="advanced-chevron">⌄</span>
            </summary>
            <div className="setup-advanced-content">
              <p>Use these to make matches more specific.</p>
              <div className="task-columns">
                <ChoiceGroup
                  title="Tasks you have done"
                  hint="Work, school, projects, or activities"
                  options={tasksDone}
                  selected={answers.tasks_done || []}
                  onToggle={(v) =>
                    update("tasks_done", toggle(answers.tasks_done || [], v))
                  }
                />
                <ChoiceGroup
                  title="Tasks you would like to try"
                  hint="Choose any that sound interesting"
                  options={tasksTry}
                  selected={answers.tasks_try || []}
                  onToggle={(v) =>
                    update("tasks_try", toggle(answers.tasks_try || [], v))
                  }
                />
              </div>
              <div className="setup-fields">
                <label>
                  Skills or strengths <span>Optional</span>
                  <input
                    value={answers.strengths_text || ""}
                    onChange={(e) => update("strengths_text", e.target.value)}
                    placeholder="Add skills, tools, or examples"
                  />
                </label>
                <label>
                  Other tasks or activities <span>Optional</span>
                  <input
                    value={answers.experience_text || ""}
                    onChange={(e) => update("experience_text", e.target.value)}
                    placeholder="Add another task"
                  />
                </label>
              </div>
            </div>
          </details>
        </div>
        <div className="setup-footer">
          <button className="text-btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" onClick={finish}>
            Save preferences
          </button>
        </div>
      </section>
    </div>
  );
}
function ChoiceGroup({ title, hint, options, selected, onToggle }) {
  return (
    <section className="options-box">
      <div className="box-label">{title}</div>
      <small className="choice-hint">{hint}</small>
      <div className="options">
        {options.map((o) => (
          <button
            type="button"
            key={o}
            aria-pressed={selected.includes(o)}
            className={selected.includes(o) ? "chosen" : ""}
            onClick={() => onToggle(o)}
          >
            {o}
            <span>{selected.includes(o) ? "✓" : "+"}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
function Central({ profiles, onProfile }) {
  return (
    <>
      <PageTitle title="All profiles" />
      <div className="central-grid">
        {profiles.map((p) => (
          <article className="profile-card">
            <h2>{p.display_name}</h2>
            <button className="btn outline" onClick={() => onProfile(p)}>
              {(p.profile_key || p.display_name || "").toLowerCase() === "primary"
                ? "Open"
                : "Open Good Work"}
            </button>
          </article>
        ))}
      </div>
      <a
        className="source"
        href="https://goodwork.goodwork-maintainer.chatgpt.site"
        target="_blank"
        rel="noreferrer"
      >
        Good Work Site
      </a>
    </>
  );
}
function ProfileSetup({ onOpen, flash }) {
  const [name, setName] = useState(""),
    [email, setEmail] = useState(""),
    [location, setLocation] = useState(""),
    [invites, setInvites] = useState([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function refresh() {
    const { data, error } = await supabase.rpc(
      "good_work_list_profile_invites",
    );
    if (error) setError("Profile invitations could not load. Retry.");
    else {
      setInvites(data || []);
      setError("");
    }
  }
  useEffect(() => {
    refresh();
  }, []);
  async function create(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { data, error } = await supabase.rpc(
      "good_work_create_profile_invite",
      { p_display_name: name, p_email: email, p_location: location },
    );
    if (error) {
      setError(error.message || "Could not create this profile.");
      setBusy(false);
      return;
    }
    setName("");
    setEmail("");
    setLocation("");
    await refresh();
    setBusy(false);
    flash("Profile is ready. No email was sent.");
    onOpen(data.profile_key);
  }
  return (
    <>
      <PageTitle
        eyebrow="OWNER SETUP"
        title="People"
        text="Create a private workspace for someone you are helping."
      />
      <form className="job-form profile-create" onSubmit={create}>
        <div className="kicker">NEW PROFILE</div>
        <div className="form-grid">
          <label>
            Person’s name
            <input
              autoComplete="name"
              required
              minLength="2"
              maxLength="120"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            Email for sign-in
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="span2">
            City, state, or ZIP
            <input
              required
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Pittsburgh, PA"
            />
          </label>
        </div>
        <p className="fineprint">
          This creates private profile access. It does not send an email. The
          person signs in with this email address.
        </p>
        {error && <p role="alert">{error}</p>}
        <button className="btn primary" disabled={busy}>
          {busy ? "Creating…" : "Create profile"}
        </button>
      </form>
      <section className="settings-section">
        <header>
          <h2>Profile access</h2>
          <p>Invitations expire after 14 days.</p>
        </header>
        <div className="invite-list">
          {invites.map((item) => (
            <article className="invite-row" key={item.profile_id}>
              <div>
                <b>{item.display_name}</b>
                <small>{item.invite_email}</small>
              </div>
              <span>
                {item.claimed_at
                  ? "Sign-in started"
                  : Date.parse(item.expires_at) > Date.now()
                    ? "Waiting for sign-in"
                    : "Expired"}
              </span>
            </article>
          ))}
          {!invites.length && <p>No profiles have been added.</p>}
        </div>
      </section>
    </>
  );
}
function Review({ data, refresh, profile, flash }) {
  const initial = () => ({
      title: "",
      employer: "",
      url: "",
      location: "",
      pay: "",
      snapshot: "",
      evidence: [""],
      risks: [""],
      score: 70,
    }),
    [job, setJob] = useState(initial),
    [view, setView] = useState("listings"),
    [accounts, setAccounts] = useState([]),
    [accountBusy, setAccountBusy] = useState(false),
    [accountError, setAccountError] = useState(""),
    [accountQuery, setAccountQuery] = useState(""),
    [accountFilter, setAccountFilter] = useState("all"),
    [removeTarget, setRemoveTarget] = useState(null),
    [removeEmail, setRemoveEmail] = useState(""),
    [manageError, setManageError] = useState(""),
    [manageBusy, setManageBusy] = useState(false);
  async function loadAccounts() {
    setAccountBusy(true);
    setAccountError("");
    try {
      const { data: rows, error } = await retryRead(() =>
        supabase.rpc("good_work_owner_account_activity"),
      );
      if (error) {
        setAccountError("People could not load. Try again.");
        return;
      }
      const { data: engagement, error: engagementError } = await retryRead(() =>
        supabase.rpc("good_work_owner_engagement"),
      );
      const byKey = new Map(
        (Array.isArray(engagement) ? engagement : []).map((item) => [
          item.profile_key,
          item,
        ]),
      );
      setAccounts(
        (Array.isArray(rows) ? rows : [])
          .map((account) => {
            const linked = String(account.profile_key || "")
              .split(",")
              .map((key) => byKey.get(key.trim()))
              .filter(Boolean);
            const latest = (key) =>
              linked
                .map((item) => item[key])
                .filter(Boolean)
                .sort((a, b) => Date.parse(b) - Date.parse(a))[0] || null;
            return {
              ...account,
              last_activity_at: latest("last_activity_at"),
              last_search_at: latest("last_search_at"),
              last_document_at: latest("last_document_at"),
              email_enabled: linked.some((item) => item.email_enabled),
              error_attention:
                linked.map((item) => item.error_attention).find(Boolean) ||
                null,
              activity_unavailable: Boolean(engagementError),
            };
          })
          .sort(
            (a, b) =>
              Date.parse(b.last_sign_in_at || 0) -
                Date.parse(a.last_sign_in_at || 0) ||
              Date.parse(b.account_created_at || 0) -
                Date.parse(a.account_created_at || 0),
          ),
      );
    } catch {
      setAccountError(
        "People could not load. Check your connection and try again.",
      );
    } finally {
      setAccountBusy(false);
    }
  }
  async function setAccountAccess(account, action) {
    setManageError("");
    const { error } = await supabase.rpc("good_work_owner_set_account_access", {
      p_user_id: account.auth_user_id,
      p_action: action,
    });
    if (error) {
      setManageError("Could not update access. Try again.");
      return;
    }
    flash(
      action === "pause"
        ? "Good Work access paused."
        : "Good Work access restored.",
    );
    await loadAccounts();
  }
  async function removeAccount(account) {
    setManageError("");
    const { error } = await supabase.rpc("good_work_owner_remove_account", {
      p_user_id: account.auth_user_id,
      p_confirmation_email: removeEmail.trim(),
    });
    if (error) {
      setManageError(
        error.message?.includes("confirm removal")
          ? "Enter the account email exactly as shown."
          : "Could not remove the Good Work data. Try again.",
      );
      return;
    }
    setRemoveTarget(null);
    setRemoveEmail("");
    flash(
      "Good Work profile and saved information removed. Sign-in remains available for other services.",
    );
    await loadAccounts();
  }
  function changeRow(key, index, value) {
    setJob((current) => ({
      ...current,
      [key]: current[key].map((item, i) => (i === index ? value : item)),
    }));
  }
  function addRow(key) {
    setJob((current) => ({ ...current, [key]: [...current[key], ""] }));
  }
  function removeRow(key, index) {
    setJob((current) => ({
      ...current,
      [key]: current[key].filter((_, i) => i !== index),
    }));
  }
  async function add(e) {
    e.preventDefault();
    let canonical;
    try {
      canonical = new URL(job.url).toString();
    } catch {
      flash("Enter a valid job posting URL.");
      return;
    }
    if (!canonical.startsWith("https://")) {
      flash("Use the employer’s public job posting.");
      return;
    }
    const args = {
      p_job_id: null,
      p_canonical_url: canonical,
      p_title: job.title,
      p_employer: job.employer,
      p_location_text: job.location,
      p_compensation_text: job.pay,
      p_source_type: "official_employer",
      p_source_url: canonical,
      p_source_snapshot: job.snapshot,
      p_published_at: null,
      p_checked_at: new Date().toISOString(),
      p_closed_at: null,
      p_compliance_status: "public_authorized",
    };
    const { data: d, error } = await supabase.rpc(
      "good_work_admin_save_job",
      args,
    );
    if (error) {
      flash("Could not save the listing. Try again.");
      return;
    }
    const id = d.job_id;
    const { error: se } = await supabase.rpc("good_work_admin_save_score", {
      p_profile_id: profile.profile_id || profile.id,
      p_job_id: id,
      p_eligibility_score: job.score,
      p_fit_score: job.score,
      p_appeal_score: job.score,
      p_total_score: job.score,
      p_evidence: job.evidence.map((x) => x.trim()).filter(Boolean),
      p_risks: job.risks.map((x) => x.trim()).filter(Boolean),
    });
    if (se) flash("Could not save the fit details. Try again.");
    else {
      flash("Listing saved.");
      setJob(initial());
      refresh();
    }
  }
  if (view === "activity") {
    const summary = accountSummary(accounts),
      visibleAccounts = filterAccounts(accounts, accountQuery, accountFilter),
      filters = [
        ["all", "All"],
        ["needs-setup", "Needs setup"],
        ["never-signed-in", "Never signed in"],
        ["complete", "Complete"],
        ["steps-skipped", "Skipped steps"],
        ["paused", "Paused"],
        ["removed", "Removed"],
      ],
      stepLabels = {
        location: "Location",
        work_style: "Work style",
        interests: "Job interests",
        resume: "Résumé",
      };
    return (
      <>
        <PageTitle
          eyebrow="OWNER CONSOLE"
          title="People"
          right={
            <>
              <button
                className="btn outline small"
                onClick={() => setView("listings")}
              >
                Back to listings
              </button>
              <button
                className="btn outline small"
                disabled={accountBusy}
                onClick={loadAccounts}
              >
                Refresh
              </button>
            </>
          }
        />
        {accountBusy ? (
          <p>Loading accounts…</p>
        ) : accountError ? (
          <div className="account-dashboard-error" role="alert">
            {accountError}
            <button className="btn outline small" onClick={loadAccounts}>
              Try again
            </button>
          </div>
        ) : (
          <>
            <div className="account-summary-grid" aria-label="Account summary">
              {[
                ["Good Work accounts", summary.total, "all"],
                ["Setup complete", summary.complete, "complete"],
                [
                  "Needs setup",
                  summary.inProgress +
                    summary.needsProfile +
                    summary.stepsSkipped,
                  "needs-setup",
                ],
                ["Access paused", summary.paused, "paused"],
              ].map(([label, count, key]) => (
                <button
                  type="button"
                  key={label}
                  className={
                    "account-summary-tile" +
                    (accountFilter === key ? " selected" : "")
                  }
                  aria-pressed={accountFilter === key}
                  onClick={() => setAccountFilter(key)}
                >
                  <span>{label}</span>
                  <b>{count}</b>
                </button>
              ))}
            </div>
            <div className="account-list-tools">
              <label className="account-search">
                <span className="sr-only">Search by name or email</span>
                <input
                  type="search"
                  value={accountQuery}
                  onChange={(e) => setAccountQuery(e.target.value)}
                  placeholder="Search name or email"
                />
              </label>
              <div
                className="account-filter-list"
                role="group"
                aria-label="Filter accounts"
              >
                {filters.map(([key, label]) => (
                  <button
                    type="button"
                    key={key}
                    className={accountFilter === key ? "selected" : ""}
                    aria-pressed={accountFilter === key}
                    onClick={() => setAccountFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {manageError && (
              <p role="alert" className="account-dashboard-error">
                {manageError}
              </p>
            )}
            {visibleAccounts.length ? (
              <div className="account-activity-list" aria-live="polite">
                {visibleAccounts.map((a, i) => {
                  const status = accountStatus(a),
                    steps = a.setup_steps || {},
                    labels = {
                      complete: "Complete",
                      paused: "Paused",
                      removed: "Removed",
                      "steps-skipped": "Steps skipped",
                      "in-progress": "Needs setup",
                      "setup-pending": "Signed in, setup not started",
                      "not-started": "Not signed in",
                    },
                    percent = Number(a.setup_percent) || 0;
                  return (
                    <article
                      className="account-activity-card"
                      key={a.auth_user_id || a.account_email || i}
                    >
                      <h2>
                        {a.display_name ||
                          a.account_email ||
                          "Good Work account"}
                      </h2>
                      {a.display_name && (
                        <p>
                          <b>Email</b>
                          <span>{a.account_email || "Unavailable"}</span>
                        </p>
                      )}
                      <p>
                        <b>Last sign-in</b>
                        <span>
                          {a.last_sign_in_at
                            ? new Date(a.last_sign_in_at).toLocaleString()
                            : "Never"}
                        </span>
                      </p>
                      <p>
                        <b>Last activity</b>
                        <span>
                          {a.last_activity_at
                            ? new Date(a.last_activity_at).toLocaleString()
                            : "Not recorded"}
                        </span>
                      </p>
                      <p>
                        <b>Last search</b>
                        <span>
                          {a.last_search_at
                            ? new Date(a.last_search_at).toLocaleString()
                            : "Not recorded"}
                        </span>
                      </p>
                      <p>
                        <b>Last document activity</b>
                        <span>
                          {a.last_document_at
                            ? new Date(a.last_document_at).toLocaleString()
                            : "Not recorded"}
                        </span>
                      </p>
                      <p>
                        <b>Daily email</b>
                        <span>{a.email_enabled ? "On" : "Off"}</span>
                      </p>
                      {a.error_attention && (
                        <p role="alert">
                          <b>Needs attention</b>
                          <span>{a.error_attention}</span>
                        </p>
                      )}
                      {a.activity_unavailable && (
                        <p role="alert">Activity details could not load.</p>
                      )}
                      <p>
                        <b>Joined</b>
                        <span>
                          {a.account_created_at
                            ? new Date(
                                a.account_created_at,
                              ).toLocaleDateString()
                            : "Unknown"}
                        </span>
                      </p>
                      <p>
                        <b>Profile</b>
                        <span>{a.display_name || "No profile yet"}</span>
                      </p>
                      <p>
                        <b>Access</b>
                        <span className={"account-status " + status}>
                          {labels[status] || "Needs setup"}
                        </span>
                      </p>
                      <section
                        className="account-progress"
                        aria-label="Setup steps"
                      >
                        <div className="account-progress-head">
                          <b>{percent}% complete</b>
                          <span>
                            {Number(a.completed_steps) || 0} of{" "}
                            {Number(a.total_steps) || 4} complete
                            {Number(a.skipped_steps)
                              ? ` · ${a.skipped_steps} skipped`
                              : ""}
                          </span>
                        </div>
                        <div
                          className="setup-progress-track"
                          role="progressbar"
                          aria-label="Account setup completed"
                          aria-valuemin="0"
                          aria-valuemax="100"
                          aria-valuenow={percent}
                        >
                          <span style={{ width: `${percent}%` }} />
                        </div>
                        <ul className="account-progress-list">
                          {Object.entries(stepLabels).map(([key, label]) => {
                            const value = steps[key] || "remaining";
                            return (
                              <li
                                className={value === "skipped" ? "skipped" : ""}
                                key={key}
                              >
                                <span>{label}</span>
                                <span>
                                  {value === "complete"
                                    ? "Done"
                                    : value === "skipped"
                                      ? "Skipped"
                                      : "Not done"}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                      <details className="account-management">
                        <summary>Manage account</summary>
                        <div className="account-management-actions">
                          {status === "paused" ? (
                            <button
                              className="btn outline small"
                              onClick={() => setAccountAccess(a, "restore")}
                            >
                              Restore Good Work access
                            </button>
                          ) : (
                            status !== "removed" && (
                              <button
                                className="btn outline small"
                                onClick={() => setAccountAccess(a, "pause")}
                              >
                                Pause Good Work access
                              </button>
                            )
                          )}
                          {status !== "removed" && (
                            <button
                              className="btn outline small account-remove"
                              onClick={() => {
                                setRemoveTarget(
                                  removeTarget === a.auth_user_id
                                    ? null
                                    : a.auth_user_id,
                                );
                                setRemoveEmail("");
                                setManageError("");
                              }}
                            >
                              Remove Good Work data
                            </button>
                          )}
                        </div>
                        <p className="account-remove-copy">
                          Removing a profile clears its résumé, preferences,
                          saved jobs, notes, and documents from Good Work. The
                          shared sign-in stays available for other services.
                        </p>
                        {removeTarget === a.auth_user_id && (
                          <div className="account-remove-confirm">
                            <b>Confirm removal</b>
                            <p>
                              This permanently erases the Good Work profile and
                              saved information. Type the account email to
                              continue.
                            </p>
                            <label>
                              Account email
                              <input
                                type="email"
                                value={removeEmail}
                                onChange={(e) => setRemoveEmail(e.target.value)}
                                autoComplete="off"
                              />
                            </label>
                            <div className="account-management-actions">
                              <button
                                className="btn outline small"
                                onClick={() => {
                                  setRemoveTarget(null);
                                  setRemoveEmail("");
                                }}
                              >
                                Cancel
                              </button>
                              <button
                                className="btn small account-remove"
                                disabled={
                                  manageBusy ||
                                  removeEmail.trim().toLowerCase() !==
                                    (a.account_email || "").toLowerCase()
                                }
                                onClick={() => {
                                  setManageBusy(true);
                                  void removeAccount(a).finally(() =>
                                    setManageBusy(false),
                                  );
                                }}
                              >
                                {manageBusy
                                  ? "Removing…"
                                  : "Erase Good Work data"}
                              </button>
                            </div>
                          </div>
                        )}
                        {status === "removed" && (
                          <p className="account-remove-copy">
                            Good Work data has been removed. Their sign-in
                            remains available for other services.
                          </p>
                        )}
                      </details>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="account-empty">
                <p>
                  {accountQuery
                    ? "No accounts match your search."
                    : "No accounts in this group."}
                </p>
                {(accountQuery || accountFilter !== "all") && (
                  <button
                    className="btn outline small"
                    onClick={() => {
                      setAccountQuery("");
                      setAccountFilter("all");
                    }}
                  >
                    Show everyone
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </>
    );
  }
  return (
    <>
      <PageTitle
        eyebrow="OWNER CONSOLE"
        title="Job listings"
        text="Add public listings, record evidence, and review matches before they appear in the selected profile’s workspace."
      />
      <div className="owner-console-actions">
        <button
          type="button"
          className="btn outline small"
          onClick={() => {
            setView("activity");
            void loadAccounts();
          }}
        >
          People
        </button>
      </div>
      <form className="job-form" onSubmit={add}>
        <div className="kicker">ADD LISTING</div>
        <div className="form-grid">
          <label>
            Job title
            <input
              required
              value={job.title}
              onChange={(e) => setJob({ ...job, title: e.target.value })}
            />
          </label>
          <label>
            Employer
            <input
              required
              value={job.employer}
              onChange={(e) => setJob({ ...job, employer: e.target.value })}
            />
          </label>
          <label>
            Posting URL
            <input
              required
              type="url"
              placeholder="https://…"
              value={job.url}
              onChange={(e) => setJob({ ...job, url: e.target.value })}
            />
          </label>
          <label>
            Location / work style
            <input
              value={job.location}
              onChange={(e) => setJob({ ...job, location: e.target.value })}
            />
          </label>
          <label>
            Compensation
            <input
              value={job.pay}
              onChange={(e) => setJob({ ...job, pay: e.target.value })}
            />
          </label>
          <label>
            Posting notes
            <input
              value={job.snapshot}
              onChange={(e) => setJob({ ...job, snapshot: e.target.value })}
            />
          </label>
          <div className="span2 review-answer-group">
            <b>What is one fact that makes this a potential match?</b>
            {job.evidence.map((value, index) => (
              <div className="review-answer-row" key={"e" + index}>
                <input
                  aria-label={"Match fact " + (index + 1)}
                  required
                  value={value}
                  onChange={(e) => changeRow("evidence", index, e.target.value)}
                  placeholder="One specific connection to the selected profile’s background"
                />
                {job.evidence.length > 1 && (
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => removeRow("evidence", index)}
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              className="text-btn add-answer"
              onClick={() => addRow("evidence")}
            >
              + Add another match fact
            </button>
          </div>
          <div className="span2 review-answer-group">
            <b>What is one detail the person should confirm?</b>
            {job.risks.map((value, index) => (
              <div className="review-answer-row" key={"r" + index}>
                <input
                  aria-label={"Detail to confirm " + (index + 1)}
                  value={value}
                  onChange={(e) => changeRow("risks", index, e.target.value)}
                  placeholder="For example: confirm the schedule"
                />
                {job.risks.length > 1 && (
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => removeRow("risks", index)}
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              className="text-btn add-answer"
              onClick={() => addRow("risks")}
            >
              + Add a detail to confirm
            </button>
          </div>
          <label>
            Fit score (0–100)
            <input
              type="number"
              min="0"
              max="100"
              value={job.score}
              onChange={(e) =>
                setJob({ ...job, score: Number(e.target.value) })
              }
            />
          </label>
        </div>
        <button className="btn primary">Save reviewed listing</button>
        <p className="fineprint">
          Public employer listings only. No applications are sent.
        </p>
      </form>
      <div className="kicker list-kicker">
        LISTINGS ({data.jobs?.length || 0})
      </div>
      <div className="admin-jobs">
        {(data.jobs || []).map((j) => (
          <div>
            <b>{cleanJobTitle(j.title)}</b>
            <span>{j.employer}</span>
            <small>
              {j.location_text} · {j.compensation_text}
            </small>
          </div>
        ))}
      </div>
    </>
  );
}
function toggle(arr = [], v) {
  return arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v];
}
createRoot(document.getElementById("root")).render(<App />);
