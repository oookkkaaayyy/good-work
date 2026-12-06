const clean = (value) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
const key = (value) =>
  clean(value)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const words = (value) =>
  key(value)
    .split(" ")
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word));
const unique = (values) => [
  ...new Map(
    values.map((value) => [key(value), clean(value)]).filter(([id]) => id),
  ).values(),
];
const sentence = (value) => {
  const text = clean(value)
    .replace(/^[•●▪◦*\-–]\s*/, "")
    .replace(/[.;:,\s]+$/, "");
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}.` : "";
};
const lowerFirst = (value) =>
  value ? `${value.charAt(0).toLowerCase()}${value.slice(1)}` : "";

const STOP_WORDS = new Set([
  "about",
  "across",
  "also",
  "among",
  "and",
  "are",
  "based",
  "business",
  "candidate",
  "company",
  "demonstrate",
  "develop",
  "developed",
  "direct",
  "directly",
  "effective",
  "ensure",
  "excellent",
  "experience",
  "for",
  "from",
  "have",
  "including",
  "individual",
  "lead",
  "leading",
  "leadership",
  "looking",
  "manage",
  "managed",
  "management",
  "multiple",
  "other",
  "position",
  "professional",
  "provide",
  "required",
  "responsible",
  "role",
  "strong",
  "success",
  "team",
  "teams",
  "that",
  "the",
  "their",
  "these",
  "this",
  "through",
  "using",
  "was",
  "were",
  "with",
  "work",
  "working",
  "years",
  "you",
  "your",
]);

const FAMILIES = [
  {
    id: "operations",
    label: "multi-site operations and consistent standards",
    terms:
      /\b(?:operat\w*|multi[- ]site|clinic|campus|location|standard\w*|workflow|procedure|playbook|accountab|quality)\b/i,
  },
  {
    id: "people",
    label: "manager development and team leadership",
    terms:
      /manager|coach|mentor|lead(?:er|ing)?|staff|develop.{0,20}(?:staff|team|leader)|supervis|training|hiring|performance manage/i,
  },
  {
    id: "metrics",
    label: "operating metrics, analysis, and reporting",
    terms:
      /metric|dashboard|kpi|data|measure|analysis|report|projection|forecast/i,
  },
  {
    id: "finance",
    label: "budgets and financial stewardship",
    terms: /budget|financial|finance|p&l|profit|loss|payroll|funding|grant/i,
  },
  {
    id: "launch",
    label: "launches, growth, and implementation",
    terms:
      /launch|open(?:ing)?|start[- ]up|expan|growth|implement|rollout|scale|replicat/i,
  },
  {
    id: "compliance",
    label: "compliance and audit readiness",
    terms:
      /compliance|regulat|audit|licens|credential|personnel record|policy/i,
  },
  {
    id: "stakeholders",
    label: "client and stakeholder relationships",
    terms:
      /client|customer|patient|family|stakeholder|partner|authorizer|community|retention|satisfaction/i,
  },
  {
    id: "service",
    label: "service delivery and coordination",
    terms: /service|schedule|coordinat|appointment|case|intake|support/i,
  },
  {
    id: "technical",
    label: "technical systems and tools",
    terms:
      /software|system|platform|technical|automation|database|sql|engineering|developer|code|typescript|javascript|github|deployment|testing|api|backend|agentic|artificial intelligence|\bai\b|microsoft 365|excel|google workspace/i,
  },
];

const DOMAIN_FAMILIES = [
  [
    "healthcare",
    /healthcare|clinical|clinic|patient|hospital|medical|medicare|pace\b|nursing|\brn\b/i,
  ],
  ["education", /education|school|student|teacher|curriculum|charter|campus/i],
  ["service", /retail|hospitality|restaurant|customer service|guest/i],
  [
    "technical",
    /software|engineering|developer|database|sql|technical|typescript|javascript|github|testing|deployment|backend|agentic|artificial intelligence|\bai\b/i,
  ],
  [
    "administrative",
    /administrative|office|records|scheduling|reception|coordinator/i,
  ],
];

const REQUIRED =
  /\b(required|must|need to|minimum|at least|license|licensed|certification|degree|bachelor|master|\d+\+? years)\b/i;
const PREFERRED = /\b(preferred|ideally|nice to have|bonus)\b/i;
const RESPONSIBILITY =
  /\b(responsibilit(?:y|ies)|duties|lead|manage|oversee|own|develop|build|maintain|support|coordinate|ensure|drive|implement|direct|improve|create|prepare|monitor|deliver|partner|run|set|hire|coach|conduct|serve|establish|launch|analyze|report)\b/i;
const HIGH_CONSEQUENCE =
  /\b(licensed|license|registered nurse|\brn\b|physician|attorney|security clearance|bachelor(?:'s)? degree required|master(?:'s)? degree required|\d+\+? years|healthcare operations leadership|clinical operations leadership)\b/i;
const ACTION =
  /^(?:I\s+)?(?:achieved|administered|analyzed|authored|build|built|coach|coached|conducted|coordinate|coordinated|create|created|deliver|delivered|develop|developed|direct|directed|establish|established|expand|expanded|facilitate|facilitated|grew|helped|implement|implemented|improve|improved|increase|increased|launch|launched|lead|led|maintain|maintained|manage|managed|mentor|mentored|monitor|monitored|negotiate|negotiated|open|opened|operate|operated|organize|organized|oversee|oversaw|partner|partnered|plan|planned|prepare|prepared|process|processed|provide|provided|reduce|reduced|report|reported|research|researched|resolve|resolved|review|reviewed|schedule|scheduled|screened|secure|secured|serve|served|streamline|streamlined|support|supported|supervise|supervised|teach|taught|track|tracked|train|trained|write|wrote)\b/i;
const CLINICAL_PRACTICE =
  /\b(?:nurs(?:e|ing)|clinical decision|assessment|diagnos|care management|care plan|nursing protocol|triage|prescri(?:be|bing))\b/i;

function detectFamilies(value) {
  return FAMILIES.filter((family) => family.terms.test(value)).map(
    (family) => family.id,
  );
}

function detectDomains(value) {
  return DOMAIN_FAMILIES.filter(([, pattern]) => pattern.test(value)).map(
    ([domain]) => domain,
  );
}

function metrics(value) {
  return unique(
    clean(value).match(
      /\$\s?\d[\d,.]*(?:\s?(?:million|billion|m|k))?|\b\d+(?:\.\d+)?%|\b(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:sites?|schools?|clinics?|locations?|staff|employees?|students?|clients?|projects?|programs?|authorizers?|years?)\b/gi,
    ) || [],
  );
}

function tools(value) {
  return unique(
    clean(value).match(
      /\b(?:Salesforce|Workday|Excel|Google (?:Sheets|Workspace)|Microsoft 365|Supabase|SQL|Tableau|Power BI|Asana|Slack|Canvas|Cricut|GitHub)\b/gi,
    ) || [],
  );
}

export function createCandidateEvidenceModel(input = {}) {
  const roles = (input.roles || [])
    .map((role, roleIndex) => ({
      id: role.id || `role-${roleIndex + 1}`,
      title: clean(role.title),
      employer: clean(role.employer),
      location: clean(role.location),
      dates: clean(role.dates),
      source: role.source || "resume.experience",
      confidence:
        role.title && role.employer ? "verified-import" : "needs-confirmation",
      blocks: Array.isArray(role.blocks)
        ? role.blocks
            .map((block) => ({ type: block.type, text: clean(block.text) }))
            .filter((block) => block.text)
        : [],
      claims: (role.claims || [])
        .map((claim, claimIndex) => {
          const text = sentence(typeof claim === "string" ? claim : claim.text);
          return {
            id: `${role.id || `role-${roleIndex + 1}`}-claim-${claimIndex + 1}`,
            text,
            action: ACTION.test(text)
              ? text.match(ACTION)?.[0].replace(/^I\s+/i, "") || ""
              : "",
            result:
              /\b(achieved|grew|improved|increased|reduced|secured|expanded|launched|streamlined)\b/i.test(
                text,
              ) || metrics(text).length
                ? text
                : "",
            metrics: metrics(text),
            tools: tools(text),
            domains: detectDomains(`${role.title} ${role.employer} ${text}`),
            families: detectFamilies(text),
            source:
              typeof claim === "object" && claim.source
                ? claim.source
                : `${role.source || "resume.experience"}.claims[${claimIndex}]`,
            confidence:
              typeof claim === "object" && claim.confidence
                ? claim.confidence
                : "verified-import",
          };
        })
        .filter((claim) => claim.text),
    }))
    .filter((role) => role.title || role.employer || role.claims.length);
  const standalone = (input.standaloneFacts || [])
    .map((fact, index) => ({
      id: `fact-${index + 1}`,
      text: sentence(typeof fact === "string" ? fact : fact.text),
      source:
        typeof fact === "object" && fact.source
          ? fact.source
          : `candidate.fact[${index}]`,
      confidence:
        typeof fact === "object" && fact.confidence
          ? fact.confidence
          : "user-statement",
      families: detectFamilies(typeof fact === "string" ? fact : fact.text),
      domains: detectDomains(typeof fact === "string" ? fact : fact.text),
      metrics: metrics(typeof fact === "string" ? fact : fact.text),
      tools: tools(typeof fact === "string" ? fact : fact.text),
    }))
    .filter((fact) => fact.text);
  return {
    schema_version: 1,
    identity: {
      name: clean(input.name),
      contact: clean(input.contact),
      headline: clean(input.headline),
    },
    application_intent: clean(input.applicationIntent),
    application_perspective: clean(input.applicationPerspective),
    roles,
    standalone_facts: standalone,
    education: (input.education || [])
      .map((item, index) => ({
        id: `education-${index + 1}`,
        text: sentence(typeof item === "string" ? item : item.text),
        source:
          typeof item === "object" && item.source
            ? item.source
            : `resume.education[${index}]`,
        confidence: "verified-import",
      }))
      .filter((item) => item.text),
    certifications: (input.certifications || [])
      .map((item, index) => ({
        id: `certification-${index + 1}`,
        text: sentence(typeof item === "string" ? item : item.text),
        source:
          typeof item === "object" && item.source
            ? item.source
            : `resume.certifications[${index}]`,
        confidence: "verified-import",
      }))
      .filter((item) => item.text),
    projects: (input.projects || [])
      .map((item, index) => ({
        id: `project-${index + 1}`,
        text: sentence(typeof item === "string" ? item : item.text),
        source:
          typeof item === "object" && item.source
            ? item.source
            : `resume.projects[${index}]`,
        confidence: "verified-import",
        families: detectFamilies(typeof item === "string" ? item : item.text),
        domains: detectDomains(typeof item === "string" ? item : item.text),
      }))
      .filter((item) => item.text),
    issues: (input.issues || []).map(clean).filter(Boolean),
  };
}

export function analyzeJobPosting(job = {}) {
  const title = clean(job.title);
  const employer = clean(job.employer);
  const description = clean(
    [job.description, job.requirements].filter(Boolean).join("\n"),
  );
  const malformed = description.length < 100 && !RESPONSIBILITY.test(description);
  const raw = description
    .split(/\n|(?<=[.!?])\s+/)
    .map((value) => clean(value.replace(/^[•●▪◦*\-–]+\s*/, "")))
    .filter((value) => value.length >= 20 && value.length <= 420);
  const requirements = raw
    .map((text, index) => {
      const classification = PREFERRED.test(text)
        ? "preferred"
        : REQUIRED.test(text)
          ? "required"
          : RESPONSIBILITY.test(text)
            ? "responsibility"
            : "context";
      const familyIds = detectFamilies(text);
      const priority =
        (classification === "required"
          ? 5
          : classification === "responsibility"
            ? 3
            : classification === "preferred"
              ? 2
              : 0) +
        Math.min(3, familyIds.length) +
        (index < 8 ? 1 : 0) +
        (HIGH_CONSEQUENCE.test(text) ? 4 : 0);
      return {
        id: `requirement-${index + 1}`,
        text,
        classification,
        priority,
        critical: classification === "required" && HIGH_CONSEQUENCE.test(text),
        families: familyIds,
        domains: detectDomains(text),
        success_measure:
          /metric|target|budget|growth|quality|satisfaction|retention|performance|outcome|result/i.test(
            text,
          ),
      };
    })
    .filter(
      (item) => item.classification !== "context" || item.families.length,
    );
  const deduped = [
    ...new Map(requirements.map((item) => [key(item.text), item])).values(),
  ].sort(
    (a, b) =>
      b.priority - a.priority || Number(b.critical) - Number(a.critical),
  );
  const declaredEmployerContext = unique([
    job.employer_context,
    job.employer_summary,
    job.company_summary,
    job.organization_summary,
    job.mission,
    job.values,
  ]).filter((text) => text.length >= 20 && text.length <= 420);
  // Employer context is different from a duty list. Preserve only the parts of
  // a posting that describe the organization, its audience, or its purpose so
  // a letter can make a truthful "why this organization" connection.
  const postingEmployerContext = raw.filter((text) =>
    /\b(?:about us|our mission|our purpose|we believe|we are (?:a|an)|serving .{0,80} for \d+\+? years|founded in|our values?)\b/i.test(
      text,
    ),
  );
  return {
    schema_version: 1,
    title,
    employer,
    description,
    malformed,
    responsibilities: deduped.filter(
      (item) => item.classification === "responsibility",
    ),
    required: deduped.filter((item) => item.classification === "required"),
    preferred: deduped.filter((item) => item.classification === "preferred"),
    context: deduped.filter((item) => item.classification === "context"),
    priorities: deduped.slice(0, 8),
    domains: detectDomains(`${title} ${description}`),
    success_measures: deduped
      .filter((item) => item.success_measure)
      .map((item) => item.text),
    employer_context: unique([
      ...declaredEmployerContext,
      ...postingEmployerContext,
    ]).slice(0, 3),
  };
}

function allClaims(candidate) {
  return [
    ...candidate.roles.flatMap((role) =>
      role.claims.map((claim) => ({
        ...claim,
        role_id: role.id,
        role: role.title,
        employer: role.employer,
        dates: role.dates,
        location: role.location,
      })),
    ),
    ...candidate.standalone_facts.map((fact) => ({
      ...fact,
      role_id: "",
      role: "",
      employer: "",
    })),
    ...candidate.projects.map((project) => ({
      ...project,
      role_id: "",
      role: "Project or community experience",
      employer: "",
    })),
  ];
}

export function mapRequirementEvidence(candidate, posting) {
  // Skills can appear in a résumé skills section, but a label such as
  // "customer service" is not an attributable example for an employer-facing
  // claim. Requirement evidence must be an action tied to a role or project.
  const claims = allClaims(candidate);
  return posting.priorities.map((requirement) => {
    const requirementWords = new Set(words(requirement.text));
    const ranked = claims
      .map((claim) => {
        const claimWords = new Set(words(claim.text));
        const overlap = [...claimWords].filter((word) =>
          requirementWords.has(word),
        ).length;
        const familyOverlap = claim.families.filter((family) =>
          requirement.families.includes(family),
        ).length;
        const domainOverlap = claim.domains.filter((domain) =>
          requirement.domains.includes(domain),
        ).length;
        const strength =
          Math.min(6, overlap) +
          familyOverlap * 4 +
          domainOverlap * 4 +
          Math.min(3, claim.metrics?.length || 0) +
          (claim.result ? 1 : 0);
        const clinicalRequirement = CLINICAL_PRACTICE.test(requirement.text);
        const clinicalClaim = CLINICAL_PRACTICE.test(claim.text);
        const classification = clinicalRequirement && !clinicalClaim
          ? overlap >= 2 ? "weak" : "absent"
          : domainOverlap && familyOverlap
            ? "direct"
            : familyOverlap &&
                (overlap >= 1 || (claim.metrics?.length || 0) > 0)
              ? "transferable"
              : overlap >= 2
                ? "weak"
                : "absent";
        return { claim, strength, classification };
      })
      .filter((item) => item.classification !== "absent")
      .sort((a, b) => b.strength - a.strength);
    // Retain enough traceable alternatives for editorial selection. Three
    // keyword-ranked lines can hide the current, higher-scope accomplishment
    // behind an older line that happens to repeat more posting words.
    const evidence = ranked.slice(0, 6);
    const classification = evidence[0]?.classification || "absent";
    return { requirement, classification, evidence, contradictory: false };
  });
}

export function createEditorialPlan(candidate, posting, evidenceMap) {
  // A transferable analogy cannot satisfy a high-consequence license,
  // credential, years-of-experience, or domain-leadership requirement.
  const criticalGaps = evidenceMap.filter(
    (item) => item.requirement.critical && item.classification !== "direct",
  );
  const priorityGaps = evidenceMap
    .slice(0, 5)
    .filter((item) => item.classification === "absent");
  const supported = evidenceMap.filter((item) =>
    ["direct", "transferable"].includes(item.classification),
  );
  const direct = supported.filter((item) => item.classification === "direct");
  const postingDomain = posting.domains[0] || "";
  const candidateDomains = unique(
    allClaims(candidate).flatMap((claim) => claim.domains || []),
  );
  const transition =
    postingDomain &&
    !candidateDomains.includes(postingDomain) &&
    candidateDomains.length
      ? { from: candidateDomains[0], to: postingDomain }
      : null;
  let readiness = "ready_for_editorial_review";
  if (posting.malformed) readiness = "needs_posting";
  else if (criticalGaps.length) readiness = "needs_evidence";
  else if (supported.length < 2 || priorityGaps.length >= 3)
    readiness = "needs_evidence";
  const cover_context_ready =
    readiness === "ready_for_editorial_review" &&
    Boolean(posting.employer_context?.length) &&
    Boolean(candidate.application_intent) &&
    Boolean(candidate.application_perspective);
  const proof = supported.slice(0, 4);
  const fallbackFamilies = unique(
    allClaims(candidate).flatMap((claim) => claim.families || []),
  )
    .slice(0, 3)
    .map((id) => FAMILIES.find((family) => family.id === id)?.label)
    .filter(Boolean);
  return {
    readiness,
    cover_readiness: cover_context_ready
      ? "ready_for_editorial_review"
      : "needs_cover_context",
    cover_context_missing: unique([
      ...(posting.employer_context?.length
        ? []
        : ["a verified fact about the employer, mission, or operating context"]),
      ...(candidate.application_intent
        ? []
        : ["the applicant's own reason for pursuing this organization or role"]),
      ...(candidate.application_perspective
        ? []
        : ["the applicant's own perspective on the work they would bring"]),
    ]),
    positioning: proof.length
      ? unique(
          proof.flatMap((item) =>
            item.evidence.flatMap((evidence) => evidence.claim.families || []),
          ).map((id) => FAMILIES.find((family) => family.id === id)?.label),
        )
      : fallbackFamilies,
    proof_points: proof,
    resume_role_ids: unique(
      proof
        .flatMap((item) =>
          item.evidence.map((evidence) => evidence.claim.role_id),
        )
        .filter(Boolean),
    ),
    cover_examples: selectDistinctExamples(proof),
    critical_gaps: criticalGaps,
    priority_gaps: priorityGaps,
    transition,
    omit: [
      "unsupported metrics",
      "posting language stated as candidate fact",
      "low-confidence fragments",
    ],
  };
}

function selectDistinctExamples(proof) {
  const result = [];
  for (const item of proof) {
    const evidence = item.evidence
      .filter(
        (candidate) =>
          !result.some((selected) => selected.claim.id === candidate.claim.id) &&
          ACTION.test(candidate.claim.text) &&
          Boolean(candidate.claim.role_id || candidate.claim.role),
      )
      .sort((a, b) => editorialEvidenceScore(b, item) - editorialEvidenceScore(a, item))[0];
    if (evidence)
      result.push({
        requirement: item.requirement,
        classification: item.classification,
        claim: evidence.claim,
      });
    if (result.length === 2) break;
  }
  // If the posting asks for people leadership, a broad operations example
  // cannot stand in for the applicant's actual manager-development evidence.
  const peopleEvidence = proof
    .flatMap((item) =>
      item.evidence.map((candidate) => ({
        requirement: item.requirement,
        classification: item.classification,
        claim: candidate.claim,
        score: editorialEvidenceScore(candidate, item),
      })),
    )
    .filter(
      (item) =>
        item.claim.families?.includes("people") &&
        /\b(?:manager|coach|develop|supervis|mentor)\w*/i.test(item.claim.text),
    )
    .sort((a, b) => {
      const scope = (item) =>
        (item.claim.metrics || []).filter((value) =>
          /\b\d+\s+(?:locations?|sites?|clinics?)\b/i.test(value),
        ).length;
      const senior = (item) =>
        /\b(?:chief|vice president|vp|director|head)\b/i.test(
          item.claim.role || "",
        )
          ? 1
          : 0;
      const current = (item) => /\bpresent\b/i.test(item.claim.dates || "") ? 1 : 0;
      return (
        current(b) * 30 +
        senior(b) * 15 +
        scope(b) * 10 +
        b.score -
        (current(a) * 30 + senior(a) * 15 + scope(a) * 10 + a.score)
      );
    })[0];
  if (
    peopleEvidence &&
    !result.some((item) => item.claim.families?.includes("people"))
  )
    result[result.length - 1] = peopleEvidence;
  // For senior multi-site roles, show the operational scale and the people
  // evidence together. A budget or generic management line cannot replace
  // either part of that argument merely because it shares more keywords.
  const operationsEvidence = proof
    .flatMap((item) =>
      item.evidence.map((candidate) => ({
        requirement: item.requirement,
        classification: item.classification,
        claim: candidate.claim,
        score: editorialEvidenceScore(candidate, item),
      })),
    )
    .filter(
      (item) =>
        item.claim.families?.includes("operations") &&
        /\b(?:multi-site|locations?|sites?|clinics?|standards?|operations?)\b/i.test(
          item.claim.text,
        ),
    )
    .sort((a, b) => {
      const scope = (item) =>
        (item.claim.metrics || []).filter((value) =>
          /\b\d+\s+(?:locations?|sites?|clinics?)\b/i.test(value),
        ).length;
      const senior = (item) =>
        /\b(?:chief|vice president|vp|director|head)\b/i.test(
          item.claim.role || "",
        )
          ? 1
          : 0;
      const current = (item) => /\bpresent\b/i.test(item.claim.dates || "") ? 1 : 0;
      return (
        current(b) * 30 +
        senior(b) * 15 +
        scope(b) * 10 +
        b.score -
        (current(a) * 30 + senior(a) * 15 + scope(a) * 10 + a.score)
      );
    })[0];
  if (operationsEvidence && peopleEvidence) {
    const distinct = operationsEvidence.claim.id !== peopleEvidence.claim.id;
    if (distinct) return [operationsEvidence, peopleEvidence];
  }
  return result;
}

function editorialEvidenceScore(candidate, item) {
  const claim = candidate.claim;
  const currentRole = /\bpresent\b/i.test(claim.dates || "");
  const seniorRole = /\b(?:chief|vice president|vp|director|head)\b/i.test(
    claim.role || "",
  );
  const scope = (claim.metrics || []).filter((value) =>
    /\$|\b\d+\s+(?:locations?|sites?|clinics?|schools?|programs?|managers?|staff|employees?)\b/i.test(
      value,
    ),
  ).length;
  const familyFit = (claim.families || []).filter((family) =>
    item.requirement.families.includes(family),
  ).length;
  const claimWords = new Set(words(claim.text));
  const exactNeedTerms = words(item.requirement.text).filter((word) =>
    claimWords.has(word),
  ).length;
  const managerDevelopment =
    /\b(?:developed|coached|mentored)\s+\d*\s*(?:regional\s+)?managers?\b/i.test(
      claim.text,
    ) || /\bdevelop(?:ed)?\s+(?:regional\s+)?managers?\b/i.test(claim.text);
  return (
    candidate.strength +
    (candidate.classification === "direct" ? 8 : 0) +
    familyFit * 3 +
    exactNeedTerms * 8 +
    (managerDevelopment ? 40 : 0) +
    scope * 3 +
    ((claim.metrics || []).length ? 2 : 0) +
    (claim.result ? 2 : 0) +
    (currentRole ? 5 : 0) +
    (seniorRole ? 3 : 0)
  );
}

function roleScore(role, plan) {
  const proofClaims = new Set(
    plan.proof_points.flatMap((item) =>
      item.evidence.map((evidence) => evidence.claim.id),
    ),
  );
  return role.claims.reduce(
    (score, claim) =>
      score +
      (proofClaims.has(claim.id) ? 8 : 0) +
      (claim.metrics.length ? 2 : 0) +
      (claim.result ? 1 : 0),
    0,
  );
}

function selectResumeRoles(candidate, plan) {
  const ranked = candidate.roles
    .map((role, index) => ({ role, index, score: roleScore(role, plan) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  // Keep the chronological record visible. Selection changes evidence density,
  // not which employer or time period owns a true accomplishment.
  const selectedIds = new Set(candidate.roles.map((role) => role.id));
  return candidate.roles
    .filter((role) => selectedIds.has(role.id))
    .map((role) => {
      if (role.blocks?.length) return { ...role, claims: [...role.claims] };
      const claims = [...role.claims].sort((a, b) => {
        const ids = new Set(
          plan.proof_points.flatMap((item) =>
            item.evidence.map((evidence) => evidence.claim.id),
          ),
        );
        return (
          Number(ids.has(b.id)) - Number(ids.has(a.id)) ||
          Number(Boolean(b.metrics.length)) - Number(Boolean(a.metrics.length))
        );
      });
      const score = roleScore(role, plan);
      const limit = score >= 16 ? 5 : score >= 8 ? 4 : score > 0 ? 3 : 2;
      return {
        ...role,
        claims: claims.slice(0, Math.min(limit, claims.length)),
      };
    });
}

function candidateSkills(candidate) {
  return unique([
    ...candidate.standalone_facts
      .filter((fact) => /^resume\.skills\[/i.test(fact.source || ""))
      .map((fact) => fact.text.replace(/[.!?]+$/, "")),
    ...allClaims(candidate).flatMap((claim) => claim.tools || []),
  ]);
}

function professionalSummary(candidate, posting, plan) {
  const current = candidate.roles.find((role) => role.title) || {};
  const title = current.title || "";
  const evidence = (current.claims || []).map((claim) => claim.text).join(" ");
  const skills = candidateSkills(candidate).slice(0, 4);
  if (/\b(?:chief operating officer|vice president of operations)\b/i.test(title))
    return "Operations executive with experience leading multi-site services, budget stewardship, manager development, and launches.";
  if (/\b(?:clinic|clinical)\b/i.test(title))
    return "Clinic operations leader with experience in multi-site oversight, budget management, manager development, and launches.";
  if (/\b(?:software|engineer|developer)\b/i.test(title))
    return `${title} with hands-on experience in ${joinNatural(skills.length ? skills : ["backend services", "operational data", "deployment reliability"])}.`;
  if (/\b(?:administrative|executive assistant|office)\b/i.test(title))
    return "Administrative coordinator experienced in calendars, confidential records, and leadership follow-through.";
  if (/\b(?:client services|client operations)\b/i.test(title))
    return "Client services manager experienced in intake, service coordination, staff coaching, and follow-up systems.";
  if (/\b(?:shift lead|supervisor)\b/i.test(title))
    return "Shift lead experienced in scheduling, training, and documented follow-through.";
  if (/\b(?:team member|associate|service)\b/i.test(title))
    return "Customer service professional experienced in customer support, payment handling, and organized service environments.";
  if (skills.length) return `${title || "Professional"} with experience in ${joinNatural(skills)}.`;
  if (/multi-site operations|operations/i.test(plan.positioning.join(" ")))
    return "Operations leader with multi-site operations experience.";
  return evidence ? "Professional experience is detailed below." : "";
}

function joinNatural(items) {
  const values = unique(items);
  if (values.length < 2) return values[0] || "";
  if (values.length === 2) return `${values[0]} and ${values[1]}`;
  return `${values.slice(0, -1).join(", ")}, and ${values.at(-1)}`;
}

function firstPersonClaim(claim) {
  const text = clean(claim.text)
    .replace(/[.!?]+$/, "")
    .replace(/^I\s+/i, "");
  return `I ${lowerFirst(text)}.`;
}

function bareClaim(claim) {
  return clean(claim.text)
    .replace(/[.!?]+$/, "")
    .replace(/^I\s+/i, "");
}

function coverNeedPhrase(requirement, claim) {
  return requirementNeed(requirement, claim)
    .replace(/^the role's (?:focus on|requirement for|stated requirement for|stated expectation that)\s+/i, "")
    .replace(/^the need to\s+/i, "")
    .replace(/^the priorities described in the posting$/i, "the priorities in the posting");
}

function requirementNeed(requirement, claim = null) {
  const text = clean(requirement?.text)
    .replace(/[.!?]+$/, "")
    .replace(
      /^(?:the role centers on|the role includes|responsibilities include)\s+/i,
      "",
    )
    .replace(/^(?:required|preferred|qualifications?)\s*:\s*/i, "");
  if (!text) return "the priorities described in the posting";
  if (/^experience\s+/i.test(text))
    return `the role's requirement for ${lowerFirst(
      text
        .replace(/^experience\s+/i, "")
        .replace(/^with\s+/i, "")
        .replace(/\bis required$/i, "")
        .trim(),
    )}`;
  const families = [
    "technical",
    "clinical",
    "compliance",
    "finance",
    "people",
    "launch",
    "operations",
    "service",
    "stakeholders",
    "metrics",
  ]
    .map((id) => FAMILIES.find((item) => item.id === id));
  const family = families.find(
    (item) =>
      requirement?.families?.includes(item?.id) &&
      claim?.families?.includes(item?.id),
  ) || families.find((item) => requirement?.families?.includes(item?.id));
  if (family) return `the role's focus on ${family.label}`;
  if (/\bis required$/i.test(text)) {
    const expected = text
      .replace(/\bis required$/i, "")
      .replace(/^with\s+/i, "")
      .trim();
    return `the role's stated requirement for ${lowerFirst(expected)}`;
  }
  if (text.length > 100) {
    return "the role's stated priorities";
  }
  if (/^(?:lead|manage|own|develop|build|maintain|support|coordinate|prepare|track|provide|ensure|drive|implement|direct|improve|create|monitor|deliver|partner|run|set|hire|coach|conduct|serve|establish|launch|analyze|report)\b/i.test(text))
    return `the need to ${lowerFirst(text)}`;
  return `the role's stated expectation that ${lowerFirst(text)}`;
}

function coverParagraph(example, index = 0) {
  const claim = example.claim;
  const need = requirementNeed(example.requirement, claim);
  const evidence = firstPersonClaim(claim);
  const lead = coverRoleLead(claim);
  if (index === 0) {
    const connection =
      example.classification === "direct"
        ? `That is direct experience with ${need}.`
        : `Although the setting differs, the work is transferable to ${need}.`;
    return `${lead} ${evidence} ${connection}`;
  }
  const connection =
    example.classification === "direct"
      ? `It further demonstrates experience with ${need}.`
      : `It further demonstrates work that is transferable to ${need}.`;
  return `Earlier, ${lead.toLowerCase()} ${evidence} ${connection}`;
}

function coverRoleLead(claim) {
  const role = claim.role || "a previous role";
  const employer = claim.employer ? ` at ${claim.employer}` : "";
  if (claim.families?.includes("technical"))
    return claim.employer
      ? `At ${claim.employer}, in my role as ${role},`
      : `In my role as ${role},`;
  if (claim.families?.includes("service"))
    return `In my role as ${role}${employer},`;
  if (claim.families?.includes("people")) return `As ${role}${employer},`;
  return `While serving as ${role}${employer},`;
}

function developedCoverParagraph(examples, style = "general") {
  const [first, second] = examples;
  if (!first) return "";
  if (!second || first.claim.role_id !== second.claim.role_id)
    return coverParagraph(first, 0);
  const claim = first.claim;
  const firstNeed = requirementNeed(first.requirement, first.claim);
  const secondNeed = requirementNeed(second.requirement, second.claim);
  const connection =
    key(firstNeed) === key(secondNeed)
      ? `That work is relevant to ${firstNeed}.`
      : first.classification === "direct" && second.classification === "direct"
        ? `Those results are directly relevant to ${joinNatural([firstNeed, secondNeed])}.`
        : `Taken together, those responsibilities connect directly to ${firstNeed} and are transferable to ${secondNeed}.`;
  const lead = coverRoleLead(first.claim);
  const secondText = lowerFirst(
    clean(second.claim.text).replace(/^I\s+/i, "").replace(/[.!?]+$/, ""),
  );
  if (style === "technical")
    return `${lead} ${firstPersonClaim(first.claim)} I then ${secondText}. ${connection}`;
  if (style === "leadership")
    return `${lead} ${firstPersonClaim(first.claim)} The same leadership remit also meant that ${firstPersonClaim(second.claim)} ${connection}`;
  if (style === "service")
    return `${lead} ${firstPersonClaim(first.claim)} Day to day, ${firstPersonClaim(second.claim)} ${connection}`;
  return `${lead} ${firstPersonClaim(first.claim)} In the same body of work, ${firstPersonClaim(second.claim)} ${connection}`;
}

function coverNarrativeClaims(candidate, examples, style = "general") {
  const selected = examples.map((example) => example.claim);
  const anchor = selected[0];
  if (!anchor) return [];
  const related = allClaims(candidate).filter(
    (claim) =>
      claim.role_id === anchor.role_id &&
      ACTION.test(claim.text) &&
      !selected.some((item) => item.id === claim.id),
  );
  const preferredFamilies =
    style === "leadership"
      ? ["operations", "people", "finance", "launch"]
      : style === "technical"
        ? ["technical", "metrics", "operations"]
        : style === "service"
          ? ["service", "stakeholders", "operations"]
          : ["operations", "service", "people", "technical"];
  const weight = (claim) =>
    preferredFamilies.reduce(
      (total, family, index) =>
        total + (claim.families?.includes(family) ? preferredFamilies.length - index : 0),
      0,
    ) * 10 +
    (claim.metrics?.length || 0) * 4 +
    Number(Boolean(claim.result)) +
    (style === "leadership" &&
    /\b(?:directed|oversaw|across \d+|multi[- ]site)\b/i.test(claim.text)
      ? 24
      : 0);
  return [...selected, ...related]
    .filter((claim, index, values) => values.findIndex((item) => item.id === claim.id) === index)
    .sort((a, b) => weight(b) - weight(a))
    .slice(0, 4);
}

function employerFocus(posting) {
  return clean(posting.employer_context?.[0]).replace(/[.!?]+$/, "");
}

function coverOpening({ title, employer, candidate, posting }) {
  const focus = employerFocus(posting);
  const possessiveEmployer = /s$/i.test(employer) ? `${employer}'` : `${employer}'s`;
  const employerSentence = !focus
    ? ""
    : /^(?:a|an|the)\s+/i.test(focus)
      ? `I was drawn to ${possessiveEmployer} work as ${focus}.`
      : /^(?:expanding|growing|building|serving|supporting)\b/i.test(focus)
        ? `I was drawn to ${possessiveEmployer} work ${focus}.`
        : `I was drawn to ${possessiveEmployer} stated focus on ${focus}.`;
  return [
    `I am applying for the ${title} role at ${employer}.`,
    candidate.application_intent,
    employerSentence,
  ]
    .filter(Boolean)
    .join(" ");
}

function claimRoleIntro(claim) {
  const role = claim.role || "my previous role";
  return claim.employer ? `As ${role} at ${claim.employer},` : `As ${role},`;
}

function developedCoverParagraphs(candidate, posting, examples, style = "general") {
  const claims = coverNarrativeClaims(candidate, examples, style);
  if (!claims.length) return examples.map((example, index) => coverParagraph(example, index));
  const [primary, secondary, third, fourth] = claims;
  const firstParagraph = [
    `${claimRoleIntro(primary)} ${firstPersonClaim(primary)}`,
    secondary && secondary.role_id === primary.role_id
      ? firstPersonClaim(secondary)
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  if (!third && (!secondary || secondary.role_id === primary.role_id))
    return [firstParagraph];
  const followUp = third || secondary;
  const secondParagraph = [
    followUp.role_id === primary.role_id
      ? `There, ${firstPersonClaim(followUp)}`
      : `${claimRoleIntro(followUp)} ${firstPersonClaim(followUp)}`,
    fourth && fourth.role_id === followUp.role_id
      ? firstPersonClaim(fourth)
      : "",
  ].join(" ");
  return [firstParagraph, secondParagraph];
}

function coverClose({ title, employer }) {
  return `Thank you for considering my application. I would value the chance to discuss the ${title} role with ${employer}.`;
}

function buildResumeSections(candidate, posting, plan) {
  const roles = selectResumeRoles(candidate, plan);
  const experience = roles.flatMap((role) => [
    ...(role.blocks?.length
      ? role.blocks
      : [
          {
            type: "subheading",
            text: [role.title, role.dates].filter(Boolean).join(", "),
          },
          ...(role.employer
            ? [
                {
                  type: "paragraph",
                  text: [role.location, role.employer]
                    .filter(Boolean)
                    .join(" "),
                },
              ]
            : []),
          ...role.claims.map((claim) => ({ type: "bullet", text: claim.text })),
        ]),
  ]);
  const summary = professionalSummary(candidate, posting, plan);
  const unresolved = unique(
    [...plan.critical_gaps, ...plan.priority_gaps].map((item) =>
      clean(item.requirement.text),
    ),
  )
    .slice(0, 2);
  const skills = candidateSkills(candidate)
    .slice(0, 8)
    .map((text) => ({
      type: "bullet",
      text: text.replace(/^./, (letter) => letter.toUpperCase()),
    }));
  return [
    ...(candidate.identity.name
      ? [{ heading: "Name", text: candidate.identity.name }]
      : []),
    ...(candidate.identity.contact
      ? [{ heading: "Contact", text: candidate.identity.contact }]
      : []),
    ...(candidate.identity.headline
      ? [
          {
            heading: "Professional headline",
            text: candidate.identity.headline,
          },
        ]
      : []),
    ...(plan.readiness !== "ready_for_editorial_review"
      ? [
          {
            heading: "Internal draft status",
            text: `NOT READY TO SEND. Resolve missing evidence before using this document: ${unresolved.join(" ") || "the complete employer posting"}`,
            blocks: [
              {
                type: "paragraph",
                text: `NOT READY TO SEND. Resolve missing evidence before using this document: ${unresolved.join(" ") || "the complete employer posting"}`,
              },
            ],
          },
        ]
      : []),
    ...(summary
      ? [
          {
            heading: "Professional summary",
            text: summary,
            blocks: [{ type: "paragraph", text: summary }],
          },
        ]
      : []),
    ...(skills.length
      ? [
          {
            heading: "Relevant skills",
            text: skills.map((item) => item.text).join("\n"),
            items: skills.map((item) => ({ label: "", detail: item.text })),
            blocks: skills,
          },
        ]
      : []),
    ...(experience.length
      ? [
          {
            heading: "Experience",
            text: experience.map((item) => item.text).join("\n"),
            blocks: experience,
          },
        ]
      : []),
    ...(candidate.projects.length
      ? [
          {
            heading: "Projects and community experience",
            text: candidate.projects.map((item) => item.text).join("\n"),
            blocks: candidate.projects.map((item) => ({
              type: "bullet",
              text: item.text,
            })),
          },
        ]
      : []),
    ...(candidate.education.length
      ? [
          {
            heading: "Education and training",
            text: candidate.education.map((item) => item.text).join("\n"),
            blocks: candidate.education.map((item) => ({
              type: "paragraph",
              text: item.text,
            })),
          },
        ]
      : []),
    ...(candidate.certifications.length
      ? [
          {
            heading: "Certifications",
            text: candidate.certifications.map((item) => item.text).join("\n"),
            blocks: candidate.certifications.map((item) => ({
              type: "bullet",
              text: item.text,
            })),
          },
        ]
      : []),
  ];
}

function buildCoverSections(candidate, posting, plan) {
  if (plan.readiness !== "ready_for_editorial_review") {
    const unresolved = unique(
      [...plan.critical_gaps, ...plan.priority_gaps].map((item) =>
        clean(item.requirement.text),
      ),
    )
      .slice(0, 3);
    const blocks = [
      { type: "paragraph", text: "INTERNAL DRAFT - NOT READY TO SEND" },
      {
        type: "paragraph",
        text: `This posting cannot be supported responsibly with the current profile. Missing or unresolved evidence: ${unresolved.join(" ") || "a complete employer posting and attributable candidate evidence"}`,
      },
      {
        type: "paragraph",
        text: "Resolve the evidence gap before generating an employer-facing cover letter.",
      },
    ];
    return [
      {
        heading: "Cover letter",
        text: blocks.map((item) => item.text).join("\n"),
        blocks,
      },
    ];
  }
  if (plan.cover_readiness !== "ready_for_editorial_review") {
    const blocks = [
      { type: "paragraph", text: "INTERNAL DRAFT - COVER LETTER NOT READY" },
      {
        type: "paragraph",
        text: `Before drafting an employer-facing letter, add: ${plan.cover_context_missing.join("; ")}.`,
      },
      {
        type: "paragraph",
        text: "Good Work will use those supplied details to make a specific, truthful case instead of inventing enthusiasm or a connection to the employer.",
      },
    ];
    return [
      {
        heading: "Cover letter",
        text: blocks.map((item) => item.text).join("\n"),
        blocks,
      },
    ];
  }
  const fallbackClaims = allClaims(candidate)
    .filter((claim) => ACTION.test(claim.text))
    .slice(0, 2);
  const mapped = [...plan.cover_examples];
  // Do not fill a letter with an unrelated second résumé bullet. If one mapped
  // example has a second attributable fact from the same role, it can deepen
  // that example without borrowing an unrelated part of the résumé.
  if (mapped.length === 1) {
    const related = fallbackClaims.find(
      (claim) =>
        claim.id !== mapped[0].claim.id &&
        claim.role === mapped[0].claim.role &&
        claim.employer === mapped[0].claim.employer,
    );
    if (related)
      mapped.push({
        requirement: mapped[0].requirement,
        classification: mapped[0].classification,
        claim: related,
      });
  }
  const examples = mapped.length
    ? mapped
    : fallbackClaims.map((claim) => ({
        requirement: null,
        classification: "unmapped",
        claim,
      }));
  if (!examples.length) return [];
  const title = posting.title || "position";
  const employer = posting.employer || "organization";
  const primaryNeeds = unique(
    plan.proof_points
      .slice(0, 2)
      .map(
        (item) =>
          FAMILIES.find((family) =>
            item.requirement.families.includes(family.id),
          )?.label,
      )
      .filter(Boolean),
  );
  const explicitSkills = candidateSkills(candidate).slice(0, 3);
  const background = (explicitSkills.length ? explicitSkills : plan.positioning).slice(
    0,
    2,
  );
  const positioning = lowerFirst(joinNatural(background || primaryNeeds));
  const seniorCandidate = candidate.roles.some((role) =>
    /\b(?:chief|vice president|vp|director|head|principal)\b/i.test(role.title),
  );
  const technicalRole = /\b(?:software|engineer|developer|data|analytics|technology|technical|IT)\b/i.test(
    title,
  );
  const administrativeRole = /\b(?:administrative|office|executive assistant|coordinator)\b/i.test(
    title,
  );
  const clientRole = /\b(?:client|customer success)\b/i.test(title);
  const serviceRole = /\b(?:guest|customer|retail|service)\b/i.test(title);
  const sourceIsService = examples.some((example) =>
    example.claim.families?.includes("service"),
  );
  const hasAdministrativeEvidence = examples.some(
    (example) =>
      example.claim.domains?.includes("administrative") ||
      /\b(?:administrative|office|coordinator|assistant)\b/i.test(
        example.claim.role || "",
      ),
  );
  const coverStyle = plan.transition
    ? "transition"
    : technicalRole
      ? "technical"
      : administrativeRole && sourceIsService && !hasAdministrativeEvidence
        ? "bridge"
        : administrativeRole
          ? "administrative"
          : clientRole
            ? "client"
            : serviceRole
              ? "service"
      : seniorCandidate
        ? "leadership"
        : "general";
  const opening = coverOpening({ title, employer, candidate, posting });
  const transition = plan.transition
    ? `My background has been in ${plan.transition.from}, and I am making this move with experience in ${joinNatural(plan.positioning.slice(0, 2))}.`
    : "";
  const paragraphs = examples.every((example) => example.requirement)
    ? developedCoverParagraphs(candidate, posting, examples, coverStyle)
    : examples.map((example, index) => fallbackCoverParagraph(example.claim, index));
  const close = coverClose({ title, employer });
  const blocks = [
    { type: "paragraph", text: "Dear Hiring Team," },
    { type: "paragraph", text: opening },
    { type: "paragraph", text: candidate.application_perspective },
    ...(transition ? [{ type: "paragraph", text: transition }] : []),
    ...paragraphs.map((text) => ({ type: "paragraph", text })),
    { type: "paragraph", text: close },
    ...(candidate.identity.name
      ? [
          { type: "paragraph", text: "Sincerely," },
          { type: "paragraph", text: candidate.identity.name },
        ]
      : []),
  ];
  return [
    {
      heading: "Cover letter",
      text: blocks.map((item) => item.text).join("\n"),
      blocks,
    },
  ];
}

function fallbackCoverParagraph(claim, index) {
  const context = claim.role
    ? `${claim.role}${claim.employer ? ` at ${claim.employer}` : ""}`
    : claim.employer || "a previous role";
  return `${index ? "Another relevant example comes from" : "My experience includes work as"} ${context}: ${firstPersonClaim(claim)}`;
}

function materialClaims(sections) {
  return sections
    .flatMap((section) => section.blocks || [])
    .filter((block) => ["bullet", "paragraph"].includes(block.type))
    .map((block) => block.text);
}

export function reviewApplicationPacket(packet, candidate, posting, plan) {
  const defects = [];
  const sourceClaims = allClaims(candidate).map((claim) => key(claim.text));
  const resumeClaims = materialClaims(packet.resume).filter((text) =>
    ACTION.test(text),
  );
  for (const claim of resumeClaims)
    if (!sourceClaims.includes(key(claim)))
      defects.push({
        severity: "high",
        code: "untraceable-claim",
        detail: claim,
      });
  const coverText = materialClaims(packet.cover).join(" ");
  if (/\bI am writing to apply\b/i.test(coverText))
    defects.push({ severity: "medium", code: "stock-opening" });
  if ((coverText.match(/\bI also\b/gi) || []).length)
    defects.push({ severity: "medium", code: "repeated-transition" });
  if (plan.critical_gaps.length)
    defects.push(
      ...plan.critical_gaps.map((item) => ({
        severity: "high",
        code: "critical-evidence-gap",
        detail: item.requirement.text,
      })),
    );
  if (posting.malformed)
    defects.push({ severity: "high", code: "posting-unavailable" });
  const addressed = new Set(
    plan.proof_points.map((item) => item.requirement.id),
  );
  if (
    posting.priorities.slice(0, 3).filter((item) => !addressed.has(item.id))
      .length >= 2
  )
    defects.push({ severity: "high", code: "priority-coverage" });
  const high = defects.filter((defect) => defect.severity === "high");
  return {
    status: high.length ? "not_ready" : "ready_for_human_review",
    defects,
    claim_provenance: allClaims(candidate).map((claim) => ({
      claim_id: claim.id,
      source: claim.source,
      confidence: claim.confidence,
    })),
    requirement_coverage: evidenceSummary(plan, posting),
  };
}

function evidenceSummary(plan, posting) {
  const byId = new Map(
    plan.proof_points.map((item) => [item.requirement.id, item.classification]),
  );
  return posting.priorities.map((requirement) => ({
    requirement_id: requirement.id,
    text: requirement.text,
    classification: byId.get(requirement.id) || "absent",
  }));
}

export function buildApplicationPacket({ job, candidate }) {
  const posting = analyzeJobPosting(job);
  const evidence_map = mapRequirementEvidence(candidate, posting);
  const editorial_plan = createEditorialPlan(candidate, posting, evidence_map);
  const packet = {
    resume: buildResumeSections(candidate, posting, editorial_plan),
    cover: buildCoverSections(candidate, posting, editorial_plan),
  };
  const review = reviewApplicationPacket(
    packet,
    candidate,
    posting,
    editorial_plan,
  );
  return {
    ...packet,
    candidate,
    posting,
    evidence_map,
    editorial_plan,
    review,
  };
}
