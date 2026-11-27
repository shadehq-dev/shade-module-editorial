import { and, asc, count, desc, eq, inArray } from 'drizzle-orm'
import type * as z from 'zod'
import {
  assertCan,
  conflict,
  inTransaction,
  isShadeError,
  lockKey,
  lockLatestVersion,
  normalizeUuid,
  notFound,
  parseInput,
  publishMany,
  recordAudit,
  teamMemberIdOf,
  validation,
  type DbOrTx,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import '../shared/actions.ts'
import {
  AddToReleaseInput,
  CreateReleaseInput,
  EntryTarget,
  PublishReleaseInput,
  ReleaseListQuery,
  UpdateReleaseInput,
  type Release,
  type ReleaseEntry,
  type ReleaseEntryAction,
  type ReleaseMembership,
  type ReleaseStatus,
  type ReleaseWithItems
} from '../shared/schema.ts'
import { actionOn, entryState, namesOf, personOf, type EntryState } from './common.ts'
import { editorialReleaseEntries as items, editorialReleases as releases, editorialSchedules as schedules } from './editorial.sql.ts'
import { cancelScheduleJob, endScheduleRun } from './schedule-jobs.ts'

/*
 * Releases (decision editorial:0001 points 14–19): entries published or unpublished together, now or at a set time (a schedule
 * whose target is the release), all or nothing: every item goes live in one transaction (SHADE's `publishMany`).
 */

const READ = 'editorial.releases.read'
const MANAGE = 'editorial.releases.manage'

type Row = typeof releases.$inferSelect
type ItemRow = typeof items.$inferSelect

const stateOf = (ctx: ServiceContext, collection: string, id: string) =>
  entryState(ctx, collection, id, 'editorial.errors.liveNoRelease', 'Entries of this collection are live when saved: they cannot be in a release')

/** Pending scheduled publishes per release. */
async function schedulesOf(ctx: ServiceContext, ids: readonly string[]): Promise<Map<string, { id: string, runAt: Date }>> {
  if (!ids.length) return new Map()
  const s = schedules
  const rows = await ctx.db.select({ id: s.id, targetId: s.targetId, runAt: s.runAt }).from(s)
    .where(and(eq(s.targetType, 'release'), eq(s.status, 'pending'), inArray(s.targetId, [...ids])))
  return new Map(rows.map(row => [row.targetId, { id: row.id, runAt: row.runAt }]))
}

async function releasesOf(ctx: ServiceContext, rows: readonly Row[]): Promise<Release[]> {
  const ids = rows.map(row => row.id)
  const counts = ids.length
    ? await ctx.db.select({ releaseId: items.releaseId, n: count() }).from(items).where(inArray(items.releaseId, ids)).groupBy(items.releaseId)
    : []
  const countOf = new Map(counts.map(row => [row.releaseId, Number(row.n)]))
  const pending = await schedulesOf(ctx, ids)
  const names = await namesOf(ctx, rows.flatMap(row => [row.createdBy, row.publishedBy]))
  return rows.map(row => ({
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status as ReleaseStatus,
    itemCount: countOf.get(row.id) ?? 0,
    scheduledAt: pending.get(row.id)?.runAt.toISOString() ?? null,
    scheduleId: pending.get(row.id)?.id ?? null,
    error: row.error,
    createdBy: personOf(names, row.createdBy),
    createdAt: row.createdAt.toISOString(),
    publishedBy: personOf(names, row.publishedBy),
    publishedAt: row.publishedAt?.toISOString() ?? null
  }))
}

async function rowOf(ctx: ServiceContext, id: string): Promise<Row> {
  // An id that is no uuid finds nothing, as an unknown one does (never a database error).
  const key = normalizeUuid(id)
  const [row] = key ? await ctx.db.select().from(releases).where(eq(releases.id, key)) : []
  if (!row) throw notFound({ key: 'editorial.errors.releaseNotFound' }, 'Release not found')
  return row
}

function assertOpen(row: Row): void {
  if (row.status !== 'open') throw conflict({ key: 'editorial.errors.releasePublished' }, 'This release is already published')
}

/**
 * The release, locked for this transaction and still open: a change to it waits for a publish that holds it, and
 * then finds it published (CONFLICT), so nothing is added to, taken from or deleted with a release that went live.
 */
export async function lockOpen(tx: DbOrTx, id: string): Promise<Row> {
  const [locked] = await tx.select().from(releases).where(eq(releases.id, id)).for('update')
  if (!locked) throw notFound({ key: 'editorial.errors.releaseNotFound' }, 'Release not found')
  assertOpen(locked)
  return locked
}

/** The open release an entry is in, read on `db` (inside a transaction: after the item's lock). */
async function openReleaseOf(db: DbOrTx, collection: string, id: string): Promise<{ name: string } | undefined> {
  const [row] = await db.select({ name: releases.name }).from(items)
    .innerJoin(releases, eq(releases.id, items.releaseId))
    .where(and(eq(items.collection, collection), eq(items.entryId, id), eq(releases.status, 'open')))
  return row
}

/** Open releases first (newest first), then the last 20 published. Permission: `editorial.releases.read`. */
export async function listReleases(ctx: ServiceContext, query: z.input<typeof ReleaseListQuery> = {}): Promise<Release[]> {
  assertCan(ctx.actor, READ)
  const { status } = parseInput(ReleaseListQuery, query)
  const open = status === 'published' ? [] : await ctx.db.select().from(releases).where(eq(releases.status, 'open')).orderBy(desc(releases.createdAt))
  const published = status === 'open' ? [] : await ctx.db.select().from(releases).where(eq(releases.status, 'published')).orderBy(desc(releases.publishedAt)).limit(20)
  return releasesOf(ctx, [...open, ...published])
}

const MISSING: EntryState = { title: '', status: 'draft', latestVersionId: null, publishedVersionId: null, hasUnpublishedChanges: false }

/** A release with its items, in the order they were added. Permission: `editorial.releases.read`. NOT_FOUND. */
export async function getRelease(ctx: ServiceContext, id: string): Promise<ReleaseWithItems> {
  assertCan(ctx.actor, READ)
  const row = await rowOf(ctx, id)
  const [release] = await releasesOf(ctx, [row])
  const rows = await ctx.db.select().from(items).where(eq(items.releaseId, row.id)).orderBy(asc(items.addedAt))
  const names = await namesOf(ctx, rows.map(item => item.addedBy))
  return {
    ...release!,
    items: await Promise.all(rows.map(async (item): Promise<ReleaseEntry> => {
      const state = await stateOf(ctx, item.collection, item.entryId).catch((error: unknown) => {
        if (isShadeError(error) && error.code === 'NOT_FOUND') return null
        // One the reader may not read keeps its place, without its title.
        if (isShadeError(error) && error.code === 'FORBIDDEN') return MISSING
        throw error
      })
      return {
        id: item.id,
        collection: item.collection,
        entryId: item.entryId,
        title: state?.title ?? '',
        action: item.action as ReleaseEntryAction,
        status: state ? state.status : 'missing',
        hasUnpublishedChanges: state?.hasUnpublishedChanges ?? false,
        versionId: item.versionId,
        hasNewerEdits: !!item.versionId && !!state && state !== MISSING && state.latestVersionId !== item.versionId,
        addedBy: personOf(names, item.addedBy),
        addedAt: item.addedAt.toISOString()
      }
    }))
  }
}

/** Creates an open release. Permission: `editorial.releases.manage`. Audit `editorial.releases.create`. */
export async function createRelease(ctx: ServiceContext, input: z.input<typeof CreateReleaseInput>): Promise<Release> {
  assertCan(ctx.actor, MANAGE)
  const { name, description } = parseInput(CreateReleaseInput, input)
  const row = await inTransaction(ctx, async ({ db: tx }) => {
    const [created] = await tx.insert(releases).values({ name, description, createdBy: teamMemberIdOf(ctx) }).returning()
    await recordAudit(tx, ctx, { action: 'editorial.releases.create', targetType: 'release', targetId: created!.id, summary: `Created the release "${name}"` })
    return created!
  })
  return (await releasesOf(ctx, [row]))[0]!
}

/** Renames an open release or changes its description. Permission: `editorial.releases.manage`. NOT_FOUND; CONFLICT when published. */
export async function updateRelease(ctx: ServiceContext, id: string, input: z.input<typeof UpdateReleaseInput>): Promise<Release> {
  assertCan(ctx.actor, MANAGE)
  const { name, description } = parseInput(UpdateReleaseInput, input)
  const release = await rowOf(ctx, id)
  assertOpen(release)
  const row = await inTransaction(ctx, async ({ db: tx }) => {
    const [updated] = await tx.update(releases).set({ name, description }).where(and(eq(releases.id, release.id), eq(releases.status, 'open'))).returning()
    if (!updated) throw conflict({ key: 'editorial.errors.releasePublished' }, 'This release is already published')
    await recordAudit(tx, ctx, { action: 'editorial.releases.update', targetType: 'release', targetId: release.id, summary: `Changed the release "${name}"` })
    return updated
  })
  return (await releasesOf(ctx, [row]))[0]!
}

/**
 * Deletes an open release; its entries stay as they are, and a pending schedule is canceled (with its job).
 * Permission: `editorial.releases.manage`. NOT_FOUND; CONFLICT when published (the record stays). Audit
 * `editorial.releases.delete`.
 */
export async function deleteRelease(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, MANAGE)
  const row = await rowOf(ctx, id)
  assertOpen(row)
  const ended = await inTransaction(ctx, async (txCtx) => {
    const tx = txCtx.db
    await lockOpen(tx, row.id)
    const canceled = await tx.update(schedules).set({ status: 'canceled', error: 'The release was deleted', ranAt: new Date() })
      .where(and(eq(schedules.targetType, 'release'), eq(schedules.targetId, row.id), eq(schedules.status, 'pending'))).returning()
    for (const schedule of canceled) await cancelScheduleJob(txCtx, schedule)
    await tx.delete(releases).where(eq(releases.id, row.id))
    await recordAudit(tx, ctx, { action: 'editorial.releases.delete', targetType: 'release', targetId: row.id, summary: `Deleted the release "${row.name}"` })
    return canceled
  })
  for (const schedule of ended) await endScheduleRun(ctx, schedule)
}

/** The open release an entry is in, if any. Permission: `editorial.releases.read`. */
export async function releaseOfItem(ctx: ServiceContext, query: z.input<typeof EntryTarget>): Promise<ReleaseMembership | null> {
  assertCan(ctx.actor, READ)
  const { collection, id } = parseInput(EntryTarget, query)
  const [row] = await ctx.db.select({ itemId: items.id, action: items.action, releaseId: releases.id, name: releases.name }).from(items)
    .innerJoin(releases, eq(releases.id, items.releaseId))
    .where(and(eq(items.collection, collection), eq(items.entryId, id), eq(releases.status, 'open')))
  if (!row) return null
  const schedule = (await schedulesOf(ctx, [row.releaseId])).get(row.releaseId)
  return { release: { id: row.releaseId, name: row.name, scheduledAt: schedule?.runAt.toISOString() ?? null }, item: { id: row.itemId, action: row.action as ReleaseEntryAction } }
}

/**
 * Adds an entry to an open release, to publish or unpublish it.
 * - Permission: `editorial.releases.manage` and reading the entry. NOT_FOUND (release, entry); VALIDATION for a
 *   collection without drafts; CONFLICT when the release is published or the entry is already in an open release.
 * - A publish keeps the latest version now: that is what goes live; edits made later are not part of it until the
 *   entry is added again. VALIDATION when nothing was saved yet; CONFLICT when it was saved again while it was being
 *   added (the version is read again with the entry's row locked, `lockLatestVersion`).
 * - Audit `editorial.releases.add`.
 */
export async function addToRelease(ctx: ServiceContext, releaseId: string, input: z.input<typeof AddToReleaseInput>): Promise<ReleaseWithItems> {
  assertCan(ctx.actor, MANAGE)
  const { collection, id, action } = parseInput(AddToReleaseInput, input)
  assertCan(ctx.actor, actionOn(collection, 'read'))
  const release = await rowOf(ctx, releaseId)
  assertOpen(release)
  const state = await stateOf(ctx, collection, id)
  const existing = await releaseOfItem(ctx, { collection, id })
  if (existing) throw conflict({ key: 'editorial.errors.alreadyInRelease', params: { release: existing.release.name } }, `Already in the release "${existing.release.name}"`)
  if (action === 'publish' && !state.latestVersionId) throw validation({ key: 'editorial.errors.nothingToPublish' }, 'Nothing to publish yet: save first')
  const versionId = action === 'publish' ? state.latestVersionId : null
  await inTransaction(ctx, async (txCtx) => {
    const tx = txCtx.db
    await lockOpen(tx, release.id)
    // One open release per entry (decision editorial:0001 point 14): adds of the same entry wait for each other, then look again.
    await lockKey(txCtx, `release-item:${collection}:${id}`)
    const taken = await openReleaseOf(tx, collection, id)
    if (taken) throw conflict({ key: 'editorial.errors.alreadyInRelease', params: { release: taken.name } }, `Already in the release "${taken.name}"`)
    if (versionId && await lockLatestVersion(tx, collection, id) !== versionId) throw conflict({ key: 'editorial.errors.savedAgain' }, 'This was saved again just now: try again')
    await tx.insert(items).values({ releaseId: release.id, collection, entryId: id, action, versionId, addedBy: teamMemberIdOf(ctx) })
    await recordAudit(tx, ctx, { action: 'editorial.releases.add', targetType: collection, targetId: id, summary: `Added "${state.title}" to the release "${release.name}" (${action})`, meta: { releaseId: release.id, action } })
  })
  return getRelease(ctx, release.id)
}

/** Takes an item out of an open release. Permission: `editorial.releases.manage`. NOT_FOUND; CONFLICT when published. Audit `editorial.releases.remove`. */
export async function removeFromRelease(ctx: ServiceContext, releaseId: string, itemId: string): Promise<ReleaseWithItems> {
  assertCan(ctx.actor, MANAGE)
  const release = await rowOf(ctx, releaseId)
  assertOpen(release)
  await inTransaction(ctx, async ({ db: tx }) => {
    await lockOpen(tx, release.id)
    const key = normalizeUuid(itemId)
    const [removed] = key ? await tx.delete(items).where(and(eq(items.id, key), eq(items.releaseId, release.id))).returning() : []
    if (!removed) throw notFound({ key: 'editorial.errors.notInRelease' }, 'This entry is not in the release')
    await recordAudit(tx, ctx, { action: 'editorial.releases.remove', targetType: removed.collection, targetId: removed.entryId, summary: `Removed an item from the release "${release.name}"`, meta: { releaseId: release.id } })
  })
  return getRelease(ctx, release.id)
}

/**
 * Publishes a release: every item published or unpublished in one transaction, all or nothing (`publishMany`).
 * - Permission: `editorial.releases.manage`, and each item's publish permission (checked by its publish service).
 *   NOT_FOUND; CONFLICT when already published; VALIDATION when it is empty, or when any item cannot go live: then
 *   nothing changed, the issues name each failing item (path = its id), and the release keeps the reason in `error`.
 * - The items' publish prechecks run first, before the transaction; CONFLICT when its items changed meanwhile.
 * - A pending (or claimed) schedule of the release is marked done in the same transaction: its job, when it comes,
 *   finds nothing to do.
 * - Audit `editorial.releases.publish`, plus each item's own publish entry noted with the release's name.
 */
export async function publishRelease(ctx: ServiceContext, id: string, input: z.input<typeof PublishReleaseInput> = {}): Promise<ReleaseWithItems> {
  assertCan(ctx.actor, MANAGE)
  const { note } = parseInput(PublishReleaseInput, input)
  const release = await rowOf(ctx, id)
  assertOpen(release)

  let failures: string[] = []
  let finished: (typeof schedules.$inferSelect)[] = []
  const itemNote = `Release "${release.name}"${note ? `: ${note}` : ''}`
  const itemsOf = (db: DbOrTx) => db.select().from(items).where(eq(items.releaseId, release.id)).orderBy(asc(items.addedAt))
  const fingerprint = (rows: readonly ItemRow[]) => JSON.stringify(rows.map(item => [item.id, item.action, item.versionId]).sort())
  const before = await itemsOf(ctx.db)
  const list = before.map(item => ({ key: item.id, collection: item.collection, id: item.entryId, action: item.action as ReleaseEntryAction, versionId: item.versionId }))
  try {
    await publishMany(ctx, list, {
      note: itemNote,
      around: async (tx, publish) => {
        await lockOpen(tx, release.id)
        const now = await itemsOf(tx)
        if (!now.length) throw validation({ key: 'editorial.errors.releaseEmpty' }, 'Add an entry to the release first')
        // Its items as they were checked, or none of them goes live.
        if (fingerprint(now) !== fingerprint(before)) throw conflict({ key: 'editorial.errors.releaseChanged' }, 'The release changed while its items were being checked: publish it again')
        try {
          await publish()
        } catch (error) {
          if (isShadeError(error) && error.issues) failures = error.issues.map(issue => issue.message)
          throw error
        }
        await tx.update(releases).set({ status: 'published', error: null, publishedBy: teamMemberIdOf(ctx), publishedAt: new Date() }).where(eq(releases.id, release.id))
        // Also one its job claimed: the outcome commits with the publish, so a try after a crash finds nothing to do.
        finished = await tx.update(schedules).set({ status: 'done', ranAt: new Date() })
          .where(and(eq(schedules.targetType, 'release'), eq(schedules.targetId, release.id), inArray(schedules.status, ['pending', 'running']))).returning()
        await recordAudit(tx, ctx, { action: 'editorial.releases.publish', targetType: 'release', targetId: release.id, summary: `Published the release "${release.name}" (${now.length} item(s))${note ? `: ${note}` : ''}`, meta: { items: now.length, ...(note ? { note } : {}) } })
      }
    })
  } catch (error) {
    // Only on a release still open: one another publish put live meanwhile keeps no error of this one.
    if (failures.length) await ctx.db.update(releases).set({ error: failures.join('\n').slice(0, 2000) }).where(and(eq(releases.id, release.id), eq(releases.status, 'open')))
    throw error
  }
  for (const schedule of finished) await endScheduleRun(ctx, schedule)
  return getRelease(ctx, release.id)
}
