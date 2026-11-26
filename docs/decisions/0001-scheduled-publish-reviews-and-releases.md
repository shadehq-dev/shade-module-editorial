# 0001 — Scheduled publish, reviews and releases

**Status: Accepted** (points accepted from 21 October 2026; moved from SHADE's records on 26 November 2026). Built; the plugin took scheduled publish, reviews and releases over from core in batch E4, 19 November 2026. Changes: [history](history/0001.md).

## Context
Dimitri chose the editorial workflow in October 2026: "publish on 1 December at 09:00, followed by a rebuild" (scheduled
publishing); "a role that writes but cannot publish, 'submit for review', approve or send back with a comment, in the
same comparison as the AI change review (which becomes one case of it)" (reviews); and "changes across several pages
that go live together, at a set time or with one click" (releases). They work on any collection with drafts: core's, a
plugin's own, and the website plugin's pages and posts ([0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md)).

The second architecture review found that schedules and releases published the latest version at run time, so edits made
after scheduling went live unreviewed. Both now publish the version saved when it was scheduled or added.

Since batch E4 (19 November 2026) only the first part is core's: drafts and versions, their comparison, publish prechecks
and the list of versions that wait. Scheduled publish, reviews and releases are the editorial plugin's
([0002](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0002-what-belongs-in-core.md) point 3). They publish through core's `publishMany` and `publishEntry`, keep their
own tables (prefixed `editorial_`) and add their screens to the entry editor through core's slots
([0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md) point 27). The points below say what the plugin does; their direction did
not change.

Pages are no longer core's: the page editor and `pages.publish` of old 0035 are the website plugin's pages collection
and its `collections.<slug>.publish` action. Nothing else about the workflow changed with that.

**Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): **scheduled publish**
(was scheduled publishing, "schedules"); "schedule" alone names timed work, so core's run that publishes them is the
scheduled-publish job (was the schedules job); **rebuild** (was deploy: asking the frontends to build; "deploy" now
means only shipping a new SHADE image); team members (was editors, except the `editor` role and the entry editor). The
plugin's tables are `editorial_schedules`, `editorial_review_requests`, `editorial_releases` and `editorial_release_entries`;
its routes are under `/api/plugins/editorial`.

## Decision
### Drafts and versions

1. **Per page or entry, publish or unpublish at a time.** A team member who may publish it
   (`collections.<slug>.publish`) schedules it from the entry editor (and the website plugin's page editor). Only
   collections with drafts.
2. **The time is the site's time zone** (Site settings, *Time zone*, Europe/Amsterdam by default), entered as a date and
   a time, stored as an instant, in the future and at most a year ahead.
3. **One of each per item**: at most one pending publish and one pending unpublish; scheduling again replaces the
   pending one. Both together make "live from … until …".
4. **What is published is the version saved when it was scheduled.** Later edits are not part of it: the entry editor
   marks the schedule "edited since", and scheduling again takes the newer version.
5. **It runs as the team member who scheduled it, with their rights at that moment** (their custom role then included).
   The scheduled-publish schedule itself runs as the system ([0010](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0010-permissions.md) point 16)
   only to find what is due; each publish runs as the team member who scheduled it. A team member who was deactivated
   or lost the permission makes it fail visibly. The publish is audited as theirs, noted as scheduled.
6. **Each schedule is one keyed plugin job.** The plugin enqueues a `publish` job at the schedule's time under the key
    `entry:<collection>:<id>:<action>` or `release:<id>`. Scheduling again replaces it (the same key moves it to the new
    time and data); canceling cancels it by its key. The job runs on the worker
    ([0004](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0004-an-instance.md),
    [0007](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0007-postgres-and-redis.md)), at its time, with no per-minute check. It claims
    its row first (pending to running, in one conditional update), so two runs publish it once; one left running by a
    run that stopped is run again. Each publish commits by itself, so a later schedule's precheck never runs while an
    earlier publish's row locks are held, and the row is marked done after it: a process that stops between the two
    publishes the same version again, which changes nothing. Publishing requests the rebuild as usual (the rebuild
    debounce applies). Purging frontends' HTTP caches on publish is decided in
    [0016](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0016-frontends-and-the-rendering-core.md) point 11, built on 14 November 2026.
7. **Pending, done, failed or canceled** stay visible beside the item; a failed one names the reason (required fields
    left empty). A schedule can be canceled before it runs; one whose page or entry was deleted is canceled when its
    time comes. Table `editorial_schedules`.

### Review workflows (the editorial plugin's)
8. **Who writes, who publishes.** A role that may update a collection's entries but not publish them (a custom role,
    [0010](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0010-permissions.md)) gets **Submit for review** where others have *Publish*, with an
    optional note.
9. **A review request is about one version**: the latest when it is submitted. At most one pending request per item;
    submitting again replaces it. Editing after submitting is allowed: the reviewer sees the item changed since, and
    approving still publishes the version that was submitted and reviewed.
10. **Reviewers are those who may publish it.** The plugin's **Reviews** screen lists what they may publish and is
    waiting: review requests (note, who, when), compared with the live version. The AI's changes are not in it: they
    are looked at on core's **AI changes** screen, with the same comparison (with the version before), where a person
    **publishes** the AI's version (as themselves, [0002](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0002-what-belongs-in-core.md) point 3) or **reverts** it. Its
    **Open in editor** leads to the collection's own editor when it names one (`admin.editorRoute`), else to its form.
11. **Approve** publishes the submitted version as the reviewer, with an optional comment. **Send back** needs a
    comment, which becomes a message in the entry's review thread, and publishes nothing. A pending request is
    withdrawn when its entry is deleted.
12. **The writer sees the outcome** in the editor: pending, approved, or sent back with the comment. A sidebar badge
    counts what waits for the reviewer.
13. **Audited**, with the publish itself as the reviewer's. Table `editorial_review_requests`. A plugin acting as itself
    cannot use the review queue.

### Releases (the editorial plugin's)
14. **A release is a named list of pages and entries** ("Spring campaign"), each to be published or unpublished. Team
    members add content from the editor (**Add to release**) and remove it on the release's screen. An item is in at
    most one open release.
15. **What goes live is the version saved when it was added**; later edits are marked "edited since", and adding again
    takes the newer version.
16. **All or nothing.** Publishing a release publishes and unpublishes every item in one transaction, through core's
    `publishMany` (the publish services' nested transactions become savepoints). When one item cannot go live (required fields empty, missing alt
    text, no permission, deleted), nothing goes live and the release lists which items failed and why. Rebuilds and
    plugin hooks run once, after the commit. Each item's prechecks run before that transaction.
17. **Now or at a set time.** **Publish now**, or a time through a keyed job (key `release:<id>`, point 6), run as the
    team member who scheduled it with their rights then; when it fails, the release stays open with the reason.
    Deleting a release cancels its job. A release's preview is a version set core shows through the plugin's
    `previewSets` ([0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md) point 31).
18. **Permissions.** `editorial.releases.read` and `editorial.releases.manage` (admins and editors; never the `ai` role,
    never over MCP, never grantable to a plugin, [0011](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0011-trusted-and-untrusted-plugins.md): the restrictions
    `never-ai` and `never-plugin`). Publishing also needs the publish
    permission of every item, checked per item: a custom role that may publish only posts cannot publish a release with
    a page in it.
19. **Audited**: creating, updating, deleting, adding, removing and publishing, and each item's own publish entry noted
    with the release's name. Tables `editorial_releases` and `editorial_release_entries`.

### Not now
- An overview of everything scheduled across the site (the API lists it).
- Scheduling a specific older version.
- Email notifications to reviewers and writers (the badge and the entry editor show the state). Notify exists, by email
  only ([0013](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0013-capabilities-shade-gives-plugins.md) point 20), but it is a capability for plugins; reviews do not use
  it.
- Reviewing several items as one (that is a release).
- Reverting a whole release in one step.
- Releases of media or settings.

## Rejected alternatives
- **Publishing the latest version at run time** (how schedules and releases first worked): edits made after scheduling
  or adding went live unreviewed, as the scheduler (the second architecture review).
- **Running a scheduled publish with the rights the team member had when scheduling**: one who lost the right, or was
  deactivated, would still publish.
- **Running due scheduled publishes inside one per-minute schedule's transaction** (how they first ran): a schedule's
  precheck would wait while an earlier publish's row locks are held. One keyed job each replaced it (point 6).
- **Reviewers chosen per request**: reviewers are those who may publish the item; nothing to keep in sync.
- **A separate AI change review in the reviews queue**: it was one queue and one comparison for every review, until the
  reviews left core; the AI's changes keep their own screen, which publishes and reverts.
- **A release partly published**: all or nothing in one transaction, so a campaign never goes half live.

## Threat model
Rows 1 to 12 are proven in the editorial plugin (`shade-plugin-editorial`: `test/server/schedules.test.ts`,
`reviews.test.ts` and `releases.test.ts`, and its e2e specs); the rest in core.

| Threat | Defence | Proven by |
| --- | --- | --- |
| A scheduled publish with rights the team member lost, or after they were deactivated | Runs as the team member with their rights at run time; fails visibly | `shade-plugin-editorial test/server/schedules.test.ts`: "cancels when the page is gone, and fails visibly when the editor was deactivated", "runs with the custom role the editor has then (decision 0010)" |
| Scheduling in the past, too far ahead, without drafts, or without the right | Refused | `schedules.test.ts`: "refuses times in the past or more than a year ahead, collections without drafts, and editors without the right" |
| Edits made after scheduling or adding going live unreviewed | The version saved when scheduled or added is published | `schedules.test.ts`: "publishes the version saved when it was scheduled; later edits wait (decision 0008)"; `shade-plugin-editorial test/server/releases.test.ts`: "publishes the version saved when an item was added; later edits wait (decision 0008)" |
| A review approving a different version than was reviewed | Approve publishes the submitted version, as the reviewer | `shade-plugin-editorial test/server/reviews.test.ts`: "a writer submits, a reviewer approves: the submitted version is published, by the reviewer"; e2e `reviews.spec.ts`: "a writer submits for review, a reviewer sends back and then approves" |
| Sending back without saying why, or two pending requests for one item | A comment is required; resubmitting replaces | `reviews.test.ts`: "sends back with a comment, which the writer sees; resubmitting replaces a pending request" |
| Submitting what can't be reviewed, or by someone who may not | Refused (CONFLICT, FORBIDDEN) | `reviews.test.ts`: "refuses what cannot be reviewed" |
| A plugin acting as itself using the review queue | The plugin role is refused | `reviews.test.ts`: "a writer submits, a reviewer approves: the submitted version is published, by the reviewer" (a plugin's actor gets FORBIDDEN for the queue) |
| A release half published | One transaction (`publishMany`); nothing goes live when one item fails | `releases.test.ts`: "publishes and unpublishes everything in it at once, with rebuilds and hooks after the commit", "publishes nothing when one item cannot go live, and says which and why"; e2e `releases.spec.ts`: "pages and an entry added to a release go live together" |
| An item with no publish permission going live in a release | Checked per item | `releases.test.ts`: "publishes nothing when one item cannot go live, and says which and why" (a custom role that may publish pages only) |
| The AI, MCP or a plugin managing releases | `editorial.releases.*` are `never-ai` and `never-plugin` | `releases.test.ts`: "keeps an item in one open release, and refuses the ai role" |
| A scheduled release running with rights the team member lost | Runs as the team member with their rights then | `releases.test.ts`: "goes live at a set time through the scheduler, as the editor who scheduled it" |
| A scheduled publish run twice by two replicas | One keyed job per schedule; the row is claimed before it runs | `schedules.test.ts`: "claims a schedule before it runs: two runs at once publish once, a stale claim is run again, a fresh one is not"; `shade/test/features/queue/server/plugin-jobs.test.ts`: "moves a waiting job by its key to a new time, and cancels it by its key (E4 D6: scheduled publishes as keyed jobs)" |
| The AI's changes going live unseen | They stay drafts; a person publishes them from the AI changes screen, as themselves | `shade/test/contract/ai-publish-guarantee.test.ts`: "refuses a direct publish to the AI and to every token it has", "refuses a batch publish to the AI and to every token it has"; `shade/test/features/ai/server/ai-changes.test.ts`; e2e `ai-changes.spec.ts`: "publishes a change an AI client made, as the person who approves it" |
| A later save taking a waiting version's data away (local styles) | `versionsAwaitingPublish` asks every plugin's `keptVersions`, with the row locked; CONFLICT when a save came in between | `shade/test/features/entries/server/waiting.test.ts`: "names what plugins wait to publish, for as long as they are loaded, each version once", "never keeps a version a save is replacing: `lockLatestVersion` waits for the save, so its caller sees the new version"; `shade/test/features/retention/server/retention.test.ts`: "keeps an old version a plugin took while the purge ran (concurrency pass)" |
| A slow check holding a pooled connection and row locks, so publishes queue | Prechecks before the transaction; CONFLICT when the entry was saved meanwhile | `shade/test/features/entries/server/publish-checks.test.ts`: "runs before the publish's transaction, on the version being published, …", "lets the entry save while its precheck runs, then refuses with CONFLICT; …", "prechecks each item of `publishMany` before its transaction, and runs `around` only after them" |
| A batch publish skipping the entry limit or a missing right | Each item's own publish service checks, as the actor | `shade/test/features/entries/server/entry-limits.test.ts`: "holds for a batch publish: `publishMany` counts as publishing, item by item" |

## Consequences
- The website plugin's pages, a plugin's own collections and core's collections share one workflow; plugins build on
  `versionsAwaitingPublish` and `publishPrechecks` ([0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md)).
- The website's theme shares it too: it is the `website-theme` entry, a singleton with drafts
  ([website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) point 5), so it is saved as a draft, published and kept in its
  history like a page, and the editorial plugin schedules it and puts it in a release (its tests use the singleton's
  id `1` for both). A release's preview on the site shows the home page in the release's theme version.
- The guide's entries and pages describe scheduling, reviews and releases, as the editorial plugin's.
- The AI changes screen stays in core: it shows the AI's changes, and a person publishes them from it (as themselves) or
  reverts them (old 0037).
- The publish services run inside `publishMany`'s transaction and hold back their rebuild requests and hooks until it
  commits.

## Revisit when
- A client needs reviewer emails, release rollback, or releases of media or settings.
- A site needs an overview of everything scheduled.
