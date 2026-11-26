import { and, eq, lt, or } from 'drizzle-orm'
import { actAsTeamMember, cancelPluginJob, endMemberRun, enqueueJob, isShadeError, publishEntry, QueueHandBack, unpublishEntry, type ServiceContext } from '@shadestack/plugin-sdk/server'
import type { ScheduleStatus } from '../shared/schema.ts'
import { reasonOf } from './common.ts'
import { editorialSchedules as schedules } from './editorial.sql.ts'
import { publishRelease } from './releases.ts'

/*
 * The job behind every pending schedule (decision editorial:0001 points 1–11, on keyed plugin jobs since batch E4): one waiting
 * job `publish` per entry and action (`entry:<collection>:<id>:<action>`) or per release (`release:<id>`), due at the
 * schedule's time. Scheduling again replaces it (the same key), canceling takes it back. It claims its schedule, runs as
 * the team member who scheduled it with their rights at that moment (SHADE's member run, decision 0010 point 11), and
 * records done, failed (with the reason) or canceled (the entry or release is gone).
 */

export const PUBLISH_JOB = 'publish'
const NOTE = 'Scheduled'
/** A schedule `running` this long was left by a try that stopped (a crash, a lost lease): it is taken again. Well beyond a publish. */
export const RUNNING_GIVES_UP_MS = 10 * 60_000

type Row = typeof schedules.$inferSelect
export interface PublishJob { schedule: string }

/** The job's key: one waiting job per entry and action, or per release. */
export const jobKeyOf = (row: Pick<Row, 'targetType' | 'collection' | 'targetId' | 'action'>) =>
  row.targetType === 'release' ? `release:${row.targetId}` : `entry:${row.collection}:${row.targetId}:${row.action}`

/** Asks for (or moves) the schedule's job, in the transaction `ctx` is on. */
export async function enqueueScheduleJob(ctx: ServiceContext, row: Row): Promise<void> {
  await enqueueJob<PublishJob>(ctx, PUBLISH_JOB, { schedule: row.id }, { key: jobKeyOf(row), runAt: row.runAt })
}

/** Takes back the schedule's waiting job, in the transaction `ctx` is on. */
export async function cancelScheduleJob(ctx: ServiceContext, row: Row): Promise<void> {
  await cancelPluginJob(ctx, PUBLISH_JOB, jobKeyOf(row))
}

/** Ends the member run a schedule publishes under, once it ran or was canceled. */
export async function endScheduleRun(ctx: ServiceContext, row: Pick<Row, 'memberRun'>): Promise<void> {
  if (row.memberRun) await endMemberRun(ctx, row.memberRun)
}

/**
 * Runs schedule `id` (its job is due: the queue holds it until its time): `ran` when this call ran it, `skipped` when
 * there is nothing to run (it ran or was canceled), `busy` while another try holds it.
 * - Claimed first (`pending` → `running`, one conditional update): whoever gets the row runs it, so two tries at once,
 *   or one after a lost lease, publish once. A claim older than `RUNNING_GIVES_UP_MS` is taken again.
 * - As the team member who scheduled it, with their rights now (`actAsTeamMember`): one no longer active, or a role
 *   that lost the right, makes it fail. A release goes live through `publishRelease`, an entry's kept version through
 *   `publishEntry`.
 * - Its outcome is recorded only while it is still in the claim this try made; the member run then ends.
 */
export async function runSchedule(ctx: ServiceContext, id: string, now = new Date()): Promise<'ran' | 'skipped' | 'busy'> {
  const givenUp = new Date(now.getTime() - RUNNING_GIVES_UP_MS)
  const claimable = or(eq(schedules.status, 'pending'), and(eq(schedules.status, 'running'), lt(schedules.claimedAt, givenUp)))
  const [row] = await ctx.db.update(schedules).set({ status: 'running', claimedAt: now })
    .where(and(eq(schedules.id, id), claimable)).returning()
  if (!row) {
    const [current] = await ctx.db.select({ status: schedules.status }).from(schedules).where(eq(schedules.id, id))
    return current?.status === 'running' ? 'busy' : 'skipped'
  }
  let status: ScheduleStatus = 'done'
  let error: string | null = null
  const as = row.memberRun ? await actAsTeamMember(ctx, row.memberRun).catch(() => null) : null
  if (!as) {
    status = 'failed'
    error = 'The team member who scheduled this is no longer active'
  } else {
    try {
      if (row.targetType === 'release') await publishRelease(as, row.targetId, { note: NOTE })
      else if (row.action === 'publish') await publishEntry(as, row.collection, row.targetId, { note: NOTE, ...(row.versionId ? { versionId: row.versionId } : {}) })
      else await unpublishEntry(as, row.collection, row.targetId)
    } catch (cause) {
      const missing = isShadeError(cause) && cause.code === 'NOT_FOUND'
      status = missing ? 'canceled' : 'failed'
      error = missing ? (row.targetType === 'release' ? 'The release no longer exists' : 'The entry no longer exists') : reasonOf(cause)
    }
  }
  // A release's publish marks its schedule done itself: then this changes nothing.
  await ctx.db.update(schedules).set({ status, error, ranAt: new Date() }).where(and(eq(schedules.id, row.id), eq(schedules.status, 'running'), eq(schedules.claimedAt, row.claimedAt!)))
  await endScheduleRun(ctx, row)
  return 'ran'
}

/** The job: runs its schedule, and waits for a try that holds it instead of counting a try of its own. */
export async function runPublishJob(ctx: ServiceContext, data: PublishJob): Promise<void> {
  if (await runSchedule(ctx, data.schedule) === 'busy') throw new QueueHandBack(RUNNING_GIVES_UP_MS, 'Another try is running this schedule')
}
