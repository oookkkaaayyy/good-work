import test from "node:test";
import assert from "node:assert/strict";
import { buildJobDocuments, documentSectionText } from "./content-engine.js";
import { documentCases } from "./evaluation/document-cases.mjs";

const generated = (item) =>
  buildJobDocuments(item.job, item.profile, {}, null, null, null);

for (const item of documentCases) {
  test(`${item.id}: readiness is evidence-based`, () => {
    const documents = generated(item);
    const resume = documents.find((document) => document.key === "resume");
    assert.equal(resume.readiness, item.expected);
    assert.equal(resume.audit.review.status, item.expected);
    assert.ok(
      resume.audit.candidate.roles.every((role) =>
        role.claims.every((claim) => claim.source && claim.confidence),
      ),
    );
    if (item.expected === "not_ready") assert.ok(resume.review.length > 0);
  });
}

test("accepted letters avoid stock openings, repeated transitions, and résumé-list prose", () => {
  for (const item of documentCases.filter(
    (value) => value.expected === "ready_for_human_review",
  )) {
    const cover = generated(item).find((document) => document.key === "cover");
    const text = cover.sections.map(documentSectionText).join("\n");
    assert.doesNotMatch(text, /I am writing to apply/i, item.id);
    assert.doesNotMatch(text, /I also/i, item.id);
    assert.ok(text.split(/\n+/).filter(Boolean).length >= 4, item.id);
  }
});

test("ready letters use supplied applicant context and avoid template phrasing", () => {
  for (const item of documentCases.filter(
    (value) => value.expected === "ready_for_human_review",
  )) {
    const documents = generated(item);
    const resume = documents.find((document) => document.key === "resume");
    const skills = resume.sections.find(
      (section) => section.heading === "Relevant skills",
    );
    const labels = (skills?.blocks || []).map((block) => block.text.toLowerCase());
    assert.equal(new Set(labels).size, labels.length, item.id);
    const cover = documents.find((document) => document.key === "cover");
    const text = cover.sections.map(documentSectionText).join("\n");
    assert.match(text, /I am applying for the .+ role at/i, item.id);
    assert.match(text, new RegExp(item.profile.constraints_json.application_intent.slice(0, 24).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), item.id);
    assert.match(text, new RegExp(item.profile.constraints_json.application_perspective.slice(0, 24).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), item.id);
    assert.doesNotMatch(text, /role centers on|evidence-based foundation|strongest documented example|examples below explain|not .{1,80} but/i, item.id);
  }
});

test("every published résumé action claim remains traceable to its original role", () => {
  for (const item of documentCases) {
    const resume = generated(item).find(
      (document) => document.key === "resume",
    );
    assert.equal(
      resume.audit.review.defects.some(
        (defect) => defect.code === "untraceable-claim",
      ),
      false,
      item.id,
    );
    const evidenceIds = new Set(
      resume.audit.candidate.roles.flatMap((role) =>
        role.claims.map((claim) => claim.id),
      ),
    );
    for (const proof of resume.audit.editorial_plan.proof_points) {
      for (const evidence of proof.evidence)
        assert.ok(
          evidenceIds.has(evidence.claim.id) ||
            evidence.claim.id.startsWith("fact-") ||
            evidence.claim.id.startsWith("project-"),
          item.id,
        );
    }
  }
});

test("critical healthcare and license gaps are not converted into applicant claims", () => {
  for (const id of ["senior-transfer-healthcare-gap", "missing-license"]) {
    const item = documentCases.find((value) => value.id === id);
    const documents = generated(item);
    const resumeText = documents
      .find((document) => document.key === "resume")
      .sections.map(documentSectionText)
      .join(" ");
    const coverText = documents
      .find((document) => document.key === "cover")
      .sections.map(documentSectionText)
      .join(" ");
    assert.doesNotMatch(
      `${resumeText} ${coverText}`,
      /I (?:led|managed|directed).{0,40}(?:clinical|healthcare|nursing)/i,
    );
    assert.equal(
      documents.find((document) => document.key === "resume").readiness,
      "not_ready",
    );
  }
});

test("missing metrics remain precise duties rather than invented results", () => {
  const item = documentCases.find(
    (value) => value.id === "administrative-no-metrics",
  );
  const text = generated(item)
    .flatMap((document) => document.sections)
    .map(documentSectionText)
    .join(" ");
  assert.doesNotMatch(text, /\b\d+%|\$\d|saved \d|increased \d|reduced \d/i);
  assert.match(text, /Coordinate calendars|Maintain confidential files/i);
});

test("case generation is isolated by candidate and posting", () => {
  const technical = generated(
    documentCases.find((value) => value.id === "technical-direct"),
  );
  const service = generated(
    documentCases.find((value) => value.id === "early-service"),
  );
  const technicalText = technical
    .flatMap((document) => document.sections)
    .map(documentSectionText)
    .join(" ");
  const serviceText = service
    .flatMap((document) => document.sections)
    .map(documentSectionText)
    .join(" ");
  assert.doesNotMatch(technicalText, /Seaside Yogurt|processed payments/i);
  assert.doesNotMatch(serviceText, /TypeScript|GitHub Actions|SQL/i);
});

test("not-ready packets have a private audit but no employer-facing draft, while technical skills remain candidate-sourced", () => {
  for (const id of ["senior-transfer-healthcare-gap", "missing-license", "malformed-posting"]) {
    const cover = generated(documentCases.find((item) => item.id === id)).find(
      (document) => document.key === "cover",
    );
    assert.equal(cover.sections.length, 0, id);
    assert.equal(cover.readiness, "not_ready", id);
    assert.ok(cover.review.length > 0, id);
  }
  const technical = generated(
    documentCases.find((item) => item.id === "technical-direct"),
  );
  const resumeText = technical
    .find((document) => document.key === "resume")
    .sections.map(documentSectionText)
    .join(" ");
  assert.match(resumeText, /TypeScript.*SQL.*GitHub.*Automated testing/i);
  assert.doesNotMatch(resumeText, /multi-site operations/i);
});

test("a cover letter is withheld until the applicant supplies employer context and a personal perspective", () => {
  const source = documentCases.find(
    (item) => item.id === "technical-direct",
  );
  const incompleteProfile = structuredClone(source.profile);
  delete incompleteProfile.constraints_json.application_perspective;
  const documents = buildJobDocuments(
    source.job,
    incompleteProfile,
    {},
    null,
    null,
    null,
  );
  const resume = documents.find((document) => document.key === "resume");
  const cover = documents.find((document) => document.key === "cover");
  assert.equal(resume.readiness, "ready_for_human_review");
  assert.equal(cover.readiness, "not_ready");
  assert.equal(cover.sections.length, 0);
  assert.match(cover.review.join(" "), /own perspective on the work/i);
});

test("cover context is scoped to the application packet rather than borrowed from another job", () => {
  const source = documentCases.find(
    (item) => item.id === "technical-direct",
  );
  const documents = buildJobDocuments(
    source.job,
    source.profile,
    {},
    {
      answers: {
        application_intent:
          "I want this particular backend role because dependable data helps operating teams act with confidence.",
        application_perspective:
          "I judge a release by whether the people who depend on the system can use it reliably the next day.",
      },
    },
    null,
    null,
  );
  const cover = documents.find((document) => document.key === "cover");
  const text = cover.sections.map(documentSectionText).join(" ");
  assert.equal(cover.readiness, "ready_for_human_review");
  assert.match(text, /this particular backend role/i);
  assert.doesNotMatch(text, /I want to build backend systems whose reliability/i);
});

test("posting requirement phrasing is never copied into cover-letter prose as an applicant claim", () => {
  const cover = generated(
    documentCases.find((item) => item.id === "technical-direct"),
  ).find((document) => document.key === "cover");
  const text = cover.sections.map(documentSectionText).join(" ");
  assert.doesNotMatch(text, /expectation of with\s+/i);
  assert.doesNotMatch(text, /with automated testing and GitHub workflows is required/i);
  assert.doesNotMatch(text, /requirement for automated testing and GitHub workflows/i);
  assert.match(text, /automated validation in GitHub Actions/i);
});

test("senior direct-match letters select the strongest mapped proof", () => {
  const healthcare = generated(
    documentCases.find((item) => item.id === "direct-healthcare-operations"),
  ).find((document) => document.key === "cover");
  const executive = generated(
    documentCases.find((item) => item.id === "extensive-executive"),
  ).find((document) => document.key === "cover");
  assert.match(
    healthcare.sections.map(documentSectionText).join(" "),
    /\$14 million operating budget/i,
  );
  assert.match(
    executive.sections.map(documentSectionText).join(" "),
    /operations across 26 locations and a \$48 million annual budget/i,
  );
  assert.doesNotMatch(
    executive.sections.map(documentSectionText).join(" "),
    /team of 35 employees/i,
  );
});
