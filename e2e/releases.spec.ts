import { expect, test, type Page } from '@playwright/test'
import { createEntry, PAGES, POSTS, switchOn } from './editorial.ts'

/*
 * Releases (decision editorial:0001): two pages and a post (the fixture's) are added to one release from their editors, and go
 * live together with Publish now on the release's screen.
 */

/** Adds the entry open in the editor to a release: a new one with `name`, or the existing one called `name`. */
async function addToRelease(page: Page, name: string, isNew: boolean) {
  await page.getByTestId('release-add').click()
  const dialog = page.getByRole('dialog', { name: 'Add to release' })
  if (isNew) {
    await dialog.getByLabel('Name').fill(name)
  } else {
    await dialog.getByRole('combobox', { name: 'Release' }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  await dialog.getByRole('button', { name: 'Add to release' }).click()
  await expect(page.getByTestId('release-add')).toHaveAccessibleName(`In release: ${name}`)
  // And in the status row, as a link to the release.
  await expect(page.getByTestId('release-chip')).toHaveText(`In release: ${name}`)
}

test.beforeEach(async ({ page }) => {
  await switchOn(page.request)
})

test('pages and an entry added to a release go live together', async ({ page }) => {
  const stamp = Date.now()
  const name = `Spring campaign ${stamp}`
  const sale = await createEntry(page.request, PAGES, { title: 'Spring sale', slug: `spring-sale-${stamp}` })
  const lookbook = await createEntry(page.request, PAGES, { title: 'Lookbook', slug: `lookbook-${stamp}` })
  const post = await createEntry(page.request, POSTS, { title: `Spring news ${stamp}`, slug: `spring-news-${stamp}` })

  // The first page starts a new release from the editor's bar; the second page and the post join it.
  await page.goto(`/collections/${PAGES}/${sale}`)
  await addToRelease(page, name, true)
  await page.goto(`/collections/${PAGES}/${lookbook}`)
  await addToRelease(page, name, false)
  await page.goto(`/collections/${POSTS}/${post}`)
  await addToRelease(page, name, false)

  // The release, from the sidebar.
  await page.goto('/plugins/editorial/releases')
  await page.getByRole('link', { name, exact: true }).click()
  const items = page.getByTestId('release-items')
  await expect(items.getByRole('listitem')).toHaveCount(3)
  await expect(items.getByRole('link', { name: 'Spring sale' })).toBeVisible()
  await page.getByRole('button', { name: 'Publish now' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Publish now' }).click()
  await expect(page.getByText(/^Published by /)).toBeVisible()

  for (const [collection, id] of [[PAGES, sale], [PAGES, lookbook], [POSTS, post]] as const) {
    expect((await (await page.request.get(`/api/collections/${collection}/${id}`)).json() as { meta: { status: string } }).meta.status).toBe('published')
  }
})

test('shows an unknown release as not found, not as an empty page', async ({ page }) => {
  await page.goto('/plugins/editorial/releases/00000000-0000-0000-0000-000000000000')
  await expect(page.getByText('404')).toBeVisible()
  await expect(page.getByText('Release not found')).toBeVisible()
})
