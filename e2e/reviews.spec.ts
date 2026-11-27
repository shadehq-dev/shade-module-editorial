import { expect, test } from '@playwright/test'
import { createTeamMember, signIn } from '@shadestack/e2e/helpers'
import { createEntry, PAGES, switchOn } from './editorial.ts'

/*
 * Review workflows (decision editorial:0001): a writer whose role may edit pages but not publish them submits a page for review;
 * a reviewer sends it back with a comment the writer sees on the page, then approves the next request, which
 * publishes the submitted version. The pages are the fixture's.
 */
test('a writer submits for review, a reviewer sends back and then approves', async ({ page, browser }) => {
  await switchOn(page.request)
  const stamp = Date.now()
  const email = `writer-${stamp}@example.test`
  const password = `a-long-enough-password-${stamp}`
  const title = `Opening hours ${stamp}`

  const role = await page.request.post('/api/roles', { data: { key: `writer-${stamp}`, name: `Writer ${stamp}`, grants: ['content.read', `collections.${PAGES}.read`, `collections.${PAGES}.create`, `collections.${PAGES}.update`, 'media.read'].map(action => ({ action })) } })
  expect(role.ok()).toBe(true)
  await createTeamMember(page.request, { email, name: 'Wendy Writer', role: 'editor', password, customRole: `writer-${stamp}` })
  const id = await createEntry(page.request, PAGES, { title, slug: `opening-hours-${stamp}` })

  // Wendy signs in from an address of their own (the sign-in rate limit counts per address).
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.37' } })
  const wendy = await context.newPage()
  await signIn(wendy, email, password)

  // No Publish for them: Submit for review instead.
  await wendy.goto(`/collections/${PAGES}/${id}`)
  await expect(wendy.getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0)
  await wendy.getByTestId('review-submit').click()
  const submit = wendy.getByRole('dialog', { name: 'Submit for review' })
  await submit.getByLabel('Note for the reviewer').fill('Ready for the weekend')
  await submit.getByRole('button', { name: 'Submit for review' }).click()
  await expect(wendy.getByTestId('review-status')).toContainText('Waiting for review')
  expect((await wendy.request.post(`/api/collections/${PAGES}/${id}/publish`, { data: {} })).status()).toBe(403)

  // What waits for the reviewer is in the Inbox, under Reviews, with who asked and why; it opens the reviews.
  await page.goto('/inbox?source=editorial%3Areviews')
  await expect(page.getByTestId('inbox-see-all')).toHaveAttribute('href', '/plugins/editorial/reviews')
  const waiting = page.getByTestId('inbox-list').getByRole('link', { name: new RegExp(title) })
  await expect(waiting).toContainText('Wendy Writer: Ready for the weekend', { timeout: 15_000 })
  await waiting.click()
  await expect(page).toHaveURL(/\/plugins\/editorial\/reviews$/)

  // The reviewer sends it back.
  const card = page.getByTestId(`review-${id}`)
  await expect(card.getByText('Ready for the weekend')).toBeVisible({ timeout: 15_000 })
  await card.getByRole('button', { name: 'Compare' }).click()
  await expect(page.getByRole('dialog', { name: `Changes in ${title}` })).toBeVisible()
  await page.keyboard.press('Escape')
  await card.getByRole('button', { name: 'Send back' }).click()
  const sendBack = page.getByRole('dialog', { name: `Send ${title} back?` })
  await sendBack.getByLabel('Comment').fill('Add the holiday hours')
  await sendBack.getByRole('button', { name: 'Send back' }).click()
  await expect(card).toHaveCount(0)

  // Wendy sees why, on the page and in its review thread, and submits again.
  await wendy.reload()
  await expect(wendy.getByTestId('review-status')).toContainText('Sent back by')
  await wendy.getByTestId('review-status').click()
  await expect(wendy.getByTestId('review-status-detail')).toContainText('Add the holiday hours')
  await wendy.keyboard.press('Escape')
  await wendy.getByTestId('review-submit').click()
  await wendy.getByRole('dialog', { name: 'Submit for review' }).getByRole('button', { name: 'Submit for review' }).click()
  await expect(wendy.getByTestId('review-status')).toContainText('Waiting for review')

  // Approved: the page is live.
  await page.reload()
  await card.getByRole('button', { name: 'Approve and publish' }).click()
  await page.getByRole('dialog', { name: `Approve ${title}?` }).getByRole('button', { name: 'Approve and publish' }).click()
  await expect(card).toHaveCount(0)
  const live = await (await page.request.get(`/api/collections/${PAGES}/${id}`)).json() as { meta: { status: string } }
  expect(live.meta.status).toBe('published')
  await context.close()
})
