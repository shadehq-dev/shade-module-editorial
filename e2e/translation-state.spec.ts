import { expect, test, type APIRequestContext } from '@playwright/test'
import { withHiddenEnglish } from '@shadestack/e2e/helpers'
import { PAGES, switchOn } from './editorial.ts'

/*
 * Per-field translation state (decision 0008 point 7.1): a page's Dutch title changes after its English title was
 * saved. The list's Translations column shows EN on the page and its filter finds it; the editor's chip says it in
 * short, and its Translations panel lists the field with the new Dutch text and Mark as done. Saving the English title changed clears it too. The
 * module hears saves on the worker, so what it says follows a moment after each save.
 */

interface Entry { id: string, data: Record<string, unknown>, meta: { latestVersionId: string | null } }

const API = `/api/collections/${PAGES}`

/** Saves the page's Dutch title as `title`. */
async function saveDutchTitle(request: APIRequestContext, id: string, title: string) {
  const current = await (await request.get(`${API}/${id}`)).json() as Entry
  const saved = await request.put(`${API}/${id}`, { data: { data: { ...current.data, title }, baseVersionId: current.meta.latestVersionId } })
  expect(saved.ok()).toBe(true)
}

/** The page's out-of-date fields in English, as the module says them now. */
const outdatedInEnglish = async (request: APIRequestContext, id: string) =>
  ((await (await request.get('/api/packages/editorial/translations', { params: { collection: PAGES, id } })).json()) as { languages: { locale: string, paths: string[] }[] })
    .languages.find(language => language.locale === 'en')?.paths ?? []

test('a changed Dutch title leaves the English one out of date until it is marked as done or translated again', async ({ page }) => {
  await switchOn(page.request)
  await withHiddenEnglish(page.request)
  const stamp = Date.now()
  const created = await (await page.request.post(API, { data: { data: { title: `Over ons ${stamp}`, slug: `over-ons-${stamp}` } } })).json() as Entry
  const english = await page.request.put(`${API}/${created.id}`, { data: { data: { title: `About us ${stamp}` }, baseVersionId: created.meta.latestVersionId, locale: 'en' } })
  expect(english.ok()).toBe(true)
  await saveDutchTitle(page.request, created.id, `Wie wij zijn ${stamp}`)
  await expect.poll(() => outdatedInEnglish(page.request, created.id), { timeout: 15_000 }).toEqual(['title'])

  // The list: EN in the page's Translations column, and the filter Out of date finds it.
  await page.goto(`/collections/${PAGES}`)
  const row = page.getByRole('row').filter({ hasText: `Wie wij zijn ${stamp}` })
  await expect(row.getByTestId('entry-column-editorial-translations')).toHaveText('EN')
  await page.getByTestId('entry-column-filter-editorial-translations').click()
  await page.getByRole('option', { name: 'Out of date' }).click()
  await expect(row).toBeVisible()

  // The editor: one language out of date in the status row; the title in the Translations panel, with the new Dutch text.
  await page.goto(`/collections/${PAGES}/${created.id}`)
  await expect(page.getByTestId('entry-outdated')).toContainText('1 language out of date')
  const outdated = page.getByTestId('panel-editorial-translations').getByTestId('field-outdated')
  await expect(outdated).toHaveCount(1)
  await expect(outdated).toContainText(`New Dutch text: Wie wij zijn ${stamp}`)
  await outdated.getByRole('button', { name: 'Mark as done' }).click()
  await expect(outdated).toHaveCount(0)
  await expect(page.getByTestId('entry-outdated')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('panel-editorial-translations')).toContainText('Every translation is up to date.')
  await expect(page.getByTestId('entry-outdated')).toHaveCount(0)

  // Changed again in Dutch: translating the title again clears it as well.
  await saveDutchTitle(page.request, created.id, `Ons team ${stamp}`)
  await expect.poll(() => outdatedInEnglish(page.request, created.id), { timeout: 15_000 }).toEqual(['title'])
  const current = await (await page.request.get(`${API}/${created.id}`)).json() as Entry
  expect((await page.request.put(`${API}/${created.id}`, { data: { data: { title: `Our team ${stamp}` }, baseVersionId: current.meta.latestVersionId, locale: 'en' } })).ok()).toBe(true)
  await expect.poll(() => outdatedInEnglish(page.request, created.id), { timeout: 15_000 }).toEqual([])
})
