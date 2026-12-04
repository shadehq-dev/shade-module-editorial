import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, saveEntry } from '@shadestack/module-sdk/server'
import { setCustomRoles, tables } from '@shadestack/module-sdk/testing'
import { createThread } from '../../server/comments.ts'
import { approveReview, submitForReview } from '../../server/reviews.ts'
import { createSchedule } from '../../server/schedules.ts'
import { markTranslationDone } from '../../server/translations.ts'
import { PAGES } from '../testing/fixtures/editorial-probe/module.ts'
import { editorialInstance, inMinutes, type Actor, type Editorial } from '../testing/instance.ts'

/*
 * Entry limits of custom roles (decision 0010 point 19), as SHADE checks them for the entry another part acts on
 * (`assertMayChangeEntry`): a team member limited to their own pages may view another's, and neither schedule, submit,
 * decide, comment on nor mark translations done on it; on their own page they may.
 */
describe('entry limits', () => {
  let e: Editorial
  let olga: Actor
  let theirs: string
  let hers: string

  beforeEach(async () => {
    e = await editorialInstance()
    const verbs = ['read', 'create', 'update', 'publish'].map(verb => `collections.${PAGES}.${verb}`)
    setCustomRoles([{ key: 'own-pages', actions: ['content.read', ...verbs], entryLimits: { [PAGES]: 'own' } }])
    await e.test.owner.insert(tables.teamRoles).values({ key: 'own-pages', name: 'Own pages' })
    olga = await e.member('Olga', 'editor', 'own-pages')
    const eva = e.as(await e.member('Eva'))
    const page = await createEntry(eva, PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    await saveEntry(eva, PAGES, page.id, { data: { title: 'About us', slug: 'about-us' }, baseVersionId: page.meta.latestVersionId, locale: 'en' })
    theirs = page.id
    hers = (await createEntry(e.as(olga), PAGES, { data: { title: 'Mine', slug: 'mine' } })).id
  })
  afterEach(() => e.close())

  it('refuses what changes or publishes another team member\'s page, and allows it on their own', async () => {
    const as = e.as(olga)
    const refused = { code: 'FORBIDDEN' }
    await expect(createSchedule(as, { target: { type: 'entry', collection: PAGES, id: theirs }, action: 'publish', ...inMinutes(30) })).rejects.toMatchObject(refused)
    await expect(submitForReview(as, { collection: PAGES, id: theirs })).rejects.toMatchObject(refused)
    await expect(createThread(as, { collection: PAGES, id: theirs, body: 'Hello' })).rejects.toMatchObject(refused)
    await expect(markTranslationDone(as, PAGES, theirs, { locale: 'en', path: 'title' })).rejects.toMatchObject(refused)
    const request = await submitForReview(e.as(await e.member('Wim')), { collection: PAGES, id: theirs })
    await expect(approveReview(as, request.id)).rejects.toMatchObject(refused)

    expect(await createSchedule(as, { target: { type: 'entry', collection: PAGES, id: hers }, action: 'publish', ...inMinutes(30) })).toMatchObject({ status: 'pending' })
    expect(await createThread(as, { collection: PAGES, id: hers, body: 'Mine' })).toMatchObject({ comments: [{ body: 'Mine' }] })
  })
})
