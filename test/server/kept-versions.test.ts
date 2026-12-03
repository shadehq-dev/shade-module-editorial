import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, getEntry, saveEntry, versionsAwaitingPublish, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { addToRelease, createRelease, publishRelease } from '../../server/releases.ts'
import { approveReview, sendBackReview, submitForReview } from '../../server/reviews.ts'
import { cancelSchedule, createSchedule } from '../../server/schedules.ts'
import { PAGES, POSTS } from '../testing/fixtures/editorial-probe/plugin.ts'
import { editorialInstance, inMinutes, type Editorial } from '../testing/instance.ts'

/*
 * The versions waiting to be published (SHADE's `versionsAwaitingPublish`, through the plugin's `keptVersions`): what
 * an open release, a pending schedule and a pending review keep stays while one of them waits for it.
 */
describe('versions waiting to be published', () => {
  let e: Editorial
  let eva: ServiceContext

  beforeEach(async () => {
    e = await editorialInstance()
    eva = e.as(await e.member('Eva'))
  })
  afterEach(() => e.close())

  const later = inMinutes(7 * 24 * 60)

  it('names the versions an open release, a pending schedule and a pending review hold, and none once they are done', async () => {
    const page = await createEntry(eva, PAGES, { data: { title: 'Spring', slug: 'spring' } })
    const v1 = page.meta.latestVersionId!
    const waiting = () => versionsAwaitingPublish(e.plugin().db, PAGES, page.id)
    expect(await waiting()).toEqual([])

    // A release keeps V1; a later save makes V2, which a schedule keeps; V3 goes to review.
    const release = await createRelease(eva, { name: 'Spring' })
    await addToRelease(eva, release.id, { collection: PAGES, id: page.id })
    const v2 = await saveEntry(eva, PAGES, page.id, { data: { ...page.data, title: 'Spring 2' }, baseVersionId: v1 })
    const schedule = await createSchedule(eva, { target: { type: 'entry', collection: PAGES, id: page.id }, action: 'publish', ...later })
    const v3 = await saveEntry(eva, PAGES, page.id, { data: { ...v2.data, title: 'Spring 3' }, baseVersionId: v2.meta.latestVersionId })
    const review = await submitForReview(eva, { collection: PAGES, id: page.id })
    expect(await waiting()).toEqual([v1, v2.meta.latestVersionId!, v3.meta.latestVersionId!].sort())
    // Only this entry's: another collection, or another entry, holds none of them.
    expect(await versionsAwaitingPublish(e.plugin().db, POSTS, page.id)).toEqual([])
    expect(await versionsAwaitingPublish(e.plugin().db, PAGES, '00000000-0000-4000-8000-000000000000')).toEqual([])

    // A review sent back, a schedule canceled, a release published: none waits any more.
    await sendBackReview(eva, review.id, { comment: 'Not yet' })
    await cancelSchedule(eva, schedule.id)
    await publishRelease(eva, release.id)
    expect(await waiting()).toEqual([])

    // A review approved (it publishes) holds nothing after.
    const current = await getEntry(eva, PAGES, page.id)
    const v4 = await saveEntry(eva, PAGES, page.id, { data: { ...current.data, title: 'Spring 4' }, baseVersionId: current.meta.latestVersionId })
    const again = await submitForReview(eva, { collection: PAGES, id: page.id })
    expect(await waiting()).toEqual([v4.meta.latestVersionId!])
    await approveReview(eva, again.id)
    expect(await waiting()).toEqual([])
  })

  it('leaves out unpublishing: a release item or a schedule that takes the entry off keeps no version', async () => {
    const page = await createEntry(eva, PAGES, { data: { title: 'Autumn', slug: 'autumn' } })
    const release = await createRelease(eva, { name: 'Autumn' })
    await addToRelease(eva, release.id, { collection: PAGES, id: page.id, action: 'unpublish' })
    await createSchedule(eva, { target: { type: 'entry', collection: PAGES, id: page.id }, action: 'unpublish', ...later })
    expect(await versionsAwaitingPublish(e.plugin().db, PAGES, page.id)).toEqual([])
  })
})
