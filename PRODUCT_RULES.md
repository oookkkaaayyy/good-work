# Good Work product rules

This repository is the shared Good Work application. It serves multiple independent profiles. Build and publish changes here so every profile receives the same supported features.

## Shared behavior

- Store profile data and preferences per profile. Never add person-specific defaults or content outside the explicitly configured seed profile.
- Simple and Advanced are presentation choices. Keep matching, eligibility, document quality, privacy, and persistence behavior identical in both modes.
- Any feature change must be checked against existing owner profiles, invited members, and self-service member profiles where applicable.
- Preserve existing profile data when saving one preference. Keep recoverable local drafts for unfinished edits.
- When a saved preference has a recoverable local draft, show that draft when the person reopens the editor. A failed save must leave the draft recoverable.
- Do not claim that job discovery, email delivery, or location lookup is active unless its complete backend path is deployed and verified.
- Daily email controls stay hidden until a sender is configured. Once configured, the scheduled profile-specific digest respects opt-in and local delivery time.
- Location entry must remain optional. Do not collect or retain precise coordinates. Any location provider must be disclosed before use.
- On-demand search uses a broad public job index, then checks up to eight Greenhouse or Lever employer boards already found in those results for additional published openings. These employer feeds can add jobs from known employers, but they are not an independent way to discover employers and do not cover every open job. Say plainly that some jobs may not appear. Employer board checks receive only board identifiers and up to 12 normalized job-title searches. They never receive résumé files or body text, names, work history, contact or account details, interview answers, or private notes. The selected city or ZIP, radius, remote setting, clear minimum-pay filter, and bounded title searches continue to apply. Employer-feed jobs without a distance are included only when their listed city matches the resolved search city, or when the person allows remote work; show that distance is not available. The scheduled daily digest continues to use its existing discovery path until its source adapters are separately verified.
- A person with no résumé or who chooses “Still exploring” must still receive a broad first set of job searches. Additional title batches must advance by title, regardless of whether each title is searched locally, remotely, or both.
- Rank each result using the posting's available asks, skills, and stated requirements against profile details locally. Never send profile text to the search provider.
- Build searches from both selected work areas and locally recognized tasks or skills, so a broad area choice does not suppress a user's adjacent-role searches.
- Enforce a selected search radius for ZIP-based searches as well as city-and-state searches when the provider supplies a distance.
- Daily email is available only after sender credentials are stored in Supabase Vault. An opted-in daily search infers role titles locally from saved interests and résumé/profile details, rotates through those titles, respects location, radius, remote preference, clear pay minimum, and strict full-time or part-time choice, saves profile-scoped recent employer-site postings, and includes a useful next step when no new matches are found. Do not send free-form profile notes to the provider.
- The current search source returns up to 25 jobs per query, supports additional result pages, and is rate limited to 30 searches per hour per source address. Keep search batches bounded and user initiated, save only HTTPS employer postings whose current availability is confirmed, and do not claim comprehensive internet coverage.
- Search ordering must use explicit profile evidence, viability constraints, freshness, and distance. Do not present heuristic ordering as a calibrated match probability or percentage. Show the reasons and any missing facts directly.
- Daily email credentials use the Vault names `good_work_resend_api_key` and `good_work_resend_from_email`. The cron job is `good-work-daily-email`; it is safe to run without credentials and sends nothing until a user opts in and both sender values are configured.
- Generated application materials must use only saved profile facts, user answers, reviewed job evidence, and the posting. Keep career-service guidance sources visible in the Site. Never invent a personal history, result, metric, skill, qualification, or motivation. Keep supplied document text prefilled and directly editable. Only interview answers are editable within the interview guide. Preserve edits locally immediately, serialize server writes, read back each saved document edit, and keep the local copy if save confirmation fails.
- Do not create test users, consume the reserved primary enrollment, send external messages, or incur costs during ordinary release work.
- Keep user-facing language plain and direct. Do not use em dashes, backend or vendor names, or generic AI claims.

## Release checks

- Build the Site and inspect the rendered phone and desktop layouts.
- Confirm onboarding has no primary-specific defaults for other profiles.
- Confirm preferences and mode survive reloads and do not replace résumé, interview, or application data.
- Confirm private data remains behind Supabase authentication and profile-scoped RPCs.
- Keep infrastructure limits visible as explicit blockers rather than presenting incomplete controls as working features.
