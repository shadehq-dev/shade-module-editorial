import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, deleteEntry, getEntry, localParts, publishEntry, saveEntry } from '@shadestack/module-sdk/server'
import { setCustomRoles, tables } from '@shadestack/module-sdk/testing'
import { editorialSchedules } from '../../server/editorial.sql.ts'
import { RUNNING_GIVES_UP_MS, runSchedule } from '../../server/schedule-jobs.ts'
import { cancelSchedule, createSchedule, listSchedules, listUpcoming } from '../../server/schedules.ts'
import { MENU, NOTES, PAGES, POSTS } from '../testing/fixtures/editorial-probe/module.ts'
import { editorialInstance, inMinutes, type Actor, type Editorial } from '../testing/instance.ts'

// Scheduled publishing (decision editorial:0001 points 1–7), on keyed module jobs run as the team member (decision 0010 point 11).
describe('scheduled publishing', () => {
  let e: Editorial
  let eva: Actor

  beforeEach(async () => {
    e = await editorialInstance()
    eva = await e.member('Eva')
  })
  afterEach(() => e.close())

  const page = (title: string, slug: string, actor = eva) => createEntry(e.as(actor), PAGES, { data: { title, slug } })
  const later = (minutes: number) => new Date(Date.now() + minutes * 60_000)
  const jobs = () => e.test.owner.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, 'package:editorial:publish'))

  it('publishes a page at its time, as the team member who scheduled it', async () => {
    const entry = await page('Winter sale', 'winter-sale')
    const at = inMinutes(10)
    const schedule = await createSchedule(e.as(eva), { target: { type: 'entry', collection: PAGES, id: entry.id }, action: 'publish', ...at })
    expect(schedule).toMatchObject({ status: 'pending', action: 'publish', timeZone: 'Europe/Amsterdam', createdBy: { id: eva.id, name: 'Eva' } })
    expect(localParts(new Date(schedule.runAt), 'Europe/Amsterdam')).toEqual(at)
    // One waiting job, keyed by the entry and the action, due at its time.
    expect(await jobs()).toMatchObject([{ key: `entry:${PAGES}:${entry.id}:publish`, runAt: new Date(schedule.runAt), finishedAt: null }])

    // Not yet due.
    await e.work()
    expect((await getEntry(e.as(eva), PAGES, entry.id)).meta.status).toBe('draft')

    await e.work(later(11))
    expect((await getEntry(e.as(eva), PAGES, entry.id)).meta.status).toBe('published')
    const [done] = await listSchedules(e.as(eva), { type: 'entry', collection: PAGES, id: entry.id })
    expect(done).toMatchObject({ status: 'done', error: null })
    // Audited as Eva's publish, run by the job.
    const audit = await e.test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, `collections.${PAGES}.publish`))
    expect(audit[0]).toMatchObject({ actorId: eva.id })
    expect(audit[0]!.summary).toContain('Scheduled')
  })

  it('publishes the version saved when it was scheduled; later edits wait (decision editorial:0001)', async () => {
    const post = await createEntry(e.as(eva), POSTS, { data: { title: 'Scheduled', slug: 'scheduled', date: '2026-12-01' } })
    const scheduled = await createSchedule(e.as(eva), { target: { type: 'entry', collection: POSTS, id: post.id }, action: 'publish', ...inMinutes(10) })
    expect(scheduled.versionId).toBe(post.meta.latestVersionId)
    const target = { type: 'entry', collection: POSTS, id: post.id } as const
    expect((await listSchedules(e.as(eva), target))[0]).toMatchObject({ hasNewerEdits: false })

    // Edited after scheduling: the schedule says so, and those edits do not go live with it.
    await saveEntry(e.as(eva), POSTS, post.id, { data: { title: 'Edited later' }, baseVersionId: post.meta.latestVersionId })
    expect((await listSchedules(e.as(eva), target))[0]).toMatchObject({ hasNewerEdits: true })
    await e.work(later(11))
    const live = await getEntry(e.as(eva), POSTS, post.id)
    expect(live.meta).toMatchObject({ status: 'published', publishedVersionId: post.meta.latestVersionId, hasUnpublishedChanges: true })
  })

  it('unpublishes an entry at its time, and keeps one pending schedule per action', async () => {
    const post = await createEntry(e.as(eva), POSTS, { data: { title: 'Holiday hours', slug: 'holiday-hours', date: '2026-12-20' } })
    const first = await createSchedule(e.as(eva), { target: { type: 'entry', collection: POSTS, id: post.id }, action: 'unpublish', ...inMinutes(30) })
    const second = await createSchedule(e.as(eva), { target: { type: 'entry', collection: POSTS, id: post.id }, action: 'unpublish', ...inMinutes(20) })
    const listed = await listSchedules(e.as(eva), { type: 'entry', collection: POSTS, id: post.id })
    expect(listed.map(schedule => [schedule.id, schedule.status])).toEqual([[second.id, 'pending'], [first.id, 'canceled']])
    expect(listed[1]!.error).toBe('Replaced by a new schedule')
    // The job moved: one waiting job under the key, with the new schedule and time.
    const waiting = (await jobs()).filter(job => !job.finishedAt)
    expect(waiting).toMatchObject([{ key: `entry:${POSTS}:${post.id}:unpublish`, payload: { schedule: second.id }, runAt: new Date(second.runAt) }])

    await publishEntry(e.as(eva), POSTS, post.id, {})
    await e.work(later(25))
    expect((await getEntry(e.as(eva), POSTS, post.id)).meta.status).toBe('draft')
  })

  it('lists the pending schedules and the last ten that ran, each once', async () => {
    const post = await createEntry(e.as(eva), POSTS, { data: { title: 'Many plans', slug: 'many-plans', date: '2026-12-20' } })
    const target = { type: 'entry' as const, collection: POSTS, id: post.id }
    // Each schedule replaces the one before it: eleven canceled, one pending.
    const made = []
    for (let minutes = 20; minutes < 32; minutes++) made.push(await createSchedule(e.as(eva), { target, action: 'unpublish', ...inMinutes(minutes) }))
    const listed = await listSchedules(e.as(eva), target)
    expect(listed.map(schedule => schedule.status)).toEqual(['pending', ...Array.from({ length: 10 }, () => 'canceled')])
    expect(listed[0]!.id).toBe(made.at(-1)!.id)
    expect(new Set(listed.map(schedule => schedule.id)).size).toBe(11)
    expect((await listUpcoming(e.as(eva))).map(item => item.id)).toEqual([made.at(-1)!.id])
  })

  it('publishes a singleton, such as the website theme, at its time (its id is "1")', async () => {
    const saved = await saveEntry(e.as(eva), MENU, '1', { data: { items: [{ label: 'Home', url: '/' }] }, baseVersionId: null })
    const target = { type: 'entry', collection: MENU, id: '1' } as const
    const schedule = await createSchedule(e.as(eva), { target, action: 'publish', ...inMinutes(10) })
    expect(schedule).toMatchObject({ status: 'pending', versionId: saved.meta.latestVersionId })
    expect(await jobs()).toMatchObject([{ key: `entry:${MENU}:1:publish`, finishedAt: null }])

    await e.work(later(11))
    expect((await getEntry(e.as(eva), MENU, '1')).meta).toMatchObject({ status: 'published', publishedVersionId: saved.meta.latestVersionId })
    expect((await listSchedules(e.as(eva), target))[0]).toMatchObject({ status: 'done', error: null })
  })

  it('refuses times in the past or more than a year ahead, collections without drafts, and team members without the right', async () => {
    const entry = await page('Later', 'later')
    const target = { type: 'entry' as const, collection: PAGES, id: entry.id }
    await expect(createSchedule(e.as(eva), { target, action: 'publish', ...inMinutes(-5) })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createSchedule(e.as(eva), { target, action: 'publish', ...inMinutes(400 * 24 * 60) })).rejects.toMatchObject({ code: 'VALIDATION' })
    const bot = await e.member('Bot', 'ai')
    await expect(createSchedule(e.as(bot), { target, action: 'publish', ...inMinutes(10) })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createSchedule(e.as(eva), { target: { type: 'entry', collection: PAGES, id: '00000000-0000-4000-8000-000000000000' }, action: 'publish', ...inMinutes(10) })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(createSchedule(e.as(eva), { target: { type: 'entry', collection: NOTES, id: '1' }, action: 'publish', ...inMinutes(10) })).rejects.toMatchObject({ code: 'VALIDATION' })
    // From a session only: a context without the signed-in team member (a token, a job) starts no member run.
    await expect(createSchedule(e.test.ctx('editor', { extra: { actor: eva } }), { target, action: 'publish', ...inMinutes(10) })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await e.test.owner.select().from(editorialSchedules)).toEqual([])
  })

  it('cancels when the page is gone, and fails visibly when the team member was deactivated', async () => {
    const kept = await page('Kept', 'kept')
    const gone = await page('Gone', 'gone')
    await createSchedule(e.as(eva), { target: { type: 'entry', collection: PAGES, id: gone.id }, action: 'publish', ...inMinutes(5) })
    await createSchedule(e.as(eva), { target: { type: 'entry', collection: PAGES, id: kept.id }, action: 'publish', ...inMinutes(8) })
    await deleteEntry(e.as(eva), PAGES, gone.id)
    await e.work(later(6))
    expect((await listSchedules(e.as(eva), { type: 'entry', collection: PAGES, id: gone.id }))[0]).toMatchObject({ status: 'canceled', error: 'The entry no longer exists' })

    await e.test.owner.update(tables.teamMembers).set({ active: false }).where(eq(tables.teamMembers.id, eva.id))
    await e.work(later(9))
    const admin = e.test.ctx('admin')
    expect((await listSchedules(admin, { type: 'entry', collection: PAGES, id: kept.id }))[0]).toMatchObject({ status: 'failed', error: 'The team member who scheduled this is no longer active' })
    expect((await getEntry(admin, PAGES, kept.id)).meta.status).toBe('draft')
  })

  it('runs with the custom role the team member has then (decision 0010)', async () => {
    const actions = ['content.read', `collections.${PAGES}.read`, `collections.${PAGES}.create`, `collections.${PAGES}.update`, `collections.${PAGES}.publish`]
    setCustomRoles([{ key: 'page-publisher', actions }])
    await e.test.owner.insert(tables.teamRoles).values({ key: 'page-publisher', name: 'Page publisher' })
    const pia = await e.member('Pia', 'editor', 'page-publisher')
    const entry = await page('Spring sale', 'spring-sale', pia)
    await createSchedule(e.as(pia), { target: { type: 'entry', collection: PAGES, id: entry.id }, action: 'publish', ...inMinutes(5) })
    // The role loses publishing before the time: it fails, though a plain editor could publish.
    setCustomRoles([{ key: 'page-publisher', actions: actions.filter(action => !action.endsWith('.publish')) }])
    await e.work(later(6))
    const admin = e.test.ctx('admin')
    expect((await listSchedules(admin, { type: 'entry', collection: PAGES, id: entry.id }))[0]).toMatchObject({ status: 'failed' })
    expect((await getEntry(admin, PAGES, entry.id)).meta.status).toBe('draft')
  })

  it('reports why a publish failed, and can be canceled before it runs', async () => {
    const entry = await page('Cancel me', 'cancel-me')
    const schedule = await createSchedule(e.as(eva), { target: { type: 'entry', collection: PAGES, id: entry.id }, action: 'publish', ...inMinutes(15) })
    const canceled = await cancelSchedule(e.as(eva), schedule.id)
    expect(canceled).toMatchObject({ status: 'canceled', error: 'Canceled' })
    // Its job is taken back: nothing waits.
    expect((await jobs()).filter(job => !job.finishedAt)).toEqual([])
    await expect(cancelSchedule(e.as(eva), schedule.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    // An id that is no uuid: NOT_FOUND, never a database error.
    await expect(cancelSchedule(e.as(eva), 'abc')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await e.work(later(20))
    expect((await getEntry(e.as(eva), PAGES, entry.id)).meta.status).toBe('draft')
    const actions = (await e.test.owner.select().from(tables.auditLog)).map(entry => entry.action)
    expect(actions).toEqual(expect.arrayContaining(['editorial.schedules.create', 'editorial.schedules.cancel']))
  })

  it('claims a schedule before it runs: two runs at once publish once, a stale claim is run again, a fresh one is not', async () => {
    const entry = await page('Winter sale', 'winter-sale')
    const schedule = await createSchedule(e.as(eva), { target: { type: 'entry', collection: PAGES, id: entry.id }, action: 'publish', ...inMinutes(10) })
    const due = later(11)
    const ran = await Promise.all([runSchedule(e.plugin(), schedule.id, due), runSchedule(e.plugin(), schedule.id, due)])
    expect(ran.filter(outcome => outcome === 'ran')).toHaveLength(1)
    expect(await e.test.owner.select().from(editorialSchedules)).toMatchObject([{ id: schedule.id, status: 'done' }])

    // A try that crashed left its claim: a fresh one is waited for, one past the time-out is run again.
    const again = await createSchedule(e.as(eva), { target: { type: 'entry', collection: PAGES, id: entry.id }, action: 'unpublish', ...inMinutes(20) })
    const at = later(21)
    const claim = (claimedAt: Date) => e.test.owner.update(editorialSchedules).set({ status: 'running', claimedAt }).where(eq(editorialSchedules.id, again.id))
    await claim(new Date(at.getTime() - RUNNING_GIVES_UP_MS + 60_000))
    expect(await runSchedule(e.plugin(), again.id, at)).toBe('busy')
    expect((await getEntry(e.as(eva), PAGES, entry.id)).meta.status).toBe('published')
    await claim(new Date(at.getTime() - RUNNING_GIVES_UP_MS - 60_000))
    expect(await runSchedule(e.plugin(), again.id, at)).toBe('ran')
    expect((await getEntry(e.as(eva), PAGES, entry.id)).meta.status).toBe('draft')
    expect(await e.test.owner.select().from(editorialSchedules).where(eq(editorialSchedules.id, again.id))).toMatchObject([{ status: 'done' }])
  })
})
