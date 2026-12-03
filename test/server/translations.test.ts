import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, deleteEntry, getEntry, saveEntry, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { setCustomRoles, tables } from '@shadestack/plugin-sdk/testing'
import { createThread } from '../../server/comments.ts'
import { editorialOutdatedTranslations, editorialThreads, editorialTrashedEntries } from '../../server/editorial.sql.ts'
import { forgetTrashed } from '../../server/trash.ts'
import { markTranslationDone, outdatedOf, translationColumn } from '../../server/translations.ts'
import { MENU, NOTES, PAGES } from '../testing/fixtures/editorial-probe/plugin.ts'
import { editorialInstance, type Editorial } from '../testing/instance.ts'

// Per-field translation state (decision 0008 point 7.1), kept by the plugin from the saves it hears.
describe('out-of-date translations', () => {
  let e: Editorial
  let eva: ServiceContext

  beforeEach(async () => {
    e = await editorialInstance()
    eva = e.as(await e.member('Eva'))
  })
  afterEach(() => e.close())

  /** The language's out-of-date paths of an entry, once the saves were heard. */
  const outdatedIn = async (collection: string, id: string, locale: string) => {
    await e.work()
    return (await outdatedOf(eva, { collection, id })).languages.find(language => language.locale === locale)?.paths ?? []
  }

  /** A page with Dutch text and its English title and slug. */
  async function translatedPage() {
    const page = await createEntry(eva, PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    const en = await saveEntry(eva, PAGES, page.id, { data: { title: 'About us', slug: 'about-us' }, baseVersionId: page.meta.latestVersionId, locale: 'en' })
    return { id: page.id, versionId: en.meta.latestVersionId }
  }

  /** Saves the page's Dutch text with `changes`. */
  async function saveDutch(id: string, changes: Record<string, unknown>) {
    const current = await getEntry(eva, PAGES, id)
    return saveEntry(eva, PAGES, id, { data: { ...current.data, ...changes }, baseVersionId: current.meta.latestVersionId })
  }

  it('marks a translated field out of date when its default-language text changes, in each language that translated it', async () => {
    const { id } = await translatedPage()
    expect(await outdatedIn(PAGES, id, 'en')).toEqual([])

    await saveDutch(id, { title: 'Wie wij zijn' })
    expect(await outdatedIn(PAGES, id, 'en')).toEqual(['title'])
    // German translated nothing: its title is missing, not out of date.
    expect(await outdatedIn(PAGES, id, 'de')).toEqual([])

    // The list's column names the languages with out-of-date text, per entry, and its filter finds the entry.
    expect(await translationColumn(eva, { collection: PAGES, ids: id })).toEqual({ values: { [id]: { text: 'EN', color: 'warning' } } })
    expect(await translationColumn(eva, { collection: PAGES, filter: 'outdated' })).toEqual({ ids: [id] })
  })

  it('leaves a field up to date when other default-language text changes, or the same text is saved again', async () => {
    const { id } = await translatedPage()
    await saveDutch(id, { seo: { title: 'Nieuw', noindex: false } })
    await saveDutch(id, { title: 'Over ons' })
    expect(await outdatedIn(PAGES, id, 'en')).toEqual([])
  })

  it('clears a field when its translation is edited and saved, and only that field', async () => {
    const { id } = await translatedPage()
    await saveDutch(id, { title: 'Wie wij zijn', slug: 'wie-wij-zijn' })
    expect(await outdatedIn(PAGES, id, 'en')).toEqual(['title', 'slug'])

    const before = await getEntry(eva, PAGES, id)
    await saveEntry(eva, PAGES, id, { data: { title: 'Who we are', slug: 'about-us' }, baseVersionId: before.meta.latestVersionId, locale: 'en' })
    expect(await outdatedIn(PAGES, id, 'en')).toEqual(['slug'])
  })

  it('clears a field a team member marks as done, and audits it', async () => {
    const { id } = await translatedPage()
    await saveDutch(id, { title: 'Over ons!', slug: 'over-ons-nu' })
    await e.work()
    expect(await markTranslationDone(eva, PAGES, id, { locale: 'en', path: 'title' })).toEqual({ outdated: ['slug'] })
    expect(await outdatedIn(PAGES, id, 'en')).toEqual(['slug'])
    // Marking it again changes nothing.
    expect(await markTranslationDone(eva, PAGES, id, { locale: 'en', path: 'title' })).toEqual({ outdated: ['slug'] })
    const audited = await e.test.owner.select().from(tables.auditLog)
    expect(audited.filter(entry => entry.action === 'editorial.translations.done' && (entry.meta as { done?: string } | null)?.done === 'title')).toHaveLength(1)

    // Only for another language, and a translatable field of the entry.
    await expect(markTranslationDone(eva, PAGES, id, { locale: 'nl', path: 'title' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(markTranslationDone(eva, PAGES, id, { locale: 'en', path: 'seo.noindex' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(markTranslationDone(eva, PAGES, id, { locale: 'fr', path: 'title' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('asks for the collection’s update action to mark a field as done', async () => {
    const { id } = await translatedPage()
    await expect(markTranslationDone(e.plugin(), PAGES, id, { locale: 'en', path: 'title' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    setCustomRoles([{ key: 'reader', actions: ['content.read', `collections.${PAGES}.read`] }])
    await e.test.owner.insert(tables.teamRoles).values({ key: 'reader', name: 'Reader' })
    const reader = e.as(await e.member('Rob', 'editor', 'reader'))
    await expect(markTranslationDone(reader, PAGES, id, { locale: 'en', path: 'title' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('follows a repeater item by its place in the list, and forgets an item that is removed', async () => {
    const nav = await saveEntry(eva, MENU, '1', { data: { items: [{ label: 'Over ons', url: '/over-ons' }, { label: 'Contact', url: '/contact' }] }, baseVersionId: null })
    const [about, contact] = nav.data.items as { id: string, label: string }[]
    const translated = await saveEntry(eva, MENU, '1', { data: { items: [{ id: about!.id, label: 'About us' }, { id: contact!.id, label: 'Contact' }] }, baseVersionId: nav.meta.latestVersionId, locale: 'en' })
    // The second item's label changes; the first stays.
    const changed = await saveEntry(eva, MENU, '1', { data: { items: [about, { ...contact, label: 'Neem contact op' }] }, baseVersionId: translated.meta.latestVersionId })
    expect(await outdatedIn(MENU, '1', 'en')).toEqual(['items.1.label'])
    // The second item removed: what was at its place is forgotten.
    await saveEntry(eva, MENU, '1', { data: { items: [about] }, baseVersionId: changed.meta.latestVersionId })
    await e.work()
    expect(await e.test.owner.select().from(editorialOutdatedTranslations)).toEqual([])
  })

  it('tracks collections without drafts by the fingerprints of their texts', async () => {
    const note = await createEntry(eva, NOTES, { data: { title: 'Openingstijden' } })
    // No versions: each save is heard before the next (the event's view is the entry as it is then).
    await e.work()
    await saveEntry(eva, NOTES, note.id, { data: { title: 'Opening hours' }, baseVersionId: note.meta.latestVersionId, locale: 'en' })
    await e.work()
    const current = await getEntry(eva, NOTES, note.id)
    await saveEntry(eva, NOTES, note.id, { data: { title: 'Nieuwe openingstijden' }, baseVersionId: current.meta.latestVersionId })
    expect(await outdatedIn(NOTES, note.id, 'en')).toEqual(['title'])
  })

  it('keeps the state while the entry is in the trash, and forgets it with its threads once the trash would have', async () => {
    const { id } = await translatedPage()
    await saveDutch(id, { title: 'Wie wij zijn' })
    await createThread(eva, { collection: PAGES, id, body: 'Check the English' })
    await deleteEntry(eva, PAGES, id)
    await e.work()
    expect(await e.test.owner.select().from(editorialOutdatedTranslations)).toHaveLength(1)
    expect(await e.test.owner.select().from(editorialTrashedEntries)).toHaveLength(1)
    // Retention's cut-off before the entry went to the trash: nothing goes yet.
    expect(await forgetTrashed(e.test.owner, new Date(Date.now() - 60_000))).toBe(0)
    expect(await forgetTrashed(e.test.owner, new Date(Date.now() + 60_000))).toBe(1)
    expect(await e.test.owner.select().from(editorialOutdatedTranslations)).toEqual([])
    expect(await e.test.owner.select().from(editorialThreads)).toEqual([])
  })
})
