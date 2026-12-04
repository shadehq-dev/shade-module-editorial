# Editorial

Editorial work around SHADE's drafts and versions, as a module (SHADE decision editorial:0001; moved out of core in batch E4):
scheduled publishing, review requests, releases that go live together, per-field translation state and comment
threads on entries, with their admin screens and tools for an AI assistant. Core keeps drafts, versions, publishing,
the comparison, prechecks and previews; this module builds on its extension points (`publishMany`, `keptVersions`,
`lockLatestVersion`, the entry editor's `entryActions`, `entryChips` and `entryColumns`, version-set previews, keyed
jobs and member runs).

## What it does

- **Scheduled publishing** (decision editorial:0001 points 1–7): an entry of a collection with drafts is published or
  unpublished, or a release published, at a day and time in the site's time zone, in the future and at most a year
  ahead; one pending publish and one pending unpublish per item. A publish keeps the latest version at the moment it
  is scheduled; later edits wait (the schedule says the entry was edited since). Each pending schedule is a keyed job
  `publish` (`entry:<collection>:<id>:<action>` or `release:<id>`) due at its time: scheduling again moves it, cancelling
  takes it back. The job claims its schedule and runs as the team member who scheduled it, with their rights at that
  moment (SHADE's member run, decision 0010 point 11): someone no longer active, or a role that lost the right, makes it
  fail, with the reason on the schedule. Scheduling starts the member run, so it takes a signed-in session, never a token.
- **Review requests** (points 8–13): a team member who may update an entry but not publish it submits its latest
  version, with a note. Those who may publish it see it in Reviews, compare it with what is live, and approve (the
  submitted version is published, as the reviewer, in the same transaction as the decision) or send it back with a
  comment, which also goes into the entry's review thread. Submitting again supersedes a pending request; deleting
  the entry withdraws it. The AI's own changes are reviewed on SHADE's AI changes screen.
- **Releases** (points 14–19): entries added to an open release (one open release per entry), each to publish (its
  version at that moment) or unpublish, go live together through `publishMany`, all or nothing; when an item cannot
  go live, nothing does and the release keeps the reasons. A release can be scheduled, previewed on a frontend with a
  preview route (a 10-minute link, or a share link of 1 to 7 days) and is a read-only record once published. Actions
  `editorial.releases.read` and `editorial.releases.manage` (never the AI, never a module), granted to editors.
- **Kept versions**: the versions its open releases, pending schedules and pending review requests wait to publish
  (`keptVersions`), which SHADE's version retention keeps.
- **Translation state** (decision 0008 point 7.1): on every save (`entries.entry.saved`, in the language saved) the
  module compares each translatable text's fingerprint with the last one it saw. A default-language text that changed
  puts that field out of date in every language that has its own text for it; a translation that changed is up to date
  again; *Mark as done* clears one field. Repeater items are named by their place in the list.
- **Comment threads** (KA15): on an entry or one of its fields, replies one level deep, resolve and reopen, edit and
  delete your own comment (an admin deletes any), `@` mentions of team members. Reading needs the collection's read
  action, writing its update action. No email.
- **Entries in the trash**: their translation state and threads stay while they are in the trash and are forgotten by
  the retention kind `trashed` (30 days by default, as the trash), since SHADE sends no event when it deletes an entry
  for good.

## In the admin

- **Reviews** (`/plugins/editorial/reviews`) and **Releases** (`/plugins/editorial/releases`, one release at
  `/plugins/editorial/releases/:id`), in the sidebar's Content; the Reviews entry's badge counts the requests waiting
  for you and the open threads that mention you. The requests are also an inbox source (`GET /reviews/count` and
  `GET /reviews/inbox`, the newest 20 you may decide), so they show in the admin's Inbox.
- Dashboard widgets **Waiting for review** and **Scheduled and waiting**.
- In the entry editor: **Schedule** (for those who may publish), **Add to release** (for those who manage releases)
  and **Submit for review** (for those who may update but not publish) next to Publish; the release, the review's
  status, how many languages are out of date and how many comment threads are open in the status row (these slots
  show on collections with drafts). The **Translations** and **Comments** panels beside every collection's editor list
  the out-of-date fields (with *Mark as done*) and the threads.
- In the entry list: a **Translations** column (the languages out of date) with the filter *Out of date*.

## For an AI assistant

MCP tools, each gated by `editorial.ai.read` or `editorial.ai.write` (granted to `ai`) and the collection's own action
as the AI team member: `editorial_list_schedules`, `editorial_list_review_requests`, `editorial_list_releases`,
`editorial_list_outdated_translations`, `editorial_list_comment_threads`, `editorial_submit_for_review` and
`editorial_add_comment`. Nothing that schedules, approves, publishes, manages releases or marks translations done.

## Names

Fixed by Dimitri on 21 October 2026 (the glossary is shade-docs `content/1.start/3.glossary.md`): **scheduled publish**
(was scheduling publishing, "schedules"); "schedule" alone names timed work, so core's run that finds due scheduled
publishes is the scheduled-publish job (was the schedules job); **rebuild** (was deploy: asking the frontends to build;
"deploy" now means only shipping a new SHADE image); team members (was editors, except the `editor` role and the entry
editor). The tables are `editorial_schedules`, `editorial_review_requests`, `editorial_releases` and
`editorial_release_entries`; the routes are under `/api/packages/editorial`.

Scheduling takes its time zone from Site settings, *Time zone* (Europe/Amsterdam by default). The Reviews screen's and the
AI changes screen's *Open in editor* leads to the collection's own editor when it names one (`admin.editorRoute`), else to
its form.

## Code

- `module.ts`: the manifest (capabilities `http`, `queue`, `subscribe`, `adminPlaces`).
- `server/editorial.sql.ts`: the tables (`editorial_schedules`, `editorial_review_requests`, `editorial_releases`,
  `editorial_release_entries`, `editorial_outdated_translations`, `editorial_text_marks`, `editorial_threads`,
  `editorial_comments`, `editorial_trashed_entries`); `pnpm db:generate` writes `migrations/`.
- `server/schedules.ts` and `server/schedule-jobs.ts`, `server/reviews.ts`, `server/releases.ts`,
  `server/previews.ts`, `server/kept-versions.ts`, `server/translations.ts` with `server/texts.ts`,
  `server/comments.ts`, `server/trash.ts`, `server/mcp.ts`, and the routes in `server/routes.ts`
  (`/api/packages/editorial/*`).
- `admin/`: the pages, widgets and entry slots; texts in `admin/locales/{en,nl}.json`.

## Tests

- `pnpm test`: Postgres integration tests on SHADE's test instance with the module and its fixture's collections
  (`test/testing/fixtures/editorial-probe`): schedules, reviews, releases, kept versions, translation state,
  comments, the MCP tools, the manifest and texts, and a sweep of every route for access (`test/sweep/routes.test.ts`).
- `pnpm test:e2e`: the admin's screens in a browser (`e2e/`): releases, reviews, scheduled publishing, translation
  state and comments. Build SHADE's admin and API first (`node scripts/e2e-build.mjs` in `shade/`).
