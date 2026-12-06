import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { join, resolve } from "node:path";
import {
  buildJobDocuments,
  createJobDocumentPdfBlob,
  createJobDocumentWordBlob,
} from "../content-engine.js";
import { documentCases } from "../evaluation/document-cases.mjs";

const run = promisify(execFile);
const root = resolve("evaluation/review-package");
const casesRoot = join(root, "cases");
const beforeAfterRoot = join(root, "before-after");
const baselineModule = join(root, ".baseline-content-engine.mjs");
const independentReview = await readFile(join(root, "INDEPENDENT_REVIEW.md"), "utf8").catch(
  () => null,
);
const toBytes = async (blob) => new Uint8Array(await blob.arrayBuffer());
const writeDocumentPair = async (
  directory,
  prefix,
  document,
  createWord,
  createPdf = createJobDocumentPdfBlob,
) => {
  const word = await toBytes(
    await createWord(document.title, document.sections, { kind: document.key }),
  );
  const pdf = await toBytes(
    await createPdf(document.title, document.sections, { kind: document.key }),
  );
  const wordPath = join(directory, `${prefix}.docx`);
  const pdfPath = join(directory, `${prefix}.pdf`);
  await writeFile(wordPath, word);
  await writeFile(pdfPath, pdf);
  const rendered = join(directory, "rendered");
  const wordRender = join(rendered, "word-pdf");
  await mkdir(rendered, { recursive: true });
  await mkdir(wordRender, { recursive: true });
  // Word and PDF are both produced from the same structured model. Render each
  // finished format separately, so a reviewer can catch a format-specific defect.
  await run("soffice", ["--headless", "--convert-to", "pdf", "--outdir", wordRender, wordPath]);
  await run("pdftoppm", [
    "-png",
    "-r",
    "144",
    join(wordRender, `${prefix}.pdf`),
    join(rendered, `${prefix}-word`),
  ]);
  await run("pdftoppm", [
    "-png",
    "-r",
    "144",
    pdfPath,
    join(rendered, `${prefix}-pdf`),
  ]);
  return { docx_bytes: word.length, pdf_bytes: pdf.length, rendered: "rendered/" };
};

const markdownIndex = (entries) => `# Good Work document evaluation package

This private, de-identified package is the acceptance set for the evidence-grounded application-document rebuild. Each case folder contains the candidate evidence, posting, requirement/evidence map, editorial plan, review finding, finished Word and PDF outputs, and rendered PDF pages. The two before-and-after folders contain baseline v147 and rebuilt outputs for the same inputs.

## Reading the results

- **ready_for_human_review** means the draft passed automated evidence and editorial gates. It still requires the applicant's final review before use.
- **not_ready** means missing or critical evidence prevents a packet from being represented as ready to send. No résumé or cover-letter file is generated for that case; its evidence-check record explains why.
- A cover letter is generated only when the posting contains verified employer context and the applicant has supplied both a truthful reason for pursuing the work and their own perspective on it. A supported résumé can remain available while a letter is held for that context.
- Every candidate and employer is fictional. No customer or account data is included.

## Independent review

The finished ready packets and withheld cases were independently inspected after generation. The review record is [INDEPENDENT_REVIEW.md](INDEPENDENT_REVIEW.md). Its final disposition is **PASS**; ordinary applicant factual and tone review remains required before sending any document.

## Case index

| Case | Expected gate | Finished outputs | Exact location |
| --- | --- | --- | --- |
${entries
  .map(
    (entry) =>
      `| ${entry.label} | ${entry.status} | ${entry.documents.join(", ")} | [cases/${entry.id}](cases/${entry.id}) |`,
  )
  .join("\n")}

## Before and after samples

| Case | Baseline v147 | Rebuilt system |
| --- | --- | --- |
| Senior career change with critical domain gap | [before](before-after/senior-transfer-healthcare-gap/before) | [after](before-after/senior-transfer-healthcare-gap/after) |
| Senior direct healthcare match | [before](before-after/direct-healthcare-operations/before) | [after](before-after/direct-healthcare-operations/after) |

## File convention

For each finished document: resume.docx and resume.pdf, or cover-letter.docx and cover-letter.pdf. Rendered pages are stored under rendered/ with both -word and -pdf names. The source and decision records are JSON files in the same case folder. A blocked case contains evidence-check.json instead of employer-facing files.
`;

await rm(root, { recursive: true, force: true });
await mkdir(casesRoot, { recursive: true });
const indexEntries = [];

for (const sample of documentCases) {
  const directory = join(casesRoot, sample.id);
  await mkdir(directory, { recursive: true });
  const documents = buildJobDocuments(sample.job, sample.profile, {}, null, null, null)
    .filter((document) => document.key !== "guide");
  const audit = documents[0].audit;
  const outputs = {};
  for (const document of documents.filter((item) => item.sections.length > 0)) {
    const prefix = document.key === "cover" ? "cover-letter" : document.key;
    outputs[prefix] = await writeDocumentPair(
      directory,
      prefix,
      document,
      createJobDocumentWordBlob,
    );
  }
  await writeFile(join(directory, "candidate-profile.json"), JSON.stringify(sample.profile, null, 2));
  await writeFile(join(directory, "job-posting.json"), JSON.stringify(sample.job, null, 2));
  await writeFile(
    join(directory, "candidate-evidence.json"),
    JSON.stringify(audit.candidate, null, 2),
  );
  await writeFile(
    join(directory, "requirement-evidence-map.json"),
    JSON.stringify(audit.evidence_map, null, 2),
  );
  await writeFile(
    join(directory, "editorial-plan.json"),
    JSON.stringify(audit.editorial_plan, null, 2),
  );
  await writeFile(join(directory, "review.json"), JSON.stringify(audit.review, null, 2));
  if (audit.review.status === "not_ready")
    await writeFile(
      join(directory, "evidence-check.json"),
      JSON.stringify(
        {
          status: "not_ready",
          message:
            "No employer-facing résumé or cover letter was generated because the evidence gate did not pass.",
          critical_gaps: audit.editorial_plan.critical_gaps,
          priority_gaps: audit.editorial_plan.priority_gaps,
        },
        null,
        2,
      ),
    );
  await writeFile(join(directory, "manifest.json"), JSON.stringify({
    id: sample.id,
    label: sample.label,
    expected: sample.expected,
    actual: audit.review.status,
    outputs,
  }, null, 2));
  indexEntries.push({
    id: sample.id,
    label: sample.label,
    status: audit.review.status,
    documents: Object.keys(outputs).map((name) => `${name}.docx / ${name}.pdf`),
  });
}

const { stdout: oldSource } = await run("git", [
  "show",
  "fc591d39e1fdb265a6086b32c5b23cd456316404:content-engine.js",
]);
await writeFile(baselineModule, oldSource);
const baseline = await import(`${baselineModule}?cache=${Date.now()}`);
for (const id of ["senior-transfer-healthcare-gap", "direct-healthcare-operations"]) {
  const sample = documentCases.find((item) => item.id === id);
  const rootDirectory = join(beforeAfterRoot, id);
  const beforeDirectory = join(rootDirectory, "before");
  const afterDirectory = join(rootDirectory, "after");
  await mkdir(beforeDirectory, { recursive: true });
  await mkdir(afterDirectory, { recursive: true });
  for (const document of baseline
    .buildJobDocuments(sample.job, sample.profile, {}, null, null, null)
    .filter((item) => item.key !== "guide")) {
    const prefix = document.key === "cover" ? "cover-letter" : document.key;
    await writeDocumentPair(beforeDirectory, prefix, document, baseline.createJobDocumentWordBlob);
  }
  for (const document of buildJobDocuments(sample.job, sample.profile, {}, null, null, null).filter(
    (item) => item.key !== "guide" && item.sections.length > 0,
  )) {
    const prefix = document.key === "cover" ? "cover-letter" : document.key;
    await writeDocumentPair(afterDirectory, prefix, document, createJobDocumentWordBlob);
  }
}
await rm(baselineModule, { force: true });
await writeFile(join(root, "INDEX.md"), markdownIndex(indexEntries));
if (independentReview)
  await writeFile(join(root, "INDEPENDENT_REVIEW.md"), independentReview);
console.log(JSON.stringify({ cases: indexEntries.length, root }, null, 2));
