import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry } from '@shadestack/plugin-sdk/server'
import { setCustomRoles, tables } from '@shadestack/plugin-sdk/testing'
import { countMentions, createThread, deleteComment, editComment, listThreads, mentionable, replyToThread, resolveThread } from '../../server/comments.ts'
import { editorialThreads } from '../../server/editorial.sql.ts'
import { PAGES } from '../testing/fixtures/editorial-probe/plugin.ts'
import { editorialInstance, type Actor, type Editorial } from '../testing/instance.ts'

// Comment threads on entries (KA15): replies one level deep, resolving, own edits, mentions; no email.
describe('comment threads', () => {
  let e: Editorial
  let eva: Actor
  let tom: Actor
  let reader: Actor
  let page: string

  beforeEach(async () => {
    e = await editorialInstance()
    setCustomRoles([{ key: 'reader', actions: ['content.read', `collections.${PAGES}.read`] }])
    await e.test.owner.insert(tables.teamRoles).values({ key: 'reader', name: 'Reader' })
    eva = await e.member('Eva')
    tom = await e.member('Tom')
    reader = await e.member('Rob', 'editor', 'reader')
    page = (await createEntry(e.as(eva), PAGES, { data: { title: 'About us', slug: 'about-us' } })).id
  })
  afterEach(() => e.close())

  it('starts a thread on a field, replies with a mention, and counts it for the one mentioned until it is resolved', async () => {
    const thread = await createThread(e.as(eva), { collection: PAGES, id: page, fieldPath: 'title', body: 'Is this the right title?' })
    expect(thread).toMatchObject({ kind: 'comment', fieldPath: 'title', resolvedAt: null, createdBy: { name: 'Eva' }, comments: [{ body: 'Is this the right title?', author: { id: eva.id, name: 'Eva' }, mentions: [] }] })
    const replied = await replyToThread(e.as(eva), thread.id, { body: 'Tom, what do you think?', mentions: [tom.id] })
    expect(replied.comments.map(comment => [comment.body, comment.mentions.map(person => person.name)])).toEqual([['Is this the right title?', []], ['Tom, what do you think?', ['Tom']]])
    expect(await countMentions(e.as(tom))).toBe(1)
    expect(await countMentions(e.as(eva))).toBe(0)

    const resolved = await resolveThread(e.as(tom), thread.id, { resolved: true })
    expect(resolved).toMatchObject({ resolvedAt: expect.any(String), resolvedBy: { name: 'Tom' } })
    expect(await countMentions(e.as(tom))).toBe(0)
    // A reply opens it again.
    await replyToThread(e.as(eva), thread.id, { body: 'One more thing' })
    expect((await listThreads(e.as(reader), { collection: PAGES, id: page }))[0]).toMatchObject({ resolvedAt: null })
    expect((await mentionable(e.as(tom))).map(person => person.name)).toEqual(['Eva', 'Tom'])

    const actions = (await e.test.owner.select().from(tables.auditLog)).map(entry => entry.action)
    expect(actions).toEqual(expect.arrayContaining(['editorial.comments.create', 'editorial.comments.reply', 'editorial.comments.resolve']))
  })

  it('lets a reader read the threads, and only those who may update the entry write', async () => {
    const thread = await createThread(e.as(eva), { collection: PAGES, id: page, body: 'Check the address' })
    expect(await listThreads(e.as(reader), { collection: PAGES, id: page })).toHaveLength(1)
    await expect(createThread(e.as(reader), { collection: PAGES, id: page, body: 'Me too' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(replyToThread(e.as(reader), thread.id, { body: 'Me too' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(resolveThread(e.as(reader), thread.id, { resolved: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Nobody signed in, and the plugin acting as itself, read nothing.
    await expect(listThreads(e.test.ctx(null), { collection: PAGES, id: page })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(createThread(e.plugin(), { collection: PAGES, id: page, body: 'As the plugin' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('changes and deletes only your own comments; an admin deletes any, and a thread left empty goes', async () => {
    const thread = await createThread(e.as(eva), { collection: PAGES, id: page, body: 'Frist draft' })
    const [first] = thread.comments
    await expect(editComment(e.as(tom), first!.id, { body: 'Not mine' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(deleteComment(e.as(tom), first!.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const edited = await editComment(e.as(eva), first!.id, { body: 'First draft' })
    expect(edited.comments[0]).toMatchObject({ body: 'First draft', editedAt: expect.any(String) })

    const reply = (await replyToThread(e.as(tom), thread.id, { body: 'Looks fine' })).comments[1]!
    await deleteComment(e.as(tom), reply.id)
    const admin = await e.member('Ada', 'admin')
    await deleteComment(e.as(admin), first!.id)
    expect(await e.test.owner.select().from(editorialThreads)).toEqual([])
    const actions = (await e.test.owner.select().from(tables.auditLog)).map(entry => entry.action)
    expect(actions).toEqual(expect.arrayContaining(['editorial.comments.edit', 'editorial.comments.delete']))
  })

  it('refuses an empty or too long comment, a mention of nobody, and an unknown thread or entry', async () => {
    await expect(createThread(e.as(eva), { collection: PAGES, id: page, body: '  ' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createThread(e.as(eva), { collection: PAGES, id: page, body: 'x'.repeat(4001) })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createThread(e.as(eva), { collection: PAGES, id: page, body: 'Hello', mentions: ['00000000-0000-4000-8000-000000000000'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createThread(e.as(eva), { collection: PAGES, id: '00000000-0000-4000-8000-000000000000', body: 'Hello' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(replyToThread(e.as(eva), 'abc', { body: 'Hello' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(deleteComment(e.as(eva), '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('keeps who wrote a comment as a former team member once they are deleted', async () => {
    const thread = await createThread(e.as(tom), { collection: PAGES, id: page, body: 'Bye' })
    await e.test.owner.delete(tables.teamMembers).where(eq(tables.teamMembers.id, tom.id))
    const [kept] = await listThreads(e.as(eva), { collection: PAGES, id: page })
    expect(kept).toMatchObject({ id: thread.id, createdBy: null, comments: [{ body: 'Bye', author: null }] })
  })
})
