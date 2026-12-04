import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, deleteEntry, getEntry, publishEntry, saveEntry, type ServiceContext } from '@shadestack/module-sdk/server'
import { setCustomRoles, tables } from '@shadestack/module-sdk/testing'
import { editorialReleaseEntries, editorialReleases, editorialSchedules } from '../../server/editorial.sql.ts'
import { releaseSets } from '../../server/previews.ts'
import { addToRelease, createRelease, deleteRelease, getRelease, listReleases, publishRelease, releaseOfItem, removeFromRelease, updateRelease } from '../../server/releases.ts'
import { createSchedule, listSchedules } from '../../server/schedules.ts'
import { MENU, PAGES, POSTS } from '../testing/fixtures/editorial-probe/module.ts'
import { editorialInstance, inMinutes, type Editorial } from '../testing/instance.ts'

// Releases (decision editorial:0001 points 14–19), on SHADE's publishMany.
describe('releases', () => {
  let e: Editorial
  let eva: ServiceContext
  /** The events the changes wrote (decision 0014): what the modules hear in `on`. */
  const eventNames = async () => (await e.test.owner.select({ name: tables.events.name }).from(tables.events)).map(row => row.name)

  beforeEach(async () => {
    e = await editorialInstance()
    eva = e.as(await e.member('Eva'))
  })
  afterEach(() => e.close())

  const page = (title: string, slug: string, ctx = eva) => createEntry(ctx, PAGES, { data: { title, slug } })
  const post = (title: string, slug: string) => createEntry(eva, POSTS, { data: { title, slug, date: '2026-12-01' } })
  const later = (minutes: number) => new Date(Date.now() + minutes * 60_000)

  it('publishes and unpublishes everything in it at once, with the events of its items', async () => {
    const sale = await page('Spring sale', 'spring-sale')
    const winter = await page('Winter sale', 'winter-sale')
    await publishEntry(eva, PAGES, winter.id, {})
    const news = await post('Spring is here', 'spring-is-here')

    const release = await createRelease(eva, { name: 'Spring campaign', description: 'Goes live on 1 March' })
    await addToRelease(eva, release.id, { collection: PAGES, id: sale.id })
    await addToRelease(eva, release.id, { collection: PAGES, id: winter.id, action: 'unpublish' })
    const full = await addToRelease(eva, release.id, { collection: POSTS, id: news.id })
    expect(full.items.map(item => [item.title, item.action, item.status])).toEqual([
      ['Spring sale', 'publish', 'draft'],
      ['Winter sale', 'unpublish', 'published'],
      ['Spring is here', 'publish', 'draft']
    ])
    expect(await releaseOfItem(eva, { collection: PAGES, id: sale.id })).toMatchObject({ release: { id: release.id, name: 'Spring campaign' }, item: { action: 'publish' } })

    const published = await publishRelease(eva, release.id, { note: 'Campaign start' })
    expect(published).toMatchObject({ status: 'published', publishedBy: { name: 'Eva' }, error: null })
    expect((await getEntry(eva, PAGES, sale.id)).meta.status).toBe('published')
    expect((await getEntry(eva, PAGES, winter.id)).meta.status).toBe('draft')
    expect((await getEntry(eva, POSTS, news.id)).meta.status).toBe('published')
    expect(await eventNames()).toEqual(expect.arrayContaining(['entries.entry.published', 'entries.entry.unpublished']))
    const audit = await e.test.owner.select().from(tables.auditLog)
    expect(audit.map(entry => entry.action)).toEqual(expect.arrayContaining(['editorial.releases.create', 'editorial.releases.add', 'editorial.releases.publish', `collections.${PAGES}.publish`, `collections.${POSTS}.publish`]))
    expect(audit.find(entry => entry.action === `collections.${PAGES}.publish` && entry.targetId === sale.id)?.summary).toContain('Release "Spring campaign": Campaign start')

    // Published releases are a record: no more changes, and the items are free for a next release.
    await expect(publishRelease(eva, release.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(addToRelease(eva, release.id, { collection: PAGES, id: sale.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(deleteRelease(eva, release.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await releaseOfItem(eva, { collection: PAGES, id: sale.id })).toBeNull()
  })

  it('publishes the version saved when an item was added; later edits wait (decision editorial:0001)', async () => {
    const news = await post('Pinned', 'pinned')
    const release = await createRelease(eva, { name: 'Pinned', description: '' })
    const added = await addToRelease(eva, release.id, { collection: POSTS, id: news.id })
    expect(added.items[0]).toMatchObject({ versionId: news.meta.latestVersionId, hasNewerEdits: false })

    await saveEntry(eva, POSTS, news.id, { data: { title: 'Edited later' }, baseVersionId: news.meta.latestVersionId })
    expect((await getRelease(eva, release.id)).items[0]).toMatchObject({ hasNewerEdits: true })
    await publishRelease(eva, release.id)
    expect((await getEntry(eva, POSTS, news.id)).meta).toMatchObject({ status: 'published', publishedVersionId: news.meta.latestVersionId, hasUnpublishedChanges: true })
  })

  it('publishes nothing when one item cannot go live, and says which and why', async () => {
    // May publish pages, not posts.
    setCustomRoles([{ key: 'page-publisher', actions: ['content.read', `collections.${PAGES}.read`, `collections.${PAGES}.create`, `collections.${PAGES}.update`, `collections.${PAGES}.publish`, `collections.${POSTS}.read`, 'editorial.releases.read', 'editorial.releases.manage'] }])
    await e.test.owner.insert(tables.teamRoles).values({ key: 'page-publisher', name: 'Page publisher' })
    const asPia = e.as(await e.member('Pia', 'editor', 'page-publisher'))
    const opening = await page('Opening', 'opening')
    const gone = await page('Gone soon', 'gone-soon')
    const news = await post('Opening news', 'opening-news')
    const release = await createRelease(asPia, { name: 'Opening' })
    await addToRelease(asPia, release.id, { collection: PAGES, id: opening.id })
    const goneItem = (await addToRelease(asPia, release.id, { collection: PAGES, id: gone.id })).items[1]!
    const newsItem = (await addToRelease(asPia, release.id, { collection: POSTS, id: news.id })).items[2]!
    await deleteEntry(eva, PAGES, gone.id)
    const eventsBefore = (await eventNames()).length

    const error = await publishRelease(asPia, release.id).catch((cause: unknown) => cause)
    expect(error).toMatchObject({ code: 'VALIDATION', message: 'Nothing was published: some pages or entries cannot go live yet' })
    const issues = (error as { issues: { path: string, message: string }[] }).issues
    expect(issues.map(issue => issue.path).sort()).toEqual([goneItem.id, newsItem.id].sort())
    expect(issues.find(issue => issue.path === newsItem.id)?.message).toMatch(/^Opening news: .*collections\.editorial-probe-posts\.publish/)

    expect((await getEntry(eva, PAGES, opening.id)).meta.status).toBe('draft')
    // Nothing went live, so nothing was said: the items' events rolled back with them.
    expect((await eventNames()).slice(eventsBefore)).toEqual([])
    const after = await getRelease(asPia, release.id)
    expect(after).toMatchObject({ status: 'open' })
    expect(after.error).toContain('Opening news')
    expect(after.items.find(item => item.id === goneItem.id)?.status).toBe('missing')

    // Fixed: the deleted page out, the post published by someone who may. Then it goes.
    await removeFromRelease(asPia, release.id, goneItem.id)
    await removeFromRelease(asPia, release.id, newsItem.id)
    expect(await publishRelease(asPia, release.id)).toMatchObject({ status: 'published', error: null })
    expect((await getEntry(eva, PAGES, opening.id)).meta.status).toBe('published')
  })

  it('goes live at a set time through its job, as the team member who scheduled it', async () => {
    const summer = await page('Summer', 'summer')
    const release = await createRelease(eva, { name: 'Summer' })
    await addToRelease(eva, release.id, { collection: PAGES, id: summer.id })
    const at = inMinutes(10)
    await expect(createSchedule(eva, { target: { type: 'release', id: release.id }, action: 'unpublish', ...at })).rejects.toMatchObject({ code: 'VALIDATION' })
    const schedule = await createSchedule(eva, { target: { type: 'release', id: release.id }, action: 'publish', ...at })
    expect((await listReleases(eva))[0]).toMatchObject({ id: release.id, scheduleId: schedule.id, scheduledAt: schedule.runAt, itemCount: 1 })

    await e.work(later(11))
    expect((await listSchedules(eva, { type: 'release', id: release.id }))[0]).toMatchObject({ status: 'done' })
    expect(await getRelease(eva, release.id)).toMatchObject({ status: 'published', publishedBy: { name: 'Eva' } })
    expect((await getEntry(eva, PAGES, summer.id)).meta.status).toBe('published')

    // A scheduled empty release fails visibly and stays open.
    const empty = await createRelease(eva, { name: 'Empty' })
    await createSchedule(eva, { target: { type: 'release', id: empty.id }, action: 'publish', ...at })
    await e.work(later(11))
    expect((await listSchedules(eva, { type: 'release', id: empty.id }))[0]).toMatchObject({ status: 'failed', error: 'Add an entry to the release first' })
    expect((await getRelease(eva, empty.id)).status).toBe('open')
  })

  /** `ctx` whose next transaction starts only after `change` ran: what another request committed meanwhile. */
  const meanwhile = (ctx: ServiceContext, change: () => Promise<unknown>): ServiceContext => {
    let done = false
    const db = Object.create(e.test.owner, {
      transaction: { value: async (run: (tx: unknown) => Promise<unknown>, config?: unknown) => {
        if (!done) {
          done = true
          await change()
        }
        return e.test.owner.transaction(run as never, config as never)
      } }
    }) as typeof e.test.owner
    return Object.create(ctx, { db: { value: db } }) as ServiceContext
  }
  const publishedMeanwhile = (id: string) => () => e.test.owner.update(editorialReleases).set({ status: 'published', publishedAt: new Date() }).where(eq(editorialReleases.id, id))
  const reopen = (id: string) => e.test.owner.update(editorialReleases).set({ status: 'open', publishedAt: null }).where(eq(editorialReleases.id, id))

  it('never deletes, adds to or takes from a release published meanwhile', async () => {
    const one = await page('Later', 'later')
    const other = await page('Other', 'other')
    const release = await createRelease(eva, { name: 'Launch' })
    const added = await addToRelease(eva, release.id, { collection: PAGES, id: one.id })
    await expect(addToRelease(meanwhile(eva, publishedMeanwhile(release.id)), release.id, { collection: PAGES, id: other.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    await reopen(release.id)
    await expect(removeFromRelease(meanwhile(eva, publishedMeanwhile(release.id)), release.id, added.items[0]!.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await reopen(release.id)
    await expect(deleteRelease(meanwhile(eva, publishedMeanwhile(release.id)), release.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    // The record of what went live together stays.
    expect(await getRelease(eva, release.id)).toMatchObject({ status: 'published', items: [{ entryId: one.id }] })
  })

  it('schedules no release published or deleted while it was being scheduled', async () => {
    const one = await page('Later', 'later')
    const release = await createRelease(eva, { name: 'Launch' })
    await addToRelease(eva, release.id, { collection: PAGES, id: one.id })
    const target = { type: 'release', id: release.id } as const
    await expect(createSchedule(meanwhile(eva, publishedMeanwhile(release.id)), { target, action: 'publish', ...inMinutes(10) })).rejects.toMatchObject({ code: 'CONFLICT' })
    await reopen(release.id)
    await expect(createSchedule(meanwhile(eva, () => deleteRelease(eva, release.id)), { target, action: 'publish', ...inMinutes(10) })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await e.test.owner.select().from(editorialSchedules)).toEqual([])
  })

  it('keeps an item in one open release when two adds race', async () => {
    const one = await page('Race', 'race')
    const first = await createRelease(eva, { name: 'First' })
    const second = await createRelease(eva, { name: 'Second' })
    const racing = meanwhile(eva, () => e.test.owner.insert(editorialReleaseEntries).values({ releaseId: first.id, collection: PAGES, entryId: one.id, action: 'unpublish' }))
    await expect(addToRelease(racing, second.id, { collection: PAGES, id: one.id, action: 'unpublish' })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await getRelease(eva, second.id)).items).toEqual([])
    // An id that is no uuid finds nothing, as an unknown one: NOT_FOUND, never a database error.
    await expect(getRelease(eva, 'abc')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(removeFromRelease(eva, second.id, 'abc')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('marks the schedule of a release it publishes done, also one its job had claimed', async () => {
    const one = await page('Claimed', 'claimed')
    const release = await createRelease(eva, { name: 'Claimed' })
    await addToRelease(eva, release.id, { collection: PAGES, id: one.id })
    const schedule = await createSchedule(eva, { target: { type: 'release', id: release.id }, action: 'publish', ...inMinutes(10) })
    // The job claimed it and then stopped before it could record the outcome.
    await e.test.owner.update(editorialSchedules).set({ status: 'running', claimedAt: new Date() }).where(eq(editorialSchedules.id, schedule.id))
    await publishRelease(eva, release.id)
    expect((await listSchedules(eva, { type: 'release', id: release.id }))[0]).toMatchObject({ status: 'done' })
  })

  it('keeps an item in one open release, and refuses the ai role', async () => {
    const one = await page('About', 'about')
    const first = await createRelease(eva, { name: 'First' })
    const second = await createRelease(eva, { name: 'Second' })
    await addToRelease(eva, first.id, { collection: PAGES, id: one.id })
    await expect(addToRelease(eva, second.id, { collection: PAGES, id: one.id })).rejects.toMatchObject({ code: 'CONFLICT', message: 'Already in the release "First"' })
    await expect(addToRelease(eva, second.id, { collection: 'nonsense', id: '1' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(publishRelease(eva, second.id)).rejects.toMatchObject({ code: 'VALIDATION', message: 'Add an entry to the release first' })

    expect(await updateRelease(eva, first.id, { name: 'First, renamed' })).toMatchObject({ name: 'First, renamed' })
    const schedule = await createSchedule(eva, { target: { type: 'release', id: first.id }, action: 'publish', ...inMinutes(10) })
    await deleteRelease(eva, first.id)
    expect((await listSchedules(eva, { type: 'release', id: first.id })).find(item => item.id === schedule.id)).toMatchObject({ status: 'canceled', error: 'The release was deleted' })
    expect(await releaseOfItem(eva, { collection: PAGES, id: one.id })).toBeNull()
    await expect(getRelease(eva, first.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })

    const bot = e.as(await e.member('Bot', 'ai'))
    await expect(listReleases(bot)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createRelease(bot, { name: 'By AI' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('publishes a singleton, such as the website theme, together with pages, and gives it in the preview set', async () => {
    const sale = await page('Sale', 'sale')
    const menu = await saveEntry(eva, MENU, '1', { data: { items: [{ label: 'Sale', url: '/sale' }] }, baseVersionId: null })
    const release = await createRelease(eva, { name: 'Sale look' })
    await addToRelease(eva, release.id, { collection: PAGES, id: sale.id })
    const full = await addToRelease(eva, release.id, { collection: MENU, id: '1' })
    expect(full.items.map(item => [item.collection, item.entryId, item.action, item.status])).toEqual([[PAGES, sale.id, 'publish', 'draft'], [MENU, '1', 'publish', 'draft']])
    expect(await releaseOfItem(eva, { collection: MENU, id: '1' })).toMatchObject({ release: { id: release.id } })
    expect(await releaseSets(eva, release.id)).toMatchObject({ items: [{ collection: PAGES, id: sale.id }, { collection: MENU, id: '1', action: 'publish', versionId: menu.meta.latestVersionId }] })

    expect(await publishRelease(eva, release.id)).toMatchObject({ status: 'published', error: null })
    expect((await getEntry(eva, PAGES, sale.id)).meta.status).toBe('published')
    expect((await getEntry(eva, MENU, '1')).meta).toMatchObject({ status: 'published', publishedVersionId: menu.meta.latestVersionId })
  })

  it('gives an open release as a preview set, read as the link\'s maker; none once it is published or gone', async () => {
    const one = await page('Preview', 'preview')
    const release = await createRelease(eva, { name: 'Preview' })
    await addToRelease(eva, release.id, { collection: PAGES, id: one.id })
    expect(await releaseSets(eva, release.id)).toEqual({ name: 'Preview', items: [{ collection: PAGES, id: one.id, action: 'publish', versionId: one.meta.latestVersionId }] })
    // A maker who may no longer read releases: refused (SHADE shows the link as expired).
    const bot = e.as(await e.member('Bot', 'ai'))
    await expect(releaseSets(bot, release.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await releaseSets(eva, '00000000-0000-4000-8000-000000000000')).toBeNull()
    await publishRelease(eva, release.id)
    expect(await releaseSets(eva, release.id)).toBeNull()
  })
})
