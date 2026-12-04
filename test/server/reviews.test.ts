import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, deleteEntry, getEntry, publishEntry, saveEntry, type ServiceContext } from '@shadestack/module-sdk/server'
import { setCustomRoles, tables } from '@shadestack/module-sdk/testing'
import { listThreads } from '../../server/comments.ts'
import { editorialReviewRequests } from '../../server/editorial.sql.ts'
import { approveReview, countReviewQueue, getReviewQueue, listReviewRequests, reviewInbox, sendBackReview, submitForReview, withdrawReview } from '../../server/reviews.ts'
import { PAGES, POSTS } from '../testing/fixtures/editorial-probe/module.ts'
import { editorialInstance, type Actor, type Editorial } from '../testing/instance.ts'

// Review requests (decision editorial:0001 points 8–13).
describe('review workflows', () => {
  let e: Editorial
  let writer: Actor
  let reviewer: Actor

  const WRITER = ['content.read', `collections.${PAGES}.read`, `collections.${PAGES}.create`, `collections.${PAGES}.update`, 'media.read']

  beforeEach(async () => {
    e = await editorialInstance()
    // A writer role: may edit pages, not publish them (decision 0010).
    setCustomRoles([{ key: 'writer', actions: WRITER }])
    await e.test.owner.insert(tables.teamRoles).values({ key: 'writer', name: 'Writer' })
    writer = await e.member('Wendy', 'editor', 'writer')
    reviewer = await e.member('Rita')
  })
  afterEach(() => e.close())

  const asWriter = () => e.as(writer)
  const asReviewer = () => e.as(reviewer)
  const page = (title: string, slug: string, ctx = asWriter()) => createEntry(ctx, PAGES, { data: { title, slug } })
  const rows = () => e.test.owner.select().from(editorialReviewRequests)

  it('a writer submits, a reviewer approves: the submitted version is published, by the reviewer', async () => {
    const entry = await page('Opening hours', 'opening-hours')
    const v2 = await saveEntry(asWriter(), PAGES, entry.id, { data: { ...entry.data, title: 'Opening hours daily' }, baseVersionId: entry.meta.latestVersionId })
    const request = await submitForReview(asWriter(), { collection: PAGES, id: entry.id, note: 'Ready' })
    expect(request).toMatchObject({ status: 'pending', versionId: v2.meta.latestVersionId, title: 'Opening hours daily', note: 'Ready', submittedBy: { name: 'Wendy' }, changedSince: false })

    // The writer may not approve; the reviewer sees it waiting.
    await expect(approveReview(asWriter(), request.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await getReviewQueue(asReviewer())).map(item => item.id)).toEqual([request.id])
    expect(await getReviewQueue(asWriter())).toEqual([])
    // The module acting as itself has no review queue (decision 0011).
    await expect(getReviewQueue(e.plugin())).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect(await countReviewQueue(asReviewer())).toBe(1)
    // SHADE's Inbox lists it for the reviewer only.
    expect((await reviewInbox(asReviewer())).items).toEqual([{ id: request.id, title: 'Opening hours daily', detail: 'Wendy: Ready', at: request.createdAt, to: '/plugins/editorial/reviews' }])
    expect((await reviewInbox(asWriter())).items).toEqual([])

    // Edited after submitting: approving still publishes the reviewed version.
    await saveEntry(asWriter(), PAGES, entry.id, { data: { ...v2.data, title: 'Open daily, not on Sunday' }, baseVersionId: v2.meta.latestVersionId })
    expect((await getReviewQueue(asReviewer()))[0]!.changedSince).toBe(true)
    const approved = await approveReview(asReviewer(), request.id, { comment: 'Nice' })
    expect(approved).toMatchObject({ status: 'approved', comment: 'Nice', reviewedBy: { name: 'Rita' } })
    expect((await getEntry(asReviewer(), PAGES, entry.id)).meta.publishedVersionId).toBe(v2.meta.latestVersionId)
    const actions = (await e.test.owner.select().from(tables.auditLog)).map(row => row.action)
    expect(actions).toEqual(expect.arrayContaining(['editorial.reviews.submit', 'editorial.reviews.approve', `collections.${PAGES}.publish`]))
    await expect(approveReview(asReviewer(), request.id)).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('lists what a reviewer may publish however many others wait, and counts it alike', async () => {
    setCustomRoles([{ key: 'writer', actions: WRITER }, { key: 'post-reviewer', actions: ['content.read', `collections.${POSTS}.read`, `collections.${POSTS}.publish`] }])
    await e.test.owner.insert(tables.teamRoles).values({ key: 'post-reviewer', name: 'Post reviewer' })
    const long = new Date('2026-01-01T00:00:00Z')
    await e.test.owner.insert(editorialReviewRequests).values(Array.from({ length: 205 }, () => ({ collection: PAGES, entryId: randomUUID(), versionId: randomUUID(), createdAt: long })))
    const [post] = await e.test.owner.insert(editorialReviewRequests).values({ collection: POSTS, entryId: randomUUID(), versionId: randomUUID() }).returning()
    const postReviewer = e.as(await e.member('Piet', 'editor', 'post-reviewer'))
    expect((await getReviewQueue(postReviewer)).map(request => request.id)).toEqual([post!.id])
    expect(await countReviewQueue(postReviewer)).toBe(1)
    expect(await countReviewQueue(asReviewer())).toBe(206)
  })

  it('refuses to withdraw a request decided meanwhile, and audits nothing', async () => {
    const entry = await page('Hours', 'hours')
    const request = await submitForReview(asWriter(), { collection: PAGES, id: entry.id })
    const db = Object.create(e.test.owner, {
      transaction: { value: async (run: never, config?: never) => {
        await e.test.owner.update(editorialReviewRequests).set({ status: 'sent-back' }).where(eq(editorialReviewRequests.id, request.id))
        return e.test.owner.transaction(run, config)
      } }
    }) as typeof e.test.owner
    const withdrawing = Object.create(asWriter(), { db: { value: db } }) as ServiceContext
    await expect(withdrawReview(withdrawing, request.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await e.test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'editorial.reviews.withdraw'))).toEqual([])
    await expect(approveReview(asReviewer(), 'abc')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('withdraws the pending requests of an entry that is deleted', async () => {
    const entry = await page('Gone', 'gone')
    const request = await submitForReview(asWriter(), { collection: PAGES, id: entry.id })
    await deleteEntry(asReviewer(), PAGES, entry.id)
    // Heard durably (the module's `on`): the worker withdraws them.
    await e.work()
    const [row] = await e.test.owner.select().from(editorialReviewRequests).where(eq(editorialReviewRequests.id, request.id))
    expect(row!.status).toBe('withdrawn')
    expect(await countReviewQueue(asReviewer())).toBe(0)
  })

  it('approves and publishes together: a withdrawal in between leaves neither half done (state machines S1)', async () => {
    const entry = await page('Prices', 'prices')
    const request = await submitForReview(asWriter(), { collection: PAGES, id: entry.id })
    // The writer withdraws while the approval's transaction is open: it waits for the request's row, then finds it decided.
    let withdrawal: Promise<string> | undefined
    const db = Object.create(e.test.owner, {
      transaction: { value: (run: (tx: typeof e.test.owner) => Promise<unknown>, config?: never) => e.test.owner.transaction(async (tx) => {
        const result = await run(tx as never)
        withdrawal ??= withdrawReview(asWriter(), request.id).then(() => 'withdrawn', (error: { code?: string }) => error.code ?? 'error')
        return result
      }, config) }
    }) as typeof e.test.owner
    await approveReview(Object.create(asReviewer(), { db: { value: db } }) as ServiceContext, request.id)
    expect(await withdrawal).toBe('CONFLICT')
    const [row] = await rows()
    expect(row!.status).toBe('approved')
    expect((await getEntry(asReviewer(), PAGES, entry.id)).meta.publishedVersionId).toBe(row!.versionId)
  })

  it('sends back with a comment, which the writer sees in the review thread; resubmitting replaces a pending request', async () => {
    const entry = await page('Prices', 'prices')
    await expect(sendBackReview(asReviewer(), (await submitForReview(asWriter(), { collection: PAGES, id: entry.id })).id, { comment: '' })).rejects.toMatchObject({ code: 'VALIDATION' })
    const pending = (await listReviewRequests(asWriter(), { collection: PAGES, id: entry.id }))[0]!
    const sentBack = await sendBackReview(asReviewer(), pending.id, { comment: 'Add the VAT note' })
    expect(sentBack).toMatchObject({ status: 'sent-back', comment: 'Add the VAT note' })
    expect((await getEntry(asWriter(), PAGES, entry.id)).meta.status).toBe('draft')
    const [thread] = await listThreads(asWriter(), { collection: PAGES, id: entry.id })
    expect(thread).toMatchObject({ kind: 'review', comments: [{ body: 'Add the VAT note', author: { name: 'Rita' } }] })

    const first = await submitForReview(asWriter(), { collection: PAGES, id: entry.id })
    const second = await submitForReview(asWriter(), { collection: PAGES, id: entry.id, note: 'Again' })
    const history = await listReviewRequests(asWriter(), { collection: PAGES, id: entry.id })
    expect(history.find(item => item.id === first.id)?.status).toBe('superseded')
    expect(history[0]).toMatchObject({ id: second.id, status: 'pending' })
    expect((await withdrawReview(asWriter(), second.id)).status).toBe('withdrawn')
  })

  it('refuses what cannot be reviewed', async () => {
    const entry = await page('Live', 'live', asReviewer())
    await publishEntry(asReviewer(), PAGES, entry.id, {})
    await expect(submitForReview(asWriter(), { collection: PAGES, id: entry.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    const bot = await e.member('Bot', 'ai')
    await expect(submitForReview(e.as(bot), { collection: POSTS, id: '1' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
