import { sql } from 'drizzle-orm'
import { check, index, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, teamMemberReference } from '@shadestack/plugin-sdk/server'

/*
 * The editorial plugin's tables (SHADE decision editorial:0001, moved out of core in batch E4). Entries are named by their
 * collection's slug and their id as text, without a foreign key: a collection's tables are core's or another plugin's.
 */

/**
 * Scheduled publishing (decision editorial:0001 points 1–11): an entry published or unpublished, or a release published, at
 * `run_at` by the plugin's keyed job `publish`, as the team member who scheduled it (SHADE's member run, decision 0010
 * point 11). At most one pending publish and one pending unpublish per item.
 */
export const editorialSchedules = pgTable('editorial_schedules', {
  id: id(),
  /** `entry` or `release`. */
  targetType: text('target_type').notNull(),
  /** The entry's collection; empty for a release. */
  collection: text('collection').notNull().default(''),
  targetId: text('target_id').notNull(),
  /** `publish` or `unpublish`. */
  action: text('action').notNull(),
  /** The version a publish puts live: the latest when it was scheduled. Null: unpublish, or a release. */
  versionId: text('version_id'),
  runAt: timestamp('run_at', { withTimezone: true }).notNull(),
  /**
   * `pending`, `running` (claimed by its job, at `claimed_at`: a try that crashed leaves it, and the job takes it again
   * after `RUNNING_GIVES_UP_MS`), `done`, `failed` or `canceled`.
   */
  status: text('status').notNull().default('pending'),
  /** SHADE's member run the job publishes under (`startMemberRun`); ended once the schedule ran or was canceled. */
  memberRun: uuid('member_run'),
  createdBy: teamMemberReference('created_by'),
  createdAt: createdAt(),
  claimedAt: timestamp('claimed_at', { withTimezone: true }),
  ranAt: timestamp('ran_at', { withTimezone: true }),
  error: text('error')
}, t => [
  check('editorial_schedules_status_check', sql`${t.status} in ('pending', 'running', 'done', 'failed', 'canceled')`),
  uniqueIndex('editorial_schedules_pending_idx').on(t.targetType, t.collection, t.targetId, t.action).where(sql`${t.status} = 'pending'`),
  index('editorial_schedules_due_idx').on(t.runAt).where(sql`${t.status} = 'pending'`)
])

/**
 * Review requests (decision editorial:0001 points 8–17): a version of an entry submitted for review, and the reviewer's
 * decision. At most one pending request per entry.
 */
export const editorialReviewRequests = pgTable('editorial_review_requests', {
  id: id(),
  collection: text('collection').notNull(),
  entryId: text('entry_id').notNull(),
  versionId: uuid('version_id').notNull(),
  /** `pending`, `approved`, `sent-back`, `withdrawn` or `superseded`. */
  status: text('status').notNull().default('pending'),
  note: text('note'),
  /** The reviewer's comment (required to send back); it is also a message in the entry's review thread. */
  comment: text('comment'),
  submittedBy: teamMemberReference('submitted_by'),
  reviewedBy: teamMemberReference('reviewed_by'),
  createdAt: createdAt(),
  decidedAt: timestamp('decided_at', { withTimezone: true })
}, t => [
  check('editorial_review_requests_status_check', sql`${t.status} in ('pending', 'approved', 'sent-back', 'withdrawn', 'superseded')`),
  uniqueIndex('editorial_review_requests_pending_idx').on(t.collection, t.entryId).where(sql`${t.status} = 'pending'`),
  index('editorial_review_requests_entry_idx').on(t.collection, t.entryId)
])

/**
 * Releases (decision editorial:0001 points 14–23): entries published or unpublished together, in one transaction. A release is
 * `open` until it is published; `error` keeps why the last attempt failed.
 */
export const editorialReleases = pgTable('editorial_releases', {
  id: id(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  /** `open` or `published`. */
  status: text('status').notNull().default('open'),
  error: text('error'),
  createdBy: teamMemberReference('created_by'),
  createdAt: createdAt(),
  publishedBy: teamMemberReference('published_by'),
  publishedAt: timestamp('published_at', { withTimezone: true })
}, t => [
  check('editorial_releases_status_check', sql`${t.status} in ('open', 'published')`),
  index('editorial_releases_status_idx').on(t.status, t.createdAt)
])

/** What a release publishes or unpublishes: an entry, once per release. */
export const editorialReleaseEntries = pgTable('editorial_release_entries', {
  id: id(),
  releaseId: uuid('release_id').notNull().references(() => editorialReleases.id, { onDelete: 'cascade' }),
  collection: text('collection').notNull(),
  entryId: text('entry_id').notNull(),
  /** `publish` or `unpublish`. */
  action: text('action').notNull().default('publish'),
  /** The version a publish puts live: the latest when it was added. Null: unpublish. */
  versionId: text('version_id'),
  addedBy: teamMemberReference('added_by'),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  check('editorial_release_entries_action_check', sql`${t.action} in ('publish', 'unpublish')`),
  uniqueIndex('editorial_release_entries_item_idx').on(t.releaseId, t.collection, t.entryId),
  index('editorial_release_entries_entry_idx').on(t.collection, t.entryId)
])

/**
 * The translated fields that are out of date (decision 0008 point 7.1): the default language's text of the field
 * changed after the translation was last saved or marked as done. One row per entry, language and field; no row means
 * up to date. The field's path names repeater items by their place (`items.0.label`).
 */
export const editorialOutdatedTranslations = pgTable('editorial_outdated_translations', {
  collection: text('collection').notNull(),
  /** The entry's id, lowercase. */
  entryId: text('entry_id').notNull(),
  locale: text('locale').notNull(),
  path: text('path').notNull()
}, t => [primaryKey({ columns: [t.collection, t.entryId, t.locale, t.path] })])

/**
 * A fingerprint of each translatable text as the plugin last saw it saved, per language (`''` the default language):
 * what tells a save that changed a field from one that didn't, since collections without drafts keep no versions.
 */
export const editorialTextMarks = pgTable('editorial_text_marks', {
  collection: text('collection').notNull(),
  entryId: text('entry_id').notNull(),
  /** The language; `''` for the default one. */
  locale: text('locale').notNull(),
  path: text('path').notNull(),
  /** SHA-256 of the text, base64url. */
  hash: text('hash').notNull()
}, t => [primaryKey({ columns: [t.collection, t.entryId, t.locale, t.path] })])

/**
 * Comment threads on an entry (KA15), on the entry as a whole or one field (`field_path`): `comment` threads team
 * members start, and the entry's `review` thread, where what a reviewer says when sending it back is kept.
 */
export const editorialThreads = pgTable('editorial_threads', {
  id: id(),
  collection: text('collection').notNull(),
  entryId: text('entry_id').notNull(),
  fieldPath: text('field_path'),
  /** `comment` or `review`. */
  kind: text('kind').notNull().default('comment'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolvedBy: teamMemberReference('resolved_by'),
  createdBy: teamMemberReference('created_by'),
  createdAt: createdAt()
}, t => [
  check('editorial_threads_kind_check', sql`${t.kind} in ('comment', 'review')`),
  index('editorial_threads_entry_idx').on(t.collection, t.entryId, t.createdAt)
])

/** A thread's messages, oldest first: the first starts it, the rest are its replies (one level). */
export const editorialComments = pgTable('editorial_comments', {
  id: id(),
  threadId: uuid('thread_id').notNull().references(() => editorialThreads.id, { onDelete: 'cascade' }),
  /** At most 4000 characters. */
  body: text('body').notNull(),
  authorId: teamMemberReference('author_id'),
  /** The team members it mentions (`@`), by id. */
  mentions: uuid('mentions').array().notNull().default(sql`'{}'::uuid[]`),
  createdAt: createdAt(),
  editedAt: timestamp('edited_at', { withTimezone: true })
}, t => [
  check('editorial_comments_body_check', sql`char_length(${t.body}) between 1 and 4000`),
  index('editorial_comments_thread_idx').on(t.threadId, t.createdAt)
])

/**
 * Entries moved to the trash (heard on `entries.entry.deleted`), until they are saved again (restored) or the
 * retention kind `trashed` forgets their translation state and comment threads, as long after as SHADE's trash keeps
 * them by default: SHADE sends no event when it deletes an entry for good.
 */
export const editorialTrashedEntries = pgTable('editorial_trashed_entries', {
  collection: text('collection').notNull(),
  entryId: text('entry_id').notNull(),
  trashedAt: timestamp('trashed_at', { withTimezone: true }).notNull().defaultNow()
}, t => [primaryKey({ columns: [t.collection, t.entryId] })])
