import { expect, test } from '@playwright/test'
import { createEntry, PAGES, switchOn } from './editorial.ts'

/*
 * Comment threads (KA15): an editor starts a thread on a page in the editor's Comments panel, replies in it, resolves it
 * (it leaves the open list, and comes back with Show resolved threads) and deletes their own reply.
 */
test('starts a thread on a page, replies, resolves it and deletes a reply', async ({ page }) => {
  await switchOn(page.request)
  const stamp = Date.now()
  const id = await createEntry(page.request, PAGES, { title: `Contact ${stamp}`, slug: `contact-${stamp}` })

  await page.goto(`/collections/${PAGES}/${id}`)
  const panel = page.getByTestId('panel-editorial-comments')
  await expect(panel.getByText('No comments yet.')).toBeVisible()
  await expect(page.getByTestId('comments-chip')).toHaveCount(0)
  await panel.getByLabel('New comment').fill('Is the phone number still right?')
  await panel.getByRole('button', { name: 'Comment', exact: true }).click()
  const thread = panel.getByTestId('comment-thread')
  await expect(thread).toHaveCount(1)
  await expect(thread).toContainText('Is the phone number still right?')

  await thread.getByRole('textbox', { name: 'Reply' }).fill('Checked: yes.')
  await thread.getByRole('button', { name: 'Send' }).click()
  await expect(thread.getByTestId('comment')).toHaveCount(2)
  // The status row says it in short.
  await expect(page.getByTestId('comments-chip')).toHaveText('1 open comment')

  // Deleting one's own reply leaves the thread.
  await thread.getByTestId('comment').nth(1).getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).or(page.getByRole('dialog').getByRole('button', { name: 'Delete' })).first().click()
  await expect(thread.getByTestId('comment')).toHaveCount(1)

  // Resolved: out of the open list, back with Show resolved threads.
  await thread.getByRole('button', { name: 'Resolve' }).click()
  await expect(panel.getByText('No comments yet.')).toBeVisible()
  await expect(page.getByTestId('comments-chip')).toHaveCount(0)
  await panel.getByRole('switch', { name: 'Show resolved threads' }).click()
  await expect(thread).toContainText('Resolved by')
  const threads = await (await page.request.get('/api/packages/editorial/threads', { params: { collection: PAGES, id } })).json() as { resolvedAt: string | null }[]
  expect(threads).toMatchObject([{ resolvedAt: expect.any(String) }])
})
