import * as z from 'zod'
import { Id } from '@shadestack/plugin-sdk/shared'

/*
 * The editorial plugin's input schemas and answers (SHADE decision 0012, moved out of core in batch E4): scheduled
 * publishing, review requests, releases, translation state and comment threads. Browser-safe: the admin's screens use
 * the types.
 */

/** An entry: its collection's slug and its id. */
const Target = {
  collection: z.string().min(1).max(100),
  id: z.string().min(1).max(100)
}
export const EntryTarget = z.object(Target)
export type EntryTarget = z.infer<typeof EntryTarget>

/** A team member as a screen shows who did something. */
export interface Person { id: string, name: string }

// ─── Scheduled publishing (decision 0012 points 5–11) ───────────────────────────────────────────────────────────

export const ScheduleAction = z.enum(['publish', 'unpublish'])
export type ScheduleAction = z.infer<typeof ScheduleAction>

export const ScheduleStatus = z.enum(['pending', 'running', 'done', 'failed', 'canceled'])
export type ScheduleStatus = z.infer<typeof ScheduleStatus>

/** What is scheduled: an entry of a collection with drafts, or a release (publish only). */
export const ScheduleTarget = z.discriminatedUnion('type', [
  z.object({ type: z.literal('entry'), ...Target }),
  z.object({ type: z.literal('release'), id: Id })
])
export type ScheduleTarget = z.infer<typeof ScheduleTarget>

export const CreateScheduleInput = z.object({
  target: ScheduleTarget,
  action: ScheduleAction,
  /** The day and time in the site's time zone. */
  date: z.iso.date(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 09:00')
})
export type CreateScheduleInput = z.infer<typeof CreateScheduleInput>

export const ScheduleQuery = z.object({
  type: z.enum(['entry', 'release']),
  collection: z.string().max(100).optional(),
  id: z.string().min(1).max(100)
})
export type ScheduleQuery = z.infer<typeof ScheduleQuery>

export interface Schedule {
  id: string
  target: ScheduleTarget
  action: ScheduleAction
  /** The instant it runs (ISO). */
  runAt: string
  /** The site's time zone, to show `runAt` in. */
  timeZone: string
  status: ScheduleStatus
  createdBy: Person | null
  createdAt: string
  ranAt: string | null
  /** Why it failed or was canceled. */
  error: string | null
  /** The version a publish puts live (null: unpublish, or a release). */
  versionId: string | null
  /** The entry was edited after scheduling: those edits are not part of it (only listed per item). */
  hasNewerEdits: boolean
}

/** A pending schedule as the dashboard lists it: what, when, and the entry's title (empty for one the reader may not read). */
export interface UpcomingSchedule {
  id: string
  target: ScheduleTarget
  action: ScheduleAction
  runAt: string
  title: string
}

// ─── Review requests (decision 0012 points 12–17) ───────────────────────────────────────────────────────────────

export const ReviewStatus = z.enum(['pending', 'approved', 'sent-back', 'withdrawn', 'superseded'])
export type ReviewStatus = z.infer<typeof ReviewStatus>

export const SubmitReviewInput = z.object({ ...Target, note: z.string().trim().max(500).optional() })
export type SubmitReviewInput = z.infer<typeof SubmitReviewInput>

export const ApproveReviewInput = z.object({ comment: z.string().trim().max(1000).optional() })
export type ApproveReviewInput = z.infer<typeof ApproveReviewInput>

export const SendBackReviewInput = z.object({ comment: z.string().trim().refine(value => value.length >= 1, { message: 'Required', params: { key: 'editorial.errors.required' } }).max(1000) })
export type SendBackReviewInput = z.infer<typeof SendBackReviewInput>

export interface ReviewRequest {
  id: string
  collection: string
  entryId: string
  /** The entry's title now. */
  title: string
  /** The version submitted for review. */
  versionId: string
  /** The version that is live now, if any: what the reviewer compares with. */
  publishedVersionId: string | null
  /** The entry was edited after it was submitted: approving publishes the submitted version, not the latest. */
  changedSince: boolean
  status: ReviewStatus
  note: string | null
  comment: string | null
  submittedBy: Person | null
  reviewedBy: Person | null
  createdAt: string
  decidedAt: string | null
}

// ─── Releases (decision 0012 points 18–23) ──────────────────────────────────────────────────────────────────────

export const ReleaseStatus = z.enum(['open', 'published'])
export type ReleaseStatus = z.infer<typeof ReleaseStatus>

export const ReleaseEntryAction = z.enum(['publish', 'unpublish'])
export type ReleaseEntryAction = z.infer<typeof ReleaseEntryAction>

export const CreateReleaseInput = z.object({
  name: z.string().trim().refine(value => value.length >= 1, { message: 'Required', params: { key: 'editorial.errors.required' } }).max(120),
  description: z.string().trim().max(1000).default('')
})
export type CreateReleaseInput = z.infer<typeof CreateReleaseInput>

export const UpdateReleaseInput = CreateReleaseInput
export type UpdateReleaseInput = z.infer<typeof UpdateReleaseInput>

export const ReleaseListQuery = z.object({ status: ReleaseStatus.optional() })
export type ReleaseListQuery = z.infer<typeof ReleaseListQuery>

export const AddToReleaseInput = EntryTarget.extend({ action: ReleaseEntryAction.default('publish') })
export type AddToReleaseInput = z.infer<typeof AddToReleaseInput>

export const PublishReleaseInput = z.object({ note: z.string().trim().max(500).optional() })
export type PublishReleaseInput = z.infer<typeof PublishReleaseInput>

/** A preview link of a release (SHADE's version-set previews): the frontend, the language, a share link's hours. */
export const ReleasePreviewInput = z.object({
  frontendId: z.uuid().optional(),
  locale: z.string().max(10).optional(),
  shareHours: z.number().int().min(1).max(168).optional()
})
export type ReleasePreviewInput = z.infer<typeof ReleasePreviewInput>

export interface ReleaseEntry {
  id: string
  collection: string
  entryId: string
  /** Empty when the entry was deleted, or the reader may not read it. */
  title: string
  action: ReleaseEntryAction
  /** The entry's state now: `draft`, `published`, or `missing` when it was deleted. */
  status: 'draft' | 'published' | 'missing'
  /** Whether its latest version differs from the live one. */
  hasUnpublishedChanges: boolean
  /** The version a publish puts live (null: unpublish). */
  versionId: string | null
  /** The entry was edited after it was added: those edits are not part of the release. */
  hasNewerEdits: boolean
  addedBy: Person | null
  addedAt: string
}

export interface Release {
  id: string
  name: string
  description: string
  status: ReleaseStatus
  itemCount: number
  /** The pending scheduled publish, if any. */
  scheduledAt: string | null
  scheduleId: string | null
  /** Why the last attempt to publish failed; cleared when it is published. */
  error: string | null
  createdBy: Person | null
  createdAt: string
  publishedBy: Person | null
  publishedAt: string | null
}

export interface ReleaseWithItems extends Release {
  items: ReleaseEntry[]
}

/** The open release an entry is in, for its editor. */
export interface ReleaseMembership {
  release: { id: string, name: string, scheduledAt: string | null }
  item: { id: string, action: ReleaseEntryAction }
}

// ─── Translation state (decision 0005 point 7.1) ────────────────────────────────────────────────────────────────

export const TranslationDoneInput = z.object({
  /** One of the site's other languages. */
  locale: z.string().min(1).max(20),
  /** A translatable field of the entry, as the entry reads (`title`, `items.0.label`). */
  path: z.string().min(1).max(300)
})
export type TranslationDoneInput = z.infer<typeof TranslationDoneInput>

/** An entry's out-of-date fields, per language (as the entry reads: repeater items by position). */
export interface OutdatedTranslations {
  languages: { locale: string, paths: string[] }[]
}

/** The entry list's column: one page's ids, or a filter (`outdated`). */
export const ColumnQuery = z.object({
  collection: z.string().min(1).max(100),
  ids: z.string().max(40_000).optional(),
  filter: z.enum(['outdated']).optional()
})
export type ColumnQuery = z.infer<typeof ColumnQuery>

// ─── Comment threads (KA15) ─────────────────────────────────────────────────────────────────────────────────────

export const COMMENT_MAX = 4000

const Body = z.string().trim().refine(value => value.length >= 1, { message: 'Required', params: { key: 'editorial.errors.required' } }).max(COMMENT_MAX)
const Mentions = z.array(Id).max(20).default([])

export const CreateThreadInput = z.object({ ...Target, fieldPath: z.string().min(1).max(300).optional(), body: Body, mentions: Mentions })
export type CreateThreadInput = z.infer<typeof CreateThreadInput>

export const CommentInput = z.object({ body: Body, mentions: Mentions })
export type CommentInput = z.infer<typeof CommentInput>

export const ResolveInput = z.object({ resolved: z.boolean() })
export type ResolveInput = z.infer<typeof ResolveInput>

export interface Comment {
  id: string
  body: string
  author: Person | null
  mentions: Person[]
  createdAt: string
  editedAt: string | null
}

export interface Thread {
  id: string
  collection: string
  entryId: string
  fieldPath: string | null
  kind: 'comment' | 'review'
  resolvedAt: string | null
  resolvedBy: Person | null
  createdBy: Person | null
  createdAt: string
  /** The first starts the thread; the rest are its replies. */
  comments: Comment[]
}
