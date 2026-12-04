import { defineModule } from '@shadestack/module-sdk/server'
import { EDITORIAL_ACTIONS } from './shared/actions.ts'
import {
  editorialComments,
  editorialOutdatedTranslations,
  editorialReleaseEntries,
  editorialReleases,
  editorialReviewRequests,
  editorialSchedules,
  editorialTextMarks,
  editorialThreads,
  editorialTrashedEntries
} from './server/editorial.sql.ts'
import { keptVersions } from './server/kept-versions.ts'
import { editorialTools } from './server/mcp.ts'
import { releaseSets } from './server/previews.ts'
import { withdrawForDeleted } from './server/reviews.ts'
import { routes } from './server/routes.ts'
import { PUBLISH_JOB, runPublishJob, type PublishJob } from './server/schedule-jobs.ts'
import { trackSave } from './server/translations.ts'
import { forgetTrashed, noteRestored, noteTrashed } from './server/trash.ts'

export * from './shared/schema.ts'

/**
 * Editorial work around SHADE's drafts and versions (SHADE decision editorial:0001, moved out of core in batch E4): scheduled
 * publishing, review requests, releases that go live together, per-field translation state and comment threads on
 * entries, with their admin screens and MCP tools. Core keeps drafts, versions, publishing and previews; this module
 * builds on its extension points (`publishMany`, kept versions, the entry editor's slots, version-set previews, keyed
 * jobs and member runs).
 */
export default defineModule({
  name: 'editorial',
  version: '0.1.0',
  shade: '^0.1.0-next.0',
  description: 'Scheduled publishing, review requests, releases, translation state and comment threads for entries.',

  // What it may do (SHADE decision 0011): its admin routes; one keyed job per pending schedule; hearing entries saved
  // and deleted (translation state, reviews withdrawn); its pages, widgets and the entry editor's slots.
  capabilities: {
    http: {},
    queue: { queues: { [PUBLISH_JOB]: { retries: 5, backoffMs: 60_000, concurrency: 2, timeoutMs: 55_000 } }, data: { purpose: 'editorial.privacy.jobs', personal: 'none' } },
    subscribe: {},
    adminPlaces: {}
  },

  db: {
    tables: { editorialSchedules, editorialReviewRequests, editorialReleases, editorialReleaseEntries, editorialOutdatedTranslations, editorialTextMarks, editorialThreads, editorialComments, editorialTrashedEntries },
    migrationsFolder: 'migrations'
  },

  server: { routes },

  // A pending schedule's job: run at its time as the team member who scheduled it.
  jobs: [{ name: PUBLISH_JOB, run: (ctx, data: PublishJob) => runPublishJob(ctx, data) }],

  // The versions its open releases, pending schedules and review requests wait to publish (SHADE's retention keeps them).
  keptVersions: { tables: [editorialReleaseEntries, editorialReleases, editorialReviewRequests, editorialSchedules], versions: keptVersions },

  // A release's preview link, read as the link's maker.
  previewSets: releaseSets,

  on: {
    // Translation state follows every save (in the language saved), and a save after the trash is a restore.
    'entries.entry.saved': async (ctx, event) => {
      if (event.data.change === 'restore') await noteRestored(ctx.db, event.data.collection, event.subject.id)
      await trackSave(ctx, event.data.collection, event.data.entry, event.data.locale)
    },
    // A deleted entry has nothing left to review; what the module keeps beside it waits for the trash's retention.
    'entries.entry.deleted': async (ctx, event) => {
      await withdrawForDeleted(ctx, event.data.collection, event.subject.id)
      await noteTrashed(ctx.db, event.data.collection, event.subject.id)
    }
  },

  admin: {
    locales: 'admin/locales',
    pages: [
      { path: '/modules/editorial/reviews', name: 'editorial-reviews', file: 'admin/ReviewsPage.vue' },
      { path: '/modules/editorial/releases', name: 'editorial-releases', file: 'admin/ReleasesPage.vue' },
      { path: '/modules/editorial/releases/:id', name: 'editorial-release', file: 'admin/ReleasePage.vue' }
    ],
    sidebar: [
      { label: 'editorial.sidebar.reviews', icon: 'i-lucide-list-checks', to: '/modules/editorial/reviews', requires: 'content.read', badge: '/badge', section: 'content' },
      { label: 'editorial.sidebar.releases', icon: 'i-lucide-package', to: '/modules/editorial/releases', requires: 'editorial.releases.read', section: 'content' }
    ],
    // What waits: the review requests this reviewer may decide, in SHADE's Inbox.
    inbox: [
      { id: 'reviews', label: 'editorial.sidebar.reviews', icon: 'i-lucide-list-checks', requires: 'content.read', count: '/reviews/count', items: '/reviews/inbox', to: '/modules/editorial/reviews' }
    ],
    widgets: [
      { id: 'waiting-for-review', label: 'editorial.widgets.reviews', description: 'editorial.widgets.reviewsDescription', file: 'admin/ReviewsWidget.vue', requires: 'content.read', size: 'medium', sizes: ['small', 'medium'] },
      { id: 'scheduled', label: 'editorial.widgets.scheduled', description: 'editorial.widgets.scheduledDescription', file: 'admin/ScheduledWidget.vue', requires: 'content.read', size: 'medium', sizes: ['small', 'medium'] }
    ],
    entryActions: [
      { id: 'schedule', file: 'admin/ScheduleAction.vue', requires: 'content.read' },
      { id: 'release', file: 'admin/ReleaseAction.vue', requires: 'editorial.releases.manage' },
      { id: 'review-submit', file: 'admin/ReviewSubmitAction.vue', requires: 'content.read' }
    ],
    // Translation state and comment threads beside every collection's editor; their chips say the state in short.
    panels: [
      { id: 'translations', label: 'editorial.panels.translations', file: 'admin/TranslationsPanel.vue', requires: 'content.read' },
      { id: 'comments', label: 'editorial.panels.comments', file: 'admin/CommentsPanel.vue', requires: 'content.read' }
    ],
    entryChips: [
      { id: 'release', file: 'admin/ReleaseChip.vue', requires: 'editorial.releases.read' },
      { id: 'review', file: 'admin/ReviewChip.vue', requires: 'content.read' },
      { id: 'translations', file: 'admin/TranslationsChip.vue', requires: 'content.read' },
      { id: 'comments', file: 'admin/CommentsChip.vue', requires: 'content.read' }
    ],
    entryColumns: [
      {
        id: 'translations',
        label: 'editorial.column.translations',
        route: '/translations/column',
        requires: 'content.read',
        filter: { label: 'editorial.column.filter', options: [{ value: 'outdated', label: 'editorial.column.outdated' }] }
      }
    ]
  },

  // Tools for an AI assistant: reading, submitting for review and commenting; nothing that publishes.
  mcp: { tools: editorialTools },

  // Releases are editors' work, as core's were; the AI holds only its tools' actions.
  permissions: {
    actions: EDITORIAL_ACTIONS,
    grants: { editor: ['editorial.releases.read', 'editorial.releases.manage'], ai: ['editorial.ai.read', 'editorial.ai.write'] }
  },

  // The translation state and comment threads of entries in SHADE's trash, as long as the trash keeps them by default.
  retention: [
    {
      key: 'trashed',
      label: 'editorial.retention.trashed',
      help: 'editorial.retention.trashedHelp',
      defaultDays: 30,
      minDays: 1,
      purge: (db, before) => forgetTrashed(db, before)
    }
  ]
})
