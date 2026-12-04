import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { can, createEntry, saveEntry, type ServiceContext } from '@shadestack/module-sdk/server'
import { editorialTools } from '../../server/mcp.ts'
import { addToRelease, createRelease } from '../../server/releases.ts'
import { createSchedule } from '../../server/schedules.ts'
import { PAGES, POSTS } from '../testing/fixtures/editorial-probe/module.ts'
import { editorialInstance, inMinutes, type Editorial } from '../testing/instance.ts'

// The AI's tools (E4): reading, submitting for review and commenting, each only where the AI may read or update itself.
describe('the MCP tools', () => {
  let e: Editorial
  let eva: ServiceContext
  let bot: ServiceContext

  beforeEach(async () => {
    e = await editorialInstance()
    eva = e.as(await e.member('Eva'))
    bot = e.as(await e.member('Bot', 'ai'))
  })
  afterEach(() => e.close())

  const run = (name: string, input: Record<string, unknown>, ctx = bot) => {
    const { spec } = editorialTools.find(tool => tool.spec.name === name)!
    // Core checks the tool's action before the handler; the AI holds it.
    expect(can(ctx.actor, spec.action as never)).toBe(true)
    return spec.handler(ctx, spec.input.parse(input))
  }

  it('reads what is scheduled, in a release, waiting for review and said in comments, of what the AI may read', async () => {
    const page = await createEntry(eva, PAGES, { data: { title: 'Summer', slug: 'summer' } })
    const post = await createEntry(eva, POSTS, { data: { title: 'News', slug: 'news' } })
    const schedule = await createSchedule(eva, { target: { type: 'entry', collection: PAGES, id: page.id }, action: 'publish', ...inMinutes(30) })
    const release = await createRelease(eva, { name: 'Summer' })
    await addToRelease(eva, release.id, { collection: PAGES, id: page.id })
    await addToRelease(eva, release.id, { collection: POSTS, id: post.id })

    expect(await run('editorial_list_schedules', { collection: PAGES, id: page.id })).toMatchObject({ schedules: [{ id: schedule.id, status: 'pending' }] })
    // The AI reads no posts: neither their schedules, nor them in a release.
    await expect(run('editorial_list_schedules', { collection: POSTS, id: post.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await run('editorial_list_releases', {})).toMatchObject({ releases: [{ id: release.id, name: 'Summer', itemCount: 2, entries: [{ collection: PAGES, entryId: page.id }] }] })

    // It submits a page for review, comments on it, and reads both back.
    const saved = await saveEntry(bot, PAGES, page.id, { data: { ...page.data, title: 'Summer sale' }, baseVersionId: page.meta.latestVersionId })
    expect(await run('editorial_submit_for_review', { collection: PAGES, id: page.id, note: 'A better title' })).toMatchObject({ status: 'pending', versionId: saved.meta.latestVersionId })
    expect(await run('editorial_list_review_requests', {})).toMatchObject({ requests: [{ collection: PAGES, entryId: page.id, note: 'A better title' }] })
    const thread = await run('editorial_add_comment', { collection: PAGES, id: page.id, fieldPath: 'title', body: 'Shorter?' }) as { id: string }
    await run('editorial_add_comment', { collection: PAGES, id: page.id, threadId: thread.id, body: 'Or keep it.' })
    expect(await run('editorial_list_comment_threads', { collection: PAGES, id: page.id })).toMatchObject({ threads: [{ id: thread.id, comments: [{ body: 'Shorter?' }, { body: 'Or keep it.' }] }] })
    expect(await run('editorial_list_outdated_translations', { collection: PAGES, id: page.id })).toEqual({ languages: [] })
  })

  it('refuses a comment or a review where the AI may not update, and a thread of another entry', async () => {
    const post = await createEntry(eva, POSTS, { data: { title: 'News', slug: 'news' } })
    const page = await createEntry(eva, PAGES, { data: { title: 'Other', slug: 'other' } })
    await expect(run('editorial_add_comment', { collection: POSTS, id: post.id, body: 'Hi' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(run('editorial_submit_for_review', { collection: POSTS, id: post.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const thread = await run('editorial_add_comment', { collection: PAGES, id: page.id, body: 'Hi' }) as { id: string }
    const another = await createEntry(eva, PAGES, { data: { title: 'Third', slug: 'third' } })
    await expect(run('editorial_add_comment', { collection: PAGES, id: another.id, threadId: thread.id, body: 'Elsewhere' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
