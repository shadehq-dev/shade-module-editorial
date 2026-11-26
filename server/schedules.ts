import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm'
import type * as z from 'zod'
import {
  assertCan,
  assertMayChangeEntry,
  can,
  conflict,
  inTransaction,
  isShadeError,
  lockLatestVersion,
  normalizeUuid,
  notFound,
  parseInput,
  readSiteSettings,
  recordAudit,
  startMemberRun,
  teamMemberIdOf,
  validation,
  zonedInstant,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import '../shared/actions.ts'
import { CreateScheduleInput, ScheduleQuery, type Schedule, type ScheduleAction, type ScheduleStatus, type ScheduleTarget, type UpcomingSchedule } from '../shared/schema.ts'
import { actionOn, assertPerson, entryState, namesOf, personOf } from './common.ts'
import { editorialReleases, editorialSchedules as schedules } from './editorial.sql.ts'
import { getRelease, lockOpen } from './releases.ts'
import { cancelScheduleJob, endScheduleRun, enqueueScheduleJob } from './schedule-jobs.ts'

/*
 * Scheduled publishing (decision editorial:0001 points 1–11): publish or unpublish an entry, or publish a release, at a time in
 * the site's time zone. Each pending schedule is a keyed job of the plugin (`schedule-jobs.ts`), run as the team member
 * who scheduled it.
 */

type Row = typeof schedules.$inferSelect

const YEAR_MS = 366 * 24 * 60 * 60_000

const actionFor = (target: ScheduleTarget, verb: 'publish' | 'read') => {
  if (target.type === 'release') return verb === 'read' ? 'editorial.releases.read' as const : 'editorial.releases.manage' as const
  return actionOn(target.collection, verb)
}

const targetOf = (row: Pick<Row, 'targetType' | 'collection' | 'targetId'>): ScheduleTarget =>
  row.targetType === 'release' ? { type: 'release', id: row.targetId } : { type: 'entry', collection: row.collection, id: row.targetId }

const where = (target: ScheduleTarget) => and(
  eq(schedules.targetType, target.type),
  eq(schedules.collection, target.type === 'entry' ? target.collection : ''),
  eq(schedules.targetId, target.id)
)

/** Checks what is scheduled; returns the version a publish of an entry puts live (its latest now). */
async function checkTarget(ctx: ServiceContext, target: ScheduleTarget, action: ScheduleAction): Promise<string | null> {
  if (target.type === 'release') {
    assertCan(ctx.actor, 'editorial.releases.manage')
    if (action !== 'publish') throw validation({ key: 'editorial.errors.releaseOnlyPublish' }, 'A release can only be scheduled to publish')
    const release = await getRelease(ctx, target.id)
    if (release.status !== 'open') throw conflict({ key: 'editorial.errors.releasePublished' }, 'This release is already published')
    return null
  }
  const state = await entryState(ctx, target.collection, target.id, 'editorial.errors.liveNoSchedule', 'Entries of this collection are live when saved: there is nothing to schedule')
  assertCan(ctx.actor, actionFor(target, 'publish'))
  // Scheduling is publishing: within the team member's entry limits (decision 0010 point 19).
  await assertMayChangeEntry(ctx, target.collection, target.id, 'publish')
  if (action !== 'publish') return null
  if (!state.latestVersionId) throw validation({ key: 'editorial.errors.nothingToPublish' }, 'Nothing to publish yet: save first')
  return state.latestVersionId
}

/** `latest`: the entry's latest version now, when known (one item's list), to say whether it was edited since. */
function scheduleOf(row: Row, timeZone: string, names: ReadonlyMap<string, string>, latest?: string | null): Schedule {
  return {
    id: row.id,
    target: targetOf(row),
    action: row.action as ScheduleAction,
    runAt: row.runAt.toISOString(),
    timeZone,
    status: row.status as ScheduleStatus,
    createdBy: personOf(names, row.createdBy),
    createdAt: row.createdAt.toISOString(),
    ranAt: row.ranAt?.toISOString() ?? null,
    error: row.error,
    versionId: row.versionId,
    hasNewerEdits: !!row.versionId && latest !== undefined && latest !== row.versionId
  }
}

/**
 * Schedules a publish or unpublish (decision editorial:0001), from the team member's own session (SHADE's member run).
 * - Permission: the entry's publish permission (a release: `editorial.releases.manage`); NOT_FOUND when it does not
 *   exist; VALIDATION for a collection without drafts, or an unpublish of a release.
 * - The day and time are in the site's time zone; VALIDATION unless they lie in the future, at most a year ahead.
 * - Replaces a pending schedule of the same action for the same item (canceled, "Replaced"), and moves its job.
 * - A publish keeps the latest version now: that is what goes live; edits made later wait for a new schedule or a
 *   publish. VALIDATION when nothing was saved yet; CONFLICT when it was saved again while it was being scheduled.
 * - Audit `editorial.schedules.create`.
 */
export async function createSchedule(ctx: ServiceContext, input: z.input<typeof CreateScheduleInput>): Promise<Schedule> {
  const { target, action, date, time } = parseInput(CreateScheduleInput, input)
  const versionId = await checkTarget(ctx, target, action)
  const { timeZone } = await readSiteSettings(ctx.db)
  const runAt = zonedInstant(date, time, timeZone)
  const now = Date.now()
  if (runAt.getTime() <= now) throw validation({ key: 'editorial.errors.timeInFuture' }, 'Choose a time in the future', [{ path: 'time', message: 'This time has passed', key: 'editorial.errors.timePassed' }])
  if (runAt.getTime() > now + YEAR_MS) throw validation({ key: 'editorial.errors.timeWithinYear' }, 'Choose a time within a year', [{ path: 'date', message: 'At most a year ahead', key: 'editorial.errors.atMostAYear' }])

  const { row, replaced } = await inTransaction(ctx, async (txCtx) => {
    const tx = txCtx.db
    // Kept only while it is still the latest, the entry's row held until the schedule is in (`lockLatestVersion`).
    if (versionId && target.type === 'entry' && await lockLatestVersion(tx, target.collection, target.id) !== versionId) throw conflict({ key: 'editorial.errors.savedAgain' }, 'This was saved again just now: try again')
    // A release still open, held until the schedule is in: a delete waits and then cancels it, a publish meanwhile is refused.
    if (target.type === 'release') await lockOpen(tx, target.id)
    const old = await tx.update(schedules)
      .set({ status: 'canceled', error: 'Replaced by a new schedule', ranAt: new Date() })
      .where(and(where(target), eq(schedules.action, action), eq(schedules.status, 'pending'))).returning()
    const memberRun = await startMemberRun(txCtx)
    const [created] = await tx.insert(schedules).values({
      targetType: target.type,
      collection: target.type === 'entry' ? target.collection : '',
      targetId: target.id,
      action,
      versionId,
      runAt,
      memberRun,
      createdBy: teamMemberIdOf(ctx)
    }).returning()
    // The same key: a schedule that replaces another moves its job.
    await enqueueScheduleJob(txCtx, created!)
    await recordAudit(tx, ctx, {
      action: 'editorial.schedules.create',
      targetType: target.type === 'entry' ? target.collection : 'release',
      targetId: target.id,
      summary: `Scheduled to ${action} on ${date} at ${time} (${timeZone})`,
      meta: { scheduleId: created!.id, action, runAt: runAt.toISOString() }
    })
    return { row: created!, replaced: old }
  })
  for (const old of replaced) await endScheduleRun(ctx, old)
  return scheduleOf(row, timeZone, await namesOf(ctx, [row.createdBy]))
}

/** The schedules of one entry or release: pending first, then the last ten that ran. Permission: reading it. */
export async function listSchedules(ctx: ServiceContext, query: z.input<typeof ScheduleQuery>): Promise<Schedule[]> {
  const parsed = parseInput(ScheduleQuery, query)
  const target: ScheduleTarget = parsed.type === 'entry' ? { type: 'entry', collection: parsed.collection ?? '', id: parsed.id } : { type: 'release', id: parsed.id }
  assertCan(ctx.actor, actionFor(target, 'read'))
  const t = schedules
  // One statement, so one snapshot: a schedule that runs meanwhile is listed once, as pending or as it ran.
  const recent = ctx.db.select({ id: t.id }).from(t).where(and(where(target), sql`${t.status} <> 'pending'`)).orderBy(desc(t.ranAt)).limit(10)
  const found = await ctx.db.select().from(t).where(and(where(target), or(eq(t.status, 'pending'), inArray(t.id, recent))))
  const pending = found.filter(row => row.status === 'pending').sort((a, b) => a.runAt.getTime() - b.runAt.getTime())
  const past = found.filter(row => row.status !== 'pending').sort((a, b) => (b.ranAt?.getTime() ?? 0) - (a.ranAt?.getTime() ?? 0))
  const { timeZone } = await readSiteSettings(ctx.db)
  const rows = [...pending, ...past]
  const names = await namesOf(ctx, rows.map(row => row.createdBy))
  const latest = target.type === 'entry'
    ? await entryState(ctx, target.collection, target.id, 'editorial.errors.liveNoSchedule', 'Entries of this collection are live when saved').then(state => state.latestVersionId, () => null)
    : undefined
  return rows.map(row => scheduleOf(row, timeZone, names, row.status === 'pending' ? latest : undefined))
}

/**
 * Cancels a pending schedule and takes back its job. Permission: the entry's publish permission (a release's:
 * `editorial.releases.manage`). NOT_FOUND; CONFLICT when it already ran or was canceled. Audit `editorial.schedules.cancel`.
 */
export async function cancelSchedule(ctx: ServiceContext, id: string): Promise<Schedule> {
  // Nobody signed in is refused before the schedule is looked up (decision 0018).
  assertPerson(ctx)
  const key = normalizeUuid(id)
  const [row] = key ? await ctx.db.select().from(schedules).where(eq(schedules.id, key)) : []
  if (!row) throw notFound({ key: 'editorial.errors.scheduleNotFound' }, 'Schedule not found')
  const target = targetOf(row)
  assertCan(ctx.actor, actionFor(target, 'publish'))
  // An entry gone since it was scheduled: its schedule may still be canceled.
  if (target.type === 'entry') {
    await assertMayChangeEntry(ctx, target.collection, target.id, 'publish').catch((error: unknown) => {
      if (!isShadeError(error) || error.code !== 'NOT_FOUND') throw error
    })
  }
  if (row.status !== 'pending') throw conflict({ key: 'editorial.errors.scheduleDone' }, 'This schedule already ran or was canceled')
  const updated = await inTransaction(ctx, async (txCtx) => {
    const [changed] = await txCtx.db.update(schedules).set({ status: 'canceled', error: 'Canceled', ranAt: new Date() }).where(and(eq(schedules.id, row.id), eq(schedules.status, 'pending'))).returning()
    if (!changed) throw conflict({ key: 'editorial.errors.scheduleDone' }, 'This schedule already ran or was canceled')
    await cancelScheduleJob(txCtx, changed)
    await recordAudit(txCtx.db, ctx, { action: 'editorial.schedules.cancel', targetType: target.type === 'entry' ? target.collection : 'release', targetId: target.id, summary: `Canceled the scheduled ${row.action}`, meta: { scheduleId: row.id } })
    return changed
  })
  await endScheduleRun(ctx, updated)
  const { timeZone } = await readSiteSettings(ctx.db)
  return scheduleOf(updated, timeZone, await namesOf(ctx, [updated.createdBy]))
}

/**
 * What is scheduled next, for the dashboard: the first ten pending schedules of what the reader may read (entries of
 * collections they may read, releases with `editorial.releases.read`), soonest first. Any signed-in team member.
 */
export async function listUpcoming(ctx: ServiceContext): Promise<UpcomingSchedule[]> {
  assertPerson(ctx)
  const rows = await ctx.db.select().from(schedules).where(eq(schedules.status, 'pending')).orderBy(asc(schedules.runAt)).limit(200)
  const readable = rows.filter(row => can(ctx.actor, actionFor(targetOf(row), 'read'))).slice(0, 10)
  const releaseIds = readable.filter(row => row.targetType === 'release').map(row => row.targetId)
  const releaseNames = new Map(releaseIds.length ? (await ctx.db.select({ id: editorialReleases.id, name: editorialReleases.name }).from(editorialReleases).where(inArray(editorialReleases.id, releaseIds))).map(row => [row.id, row.name]) : [])
  return Promise.all(readable.map(async row => ({
    id: row.id,
    target: targetOf(row),
    action: row.action as ScheduleAction,
    runAt: row.runAt.toISOString(),
    title: row.targetType === 'release'
      ? releaseNames.get(row.targetId) ?? ''
      : await entryState(ctx, row.collection, row.targetId, 'editorial.errors.liveNoSchedule', 'Entries of this collection are live when saved').then(state => state.title, () => '')
  })))
}
