# Good Work execution record

This repository is the authoritative source for the private Good Work Site.
It is a multi-profile job-decision and application-support product, not a
public job board. Keep all work limited to Good Work.

## Current coordination

- Shared current-state pointer: the private `STATE_Good_Work` document in the
  connected Good Work Drive. It is the cross-client coordination record.
- Append-only implementation evidence: `docs/document-rebuild-progress.md`.
- Current source branch: `main`.
- Existing deployment remote: `origin` is the private ChatGPT Sites Git
  remote. Preserve it; do not replace it when adding a read-only collaboration
  remote.
- The de-identified document acceptance package lives in
  `evaluation/review-package/` and its private Drive mirror. Do not add real
  applicant records, credentials, exports, or production snapshots to Git.

## Ownership and change discipline

- Regular ChatGPT may research, review this committed source, update the
  shared state record, propose scoped patches, and maintain de-identified
  fixtures. Codex integrates local source, runs build and browser checks, and
  deploys only after release gates pass.
- One owner per active file or package. Reconcile committed changes before
  touching the same component.
- Use bounded one-hour packages. Record baseline, changed files, targeted test
  evidence, exclusions, and the exact next action in the append-only evidence
  record before ending a package.
- Do not publish unfinished work, write production data, create accounts,
  send messages, or use Supabase logs for routine verification.

## Non-negotiable product safeguards

- Keep profile data, application packets, notes, feedback, and document edits
  isolated by profile and job.
- Employer-facing materials require attributable evidence. A critical evidence
  gap withholds the packet rather than presenting it as ready.
- The editor, DOCX, and PDF must use the same structured document model.
- Never commit secrets or browser-safe configuration values copied from a live
  build. `.env*` remains ignored.
- Before any release, preserve a known-good rollback and run the affected
  factual, editorial, export, isolation, and interface checks.
