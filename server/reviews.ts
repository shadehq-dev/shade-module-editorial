import { and, count, desc, eq, inArray } from 'drizzle-orm'
import type * as z from 'zod'
import {
  assertCan,
  assertMayChangeEntry,
  can,
  conflict,
  inTransaction,
  lockLatestVersion,
  normalizeUuid,
  notFound,
  parseInput,
  publishMany,
  recordAudit,
  teamMemberIdOf,
  validation,
  type PluginInboxItems,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import { ApproveReviewInput, EntryTarget, SendBackReviewInput, SubmitReviewInput, type ReviewRequest, type ReviewStatus } from '../shared/schema.ts'
import { addReviewMessage } from './comments.ts'
import { actionOn, assertPerson, entryState, namesOf, personOf } from './common.ts'
import { editorialReviewRequests as requests } from './editorial.sql.ts'

/*
 * Review requests (decision editorial:0001 points 8–13): a writer who may update but not publish submits the latest version of
 * an entry; those who may publish it approve (which publishes that version, as the reviewer) or send it back with a
 * comment, which is kept in the entry's review thread too. The AI's own changes are reviewed on SHADE's AI changes
 * screen, not here.
 */

type Row = typeof requests.$inferSelect

const stateOf = (ctx: ServiceContext, collection: string, id: string) =>
  entryState(ctx, collection, id, 'editorial.errors.liveNoReview', 'Entries of this collection are live when saved: there is nothing to review')

async function requestsOf(ctx: ServiceContext, rows: readonly Row[]): Promise<ReviewRequest[]> {
  const names = await namesOf(ctx, rows.flatMap(row => [row.submittedBy, row.reviewedBy]))
  return Promise.all(rows.map(async (row) => {
    const state = await stateOf(ctx, row.collection, row.entryId).catch(() => null)
    return {
      id: row.id,
      collection: row.collection,
      entryId: row.entryId,
      title: state?.title ?? '',
      versionId: row.versionId,
      publishedVersionId: state?.publishedVersionId ?? null,
      changedSince: row.status === 'pending' && !!state?.latestVersionId && state.latestVersionId !== row.versionId,
      status: row.status as ReviewStatus,
      note: row.note,
      comment: row.comment,
      submittedBy: personOf(names, row.submittedBy),
      reviewedBy: personOf(names, row.reviewedBy),
      createdAt: row.createdAt.toISOString(),
      decidedAt: row.decidedAt?.toISOString() ?? null
    }
  }))
}

/**
 * Submits the latest version of an entry for review.
 * - Permission: updating it (`collections.<slug>.update`), within the team member's entry limits. NOT_FOUND;
 *   VALIDATION for a collection without drafts or an entry not saved yet; CONFLICT when the latest version is already
 *   live, or when it was saved again while it was being submitted.
 * - Replaces a pending request for the same entry (superseded). Audit `editorial.reviews.submit`.
 */
export async function submitForReview(ctx: ServiceContext, input: z.input<typeof SubmitReviewInput>): Promise<ReviewRequest> {
  const { collection, id, note } = parseInput(SubmitReviewInput, input)
  assertCan(ctx.actor, actionOn(collection, 'update'))
  // Submitting is a change of the entry: within the team member's entry limits (decision 0010 point 19).
  await assertMayChangeEntry(ctx, collection, id, 'update')
  const state = await stateOf(ctx, collection, id)
  if (!state.latestVersionId) throw validation({ key: 'editorial.errors.saveFirst' }, 'Save the entry first')
  if (state.latestVersionId === state.publishedVersionId) throw conflict({ key: 'editorial.errors.nothingNewToReview' }, 'Nothing new to review: the latest version is already live')
  const row = await inTransaction(ctx, async ({ db: tx }) => {
    // Kept only while it is still the latest, the entry's row held until the request is in (`lockLatestVersion`).
    if (await lockLatestVersion(tx, collection, id) !== state.latestVersionId) throw conflict({ key: 'editorial.errors.savedAgain' }, 'This was saved again just now: try again')
    await tx.update(requests).set({ status: 'superseded', decidedAt: new Date() })
      .where(and(eq(requests.collection, collection), eq(requests.entryId, id), eq(requests.status, 'pending')))
    const [created] = await tx.insert(requests).values({ collection, entryId: id, versionId: state.latestVersionId!, note: note || null, submittedBy: teamMemberIdOf(ctx) }).returning()
    await recordAudit(tx, ctx, { action: 'editorial.reviews.submit', targetType: collection, targetId: id, summary: `Submitted "${state.title}" for review`, meta: { reviewId: created!.id, versionId: state.latestVersionId, ...(note ? { note } : {}) } })
    return created!
  })
  return (await requestsOf(ctx, [row]))[0]!
}

/** The review requests of one entry, newest first (the last ten). Permission: reading it. */
export async function listReviewRequests(ctx: ServiceContext, query: z.input<typeof EntryTarget>): Promise<ReviewRequest[]> {
  const { collection, id } = parseInput(EntryTarget, query)
  assertCan(ctx.actor, actionOn(collection, 'read'))
  const rows = await ctx.db.select().from(requests).where(and(eq(requests.collection, collection), eq(requests.entryId, id))).orderBy(desc(requests.createdAt)).limit(10)
  return requestsOf(ctx, rows)
}

/** The collections with pending requests that this reviewer may publish: their requests are the queue's. */
async function publishable(ctx: ServiceContext): Promise<string[]> {
  const waiting = await ctx.db.selectDistinct({ collection: requests.collection }).from(requests).where(eq(requests.status, 'pending'))
  return waiting.map(row => row.collection).filter(slug => can(ctx.actor, actionOn(slug, 'publish')))
}

/** The pending requests this reviewer may decide, filtered in SQL before any limit (decision editorial:0001 point 10). */
const pendingFor = (collections: readonly string[]) => and(eq(requests.status, 'pending'), inArray(requests.collection, [...collections]))

/** What waits for this reviewer: pending review requests (the oldest 200) of what they may publish, oldest first. Any signed-in team member. */
export async function getReviewQueue(ctx: ServiceContext): Promise<ReviewRequest[]> {
  assertPerson(ctx)
  const collections = await publishable(ctx)
  const rows = collections.length ? await ctx.db.select().from(requests).where(pendingFor(collections)).orderBy(requests.createdAt).limit(200) : []
  return requestsOf(ctx, rows)
}

/** How many requests wait for this reviewer, counted without loading them. */
export async function countReviewQueue(ctx: ServiceContext): Promise<number> {
  assertPerson(ctx)
  const collections = await publishable(ctx)
  if (!collections.length) return 0
  const [row] = await ctx.db.select({ total: count() }).from(requests).where(pendingFor(collections))
  return row?.total ?? 0
}

/**
 * The newest 20 requests waiting for this reviewer, for SHADE's Inbox (the `admin.inbox` source): the entry's title,
 * who submitted it and their note, each opening the review queue. Any signed-in team member.
 */
export async function reviewInbox(ctx: ServiceContext): Promise<PluginInboxItems> {
  assertPerson(ctx)
  const collections = await publishable(ctx)
  const rows = collections.length ? await ctx.db.select().from(requests).where(pendingFor(collections)).orderBy(desc(requests.createdAt)).limit(20) : []
  return {
    items: (await requestsOf(ctx, rows)).map((request) => {
      const detail = [request.submittedBy?.name, request.note].filter(Boolean).join(': ')
      return { id: request.id, title: request.title || request.collection, ...(detail ? { detail } : {}), at: request.createdAt, to: '/plugins/editorial/reviews' }
    })
  }
}

async function pendingRow(ctx: ServiceContext, id: string): Promise<Row> {
  const key = normalizeUuid(id)
  const [row] = key ? await ctx.db.select().from(requests).where(eq(requests.id, key)) : []
  if (!row) throw notFound({ key: 'editorial.errors.reviewNotFound' }, 'Review request not found')
  if (row.status !== 'pending') throw conflict({ key: 'editorial.errors.reviewDecided' }, 'This review request was already decided')
  return row
}

/** The reviewer may decide: they may publish the entry, within their entry limits. */
async function assertMayDecide(ctx: ServiceContext, row: Row): Promise<void> {
  assertCan(ctx.actor, actionOn(row.collection, 'publish'))
  await assertMayChangeEntry(ctx, row.collection, row.entryId, 'publish')
}

/**
 * Approves a review request: publishes the submitted version as the reviewer, in the same transaction as the decision
 * (SHADE's `publishMany`), so a withdrawal meanwhile leaves neither half done.
 * - Permission: publishing the entry. NOT_FOUND; CONFLICT when already decided; VALIDATION when the version cannot go
 *   live (the publish's own checks, as the issue of the one item).
 * - A comment goes to the entry's review thread too. Audit `editorial.reviews.approve`; the publish is the reviewer's.
 */
export async function approveReview(ctx: ServiceContext, id: string, input: z.input<typeof ApproveReviewInput> = {}): Promise<ReviewRequest> {
  // Nobody signed in is refused before the request is looked up (decision 0018).
  assertPerson(ctx)
  const { comment } = parseInput(ApproveReviewInput, input)
  const row = await pendingRow(ctx, id)
  await assertMayDecide(ctx, row)
  let updated: Row | undefined
  await publishMany(ctx, [{ key: row.id, collection: row.collection, id: row.entryId, action: 'publish', versionId: row.versionId }], {
    note: 'Approved review',
    around: async (tx, publish) => {
      const [changed] = await tx.update(requests).set({ status: 'approved', comment: comment || null, reviewedBy: teamMemberIdOf(ctx), decidedAt: new Date() })
        .where(and(eq(requests.id, row.id), eq(requests.status, 'pending'))).returning()
      if (!changed) throw conflict({ key: 'editorial.errors.reviewDecided' }, 'This review request was already decided')
      await publish()
      if (comment) await addReviewMessage(tx, ctx, row.collection, row.entryId, comment)
      await recordAudit(tx, ctx, { action: 'editorial.reviews.approve', targetType: row.collection, targetId: row.entryId, summary: 'Approved and published a review request', meta: { reviewId: row.id, versionId: row.versionId, ...(comment ? { comment } : {}) } })
      updated = changed
    }
  })
  return (await requestsOf(ctx, [updated!]))[0]!
}

/**
 * Sends a review request back with a comment, which becomes a message in the entry's review thread; nothing is
 * published. Permission: publishing the entry. Audit `editorial.reviews.send-back`.
 */
export async function sendBackReview(ctx: ServiceContext, id: string, input: z.input<typeof SendBackReviewInput>): Promise<ReviewRequest> {
  assertPerson(ctx)
  const { comment } = parseInput(SendBackReviewInput, input)
  const row = await pendingRow(ctx, id)
  await assertMayDecide(ctx, row)
  const updated = await inTransaction(ctx, async ({ db: tx }) => {
    const [changed] = await tx.update(requests).set({ status: 'sent-back', comment, reviewedBy: teamMemberIdOf(ctx), decidedAt: new Date() })
      .where(and(eq(requests.id, row.id), eq(requests.status, 'pending'))).returning()
    if (!changed) throw conflict({ key: 'editorial.errors.reviewDecided' }, 'This review request was already decided')
    await addReviewMessage(tx, ctx, row.collection, row.entryId, comment)
    await recordAudit(tx, ctx, { action: 'editorial.reviews.send-back', targetType: row.collection, targetId: row.entryId, summary: 'Sent a review request back', meta: { reviewId: row.id, comment } })
    return changed
  })
  return (await requestsOf(ctx, [updated]))[0]!
}

/** Withdraws a pending request: the team member who submitted it, or a reviewer. Audit `editorial.reviews.withdraw`. */
export async function withdrawReview(ctx: ServiceContext, id: string): Promise<ReviewRequest> {
  assertPerson(ctx)
  const row = await pendingRow(ctx, id)
  if (!(row.submittedBy && row.submittedBy === teamMemberIdOf(ctx))) await assertMayDecide(ctx, row)
  const updated = await inTransaction(ctx, async ({ db: tx }) => {
    const [changed] = await tx.update(requests).set({ status: 'withdrawn', decidedAt: new Date() })
      .where(and(eq(requests.id, row.id), eq(requests.status, 'pending'))).returning()
    if (!changed) throw conflict({ key: 'editorial.errors.reviewDecided' }, 'This review request was already decided')
    await recordAudit(tx, ctx, { action: 'editorial.reviews.withdraw', targetType: row.collection, targetId: row.entryId, summary: 'Withdrew a review request', meta: { reviewId: row.id } })
    return changed
  })
  return (await requestsOf(ctx, [updated]))[0]!
}

/** A deleted entry has nothing left to review: its pending requests are withdrawn (the plugin's `on`, as itself). */
export async function withdrawForDeleted(ctx: ServiceContext, collection: string, entryId: string): Promise<void> {
  await ctx.db.update(requests).set({ status: 'withdrawn', decidedAt: new Date() })
    .where(and(eq(requests.collection, collection), eq(requests.entryId, entryId), eq(requests.status, 'pending')))
}
