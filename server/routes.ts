import { type ModuleRequest, type ModuleRoute } from '@shadestack/module-sdk/server'
import {
  AddToReleaseInput,
  ApproveReviewInput,
  ColumnQuery,
  CommentInput,
  CreateReleaseInput,
  CreateScheduleInput,
  CreateThreadInput,
  EntryTarget,
  PublishReleaseInput,
  ReleaseListQuery,
  ReleasePreviewInput,
  ResolveInput,
  ScheduleQuery,
  SendBackReviewInput,
  SubmitReviewInput,
  TranslationDoneInput,
  UpdateReleaseInput
} from '../shared/schema.ts'
import { countMentions, createThread, deleteComment, editComment, listThreads, mentionable, replyToThread, resolveThread } from './comments.ts'
import { createReleasePreview, listReleasePreviewShares, revokeReleasePreviewShare } from './previews.ts'
import { addToRelease, createRelease, deleteRelease, getRelease, listReleases, publishRelease, releaseOfItem, removeFromRelease, updateRelease } from './releases.ts'
import { approveReview, countReviewQueue, getReviewQueue, listReviewRequests, reviewInbox, sendBackReview, submitForReview, withdrawReview } from './reviews.ts'
import { cancelSchedule, createSchedule, listSchedules, listUpcoming } from './schedules.ts'
import { markTranslationDone, outdatedOf, translationColumn } from './translations.ts'

/*
 * Thin: parse, call the service, return. Every route is a session route of the admin (`/api/packages/editorial/*`),
 * run with the team member's own rights; each service checks them. Scheduling starts a member run, so it takes a
 * signed-in session, never a token.
 */

/** A query parameter as one string (the first, when it is given more than once). */
const q = (request: ModuleRequest, name: string): string | undefined => {
  const value = request.query[name]
  return Array.isArray(value) ? value[0] : value
}
const param = (request: ModuleRequest, name: string) => request.params[name] ?? ''
const entryQuery = (request: ModuleRequest) => ({ collection: q(request, 'collection') ?? '', id: q(request, 'id') ?? '' })

export const routes: ModuleRoute[] = [
  // ── Scheduled publishing ──
  { method: 'GET', path: '/schedules/upcoming', doc: { summary: 'The next pending schedules of what you may read, for the dashboard' }, handler: ctx => listUpcoming(ctx) },
  { method: 'GET', path: '/schedules', doc: { summary: 'The schedules of one entry or release: pending first, then the last ten that ran', query: ScheduleQuery }, handler: (ctx, request) => listSchedules(ctx, { type: q(request, 'type') as 'entry', collection: q(request, 'collection'), id: q(request, 'id') ?? '' }) },
  { method: 'POST', path: '/schedules', doc: { summary: 'Schedules a publish or unpublish at a day and time in the site\'s time zone (a signed-in session only)', body: CreateScheduleInput }, handler: (ctx, request) => createSchedule(ctx, request.body as never) },
  { method: 'POST', path: '/schedules/:id/cancel', doc: { summary: 'Cancels a pending schedule' }, handler: (ctx, request) => cancelSchedule(ctx, param(request, 'id')) },

  // ── Review requests ──
  { method: 'GET', path: '/reviews', doc: { summary: 'The review requests waiting for you, oldest first' }, handler: ctx => getReviewQueue(ctx) },
  { method: 'GET', path: '/reviews/count', doc: { summary: 'How many review requests wait for you' }, handler: async ctx => ({ count: await countReviewQueue(ctx) }) },
  { method: 'GET', path: '/reviews/inbox', doc: { summary: 'The newest review requests waiting for you, as SHADE\'s Inbox lists them' }, handler: ctx => reviewInbox(ctx) },
  { method: 'GET', path: '/reviews/for', doc: { summary: 'The review requests of one entry, newest first', query: EntryTarget }, handler: (ctx, request) => listReviewRequests(ctx, entryQuery(request)) },
  { method: 'POST', path: '/reviews', doc: { summary: 'Submits the latest version of an entry for review', body: SubmitReviewInput }, handler: (ctx, request) => submitForReview(ctx, request.body as never) },
  { method: 'POST', path: '/reviews/:id/approve', doc: { summary: 'Approves a review request: publishes the submitted version', body: ApproveReviewInput }, handler: (ctx, request) => approveReview(ctx, param(request, 'id'), (request.body ?? {}) as never) },
  { method: 'POST', path: '/reviews/:id/send-back', doc: { summary: 'Sends a review request back with a comment', body: SendBackReviewInput }, handler: (ctx, request) => sendBackReview(ctx, param(request, 'id'), request.body as never) },
  { method: 'POST', path: '/reviews/:id/withdraw', doc: { summary: 'Withdraws a pending review request' }, handler: (ctx, request) => withdrawReview(ctx, param(request, 'id')) },
  { method: 'GET', path: '/badge', doc: { summary: 'What waits for you: review requests, and open comment threads that mention you' }, handler: async ctx => ({ count: await countReviewQueue(ctx) + await countMentions(ctx) }) },

  // ── Releases ──
  { method: 'GET', path: '/releases', doc: { summary: 'Open releases, then the last 20 published', query: ReleaseListQuery }, handler: (ctx, request) => listReleases(ctx, { status: q(request, 'status') as never }) },
  { method: 'POST', path: '/releases', doc: { summary: 'Creates an open release', body: CreateReleaseInput }, handler: (ctx, request) => createRelease(ctx, request.body as never) },
  { method: 'GET', path: '/releases/for', doc: { summary: 'The open release an entry is in, if any', query: EntryTarget }, handler: (ctx, request) => releaseOfItem(ctx, entryQuery(request)) },
  { method: 'GET', path: '/releases/:id', doc: { summary: 'A release with its items' }, handler: (ctx, request) => getRelease(ctx, param(request, 'id')) },
  { method: 'PUT', path: '/releases/:id', doc: { summary: 'Renames an open release or changes its description', body: UpdateReleaseInput }, handler: (ctx, request) => updateRelease(ctx, param(request, 'id'), request.body as never) },
  { method: 'DELETE', path: '/releases/:id', doc: { summary: 'Deletes an open release; its entries stay as they are' }, handler: async (ctx, request) => { await deleteRelease(ctx, param(request, 'id')); return { ok: true } } },
  { method: 'POST', path: '/releases/:id/items', doc: { summary: 'Adds an entry to an open release', body: AddToReleaseInput }, handler: (ctx, request) => addToRelease(ctx, param(request, 'id'), request.body as never) },
  { method: 'DELETE', path: '/releases/:id/items/:item', doc: { summary: 'Takes an item out of an open release' }, handler: (ctx, request) => removeFromRelease(ctx, param(request, 'id'), param(request, 'item')) },
  { method: 'POST', path: '/releases/:id/publish', doc: { summary: 'Publishes every item of a release at once, all or nothing', body: PublishReleaseInput }, handler: (ctx, request) => publishRelease(ctx, param(request, 'id'), (request.body ?? {}) as never) },
  { method: 'POST', path: '/releases/:id/preview', doc: { summary: 'A preview link of an open release on a frontend with a preview route', body: ReleasePreviewInput }, handler: (ctx, request) => createReleasePreview(ctx, param(request, 'id'), (request.body ?? {}) as never) },
  { method: 'GET', path: '/releases/:id/preview-shares', doc: { summary: 'A release\'s share links that have not expired' }, handler: (ctx, request) => listReleasePreviewShares(ctx, param(request, 'id')) },
  { method: 'DELETE', path: '/preview-shares/:id', doc: { summary: 'Revokes a release\'s share link' }, handler: async (ctx, request) => { await revokeReleasePreviewShare(ctx, param(request, 'id')); return { ok: true } } },

  // ── Translation state ──
  { method: 'GET', path: '/translations', doc: { summary: 'An entry\'s out-of-date fields per language', query: EntryTarget }, handler: (ctx, request) => outdatedOf(ctx, entryQuery(request)) },
  { method: 'POST', path: '/translations/done', doc: { summary: 'Marks one out-of-date translated field as done', body: EntryTarget.extend(TranslationDoneInput.shape) }, handler: (ctx, request) => {
    const body = (request.body ?? {}) as Record<string, unknown>
    return markTranslationDone(ctx, String(body.collection ?? ''), String(body.id ?? ''), { locale: body.locale as string, path: body.path as string })
  } },
  { method: 'GET', path: '/translations/column', doc: { summary: 'The entry list\'s column: languages out of date per entry, or the ids of entries with any', query: ColumnQuery }, handler: (ctx, request) => translationColumn(ctx, { collection: q(request, 'collection') ?? '', ids: q(request, 'ids'), filter: q(request, 'filter') as never }) },

  // ── Comment threads ──
  { method: 'GET', path: '/threads', doc: { summary: 'An entry\'s comment threads, oldest first', query: EntryTarget }, handler: (ctx, request) => listThreads(ctx, entryQuery(request)) },
  { method: 'POST', path: '/threads', doc: { summary: 'Starts a comment thread on an entry or one of its fields', body: CreateThreadInput }, handler: (ctx, request) => createThread(ctx, request.body as never) },
  { method: 'POST', path: '/threads/:id/comments', doc: { summary: 'Replies in a thread', body: CommentInput }, handler: (ctx, request) => replyToThread(ctx, param(request, 'id'), request.body as never) },
  { method: 'PUT', path: '/threads/:id/resolved', doc: { summary: 'Resolves or reopens a thread', body: ResolveInput }, handler: (ctx, request) => resolveThread(ctx, param(request, 'id'), request.body as never) },
  { method: 'PUT', path: '/comments/:id', doc: { summary: 'Changes your own comment', body: CommentInput }, handler: (ctx, request) => editComment(ctx, param(request, 'id'), request.body as never) },
  { method: 'DELETE', path: '/comments/:id', doc: { summary: 'Deletes your own comment (an admin: any)' }, handler: async (ctx, request) => { await deleteComment(ctx, param(request, 'id')); return { ok: true } } },
  { method: 'GET', path: '/mentionable', doc: { summary: 'The team members a comment can mention' }, handler: ctx => mentionable(ctx) }
]
