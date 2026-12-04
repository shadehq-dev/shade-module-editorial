import { and, asc, count, eq, inArray, isNull, sql } from 'drizzle-orm'
import type * as z from 'zod'
import {
  assertCan,
  assertMayChangeEntry,
  can,
  forbidden,
  getEntry,
  inTransaction,
  normalizeUuid,
  notFound,
  parseInput,
  recordAudit,
  teamMemberIdOf,
  validation,
  type DbOrTx,
  type ServiceContext
} from '@shadestack/module-sdk/server'
import { CommentInput, CreateThreadInput, EntryTarget, ResolveInput, type Comment, type Person, type Thread } from '../shared/schema.ts'
import { actionOn, assertPerson, namesOf, personOf } from './common.ts'
import { editorialComments as comments, editorialReleases, editorialReviewRequests, editorialSchedules, editorialThreads as threads } from './editorial.sql.ts'

/*
 * Comment threads on an entry (KA15): on the whole entry or one field, with replies one level deep, resolved and
 * reopened, each comment editable and deletable by its author (any by an admin). Reading needs the collection's read
 * action, writing its update action. `@` mentions name team members; the module's sidebar badge counts the open
 * threads that mention you. No email. Audit `editorial.comments.*`.
 */

type ThreadRow = typeof threads.$inferSelect
type CommentRow = typeof comments.$inferSelect

/** The entry, read as `ctx` reads it: NOT_FOUND when gone, FORBIDDEN without its read action. */
async function entryOf(ctx: ServiceContext, collection: string, id: string) {
  return { id: (await getEntry(ctx, collection, id)).id }
}

/** May write on the entry's threads: the collection's update action, within the team member's entry limits. */
async function assertMayWrite(ctx: ServiceContext, collection: string, entryId: string): Promise<string> {
  assertCan(ctx.actor, actionOn(collection, 'update'))
  const entry = await entryOf(ctx, collection, entryId)
  await assertMayChangeEntry(ctx, collection, entry.id, 'update')
  return entry.id
}

/** The mentioned team members, each once: VALIDATION for one SHADE doesn't know. */
async function checkMentions(ctx: ServiceContext, ids: readonly string[]): Promise<string[]> {
  const unique = [...new Set(ids.map(id => id.toLowerCase()))]
  if (!unique.length) return []
  const names = await namesOf(ctx, unique)
  if (unique.some(id => !names.has(id))) throw validation({ key: 'editorial.errors.unknownMention' }, 'Mention team members only', [{ path: 'mentions', message: 'Not a team member', key: 'editorial.errors.unknownMention' }])
  return unique
}

async function threadsOf(ctx: ServiceContext, rows: readonly ThreadRow[]): Promise<Thread[]> {
  if (!rows.length) return []
  const all = await ctx.db.select().from(comments).where(inArray(comments.threadId, rows.map(row => row.id))).orderBy(asc(comments.createdAt), asc(comments.id))
  const names = await namesOf(ctx, [...rows.flatMap(row => [row.createdBy, row.resolvedBy]), ...all.flatMap(row => [row.authorId, ...row.mentions])])
  const commentOf = (row: CommentRow): Comment => ({
    id: row.id,
    body: row.body,
    author: personOf(names, row.authorId),
    mentions: row.mentions.map(id => personOf(names, id)!),
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null
  })
  return rows.map(row => ({
    id: row.id,
    collection: row.collection,
    entryId: row.entryId,
    fieldPath: row.fieldPath,
    kind: row.kind as Thread['kind'],
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    resolvedBy: personOf(names, row.resolvedBy),
    createdBy: personOf(names, row.createdBy),
    createdAt: row.createdAt.toISOString(),
    comments: all.filter(comment => comment.threadId === row.id).map(commentOf)
  }))
}

async function threadRow(ctx: ServiceContext, id: string): Promise<ThreadRow> {
  const key = normalizeUuid(id)
  const [row] = key ? await ctx.db.select().from(threads).where(eq(threads.id, key)) : []
  if (!row) throw notFound({ key: 'editorial.errors.threadNotFound' }, 'Thread not found')
  return row
}

async function commentRow(ctx: ServiceContext, id: string): Promise<{ comment: CommentRow, thread: ThreadRow }> {
  const key = normalizeUuid(id)
  const [row] = key ? await ctx.db.select({ comment: comments, thread: threads }).from(comments).innerJoin(threads, eq(threads.id, comments.threadId)).where(eq(comments.id, key)) : []
  if (!row) throw notFound({ key: 'editorial.errors.commentNotFound' }, 'Comment not found')
  return row
}

/** An entry's threads, oldest first (at most 200): open ones and resolved ones. Permission: reading the entry. */
export async function listThreads(ctx: ServiceContext, query: z.input<typeof EntryTarget>): Promise<Thread[]> {
  const { collection, id } = parseInput(EntryTarget, query)
  assertCan(ctx.actor, actionOn(collection, 'read'))
  const entry = await entryOf(ctx, collection, id)
  const rows = await ctx.db.select().from(threads).where(and(eq(threads.collection, collection), eq(threads.entryId, entry.id))).orderBy(asc(threads.createdAt)).limit(200)
  return threadsOf(ctx, rows)
}

/** Starts a thread on an entry, or one of its fields, with its first comment. Permission: updating the entry. Audit `editorial.comments.create`. */
export async function createThread(ctx: ServiceContext, input: z.input<typeof CreateThreadInput>): Promise<Thread> {
  assertPerson(ctx)
  const { collection, id, fieldPath, body, mentions } = parseInput(CreateThreadInput, input)
  const entryId = await assertMayWrite(ctx, collection, id)
  const mentioned = await checkMentions(ctx, mentions)
  const author = teamMemberIdOf(ctx)
  const row = await inTransaction(ctx, async ({ db: tx }) => {
    const [thread] = await tx.insert(threads).values({ collection, entryId, fieldPath: fieldPath ?? null, kind: 'comment', createdBy: author }).returning()
    const [comment] = await tx.insert(comments).values({ threadId: thread!.id, body, authorId: author, mentions: mentioned }).returning()
    await recordAudit(tx, ctx, { action: 'editorial.comments.create', targetType: collection, targetId: entryId, summary: 'Started a comment thread', meta: { threadId: thread!.id, commentId: comment!.id, ...(fieldPath ? { fieldPath } : {}), ...(mentioned.length ? { mentions: mentioned } : {}) } })
    return thread!
  })
  return (await threadsOf(ctx, [row]))[0]!
}

/** Replies to a thread. Permission: updating its entry. A resolved thread opens again. Audit `editorial.comments.reply`. */
export async function replyToThread(ctx: ServiceContext, threadId: string, input: z.input<typeof CommentInput>): Promise<Thread> {
  assertPerson(ctx)
  const thread = await threadRow(ctx, threadId)
  const { body, mentions } = parseInput(CommentInput, input)
  await assertMayWrite(ctx, thread.collection, thread.entryId)
  const mentioned = await checkMentions(ctx, mentions)
  await inTransaction(ctx, async ({ db: tx }) => {
    const [comment] = await tx.insert(comments).values({ threadId: thread.id, body, authorId: teamMemberIdOf(ctx), mentions: mentioned }).returning()
    await tx.update(threads).set({ resolvedAt: null, resolvedBy: null }).where(eq(threads.id, thread.id))
    await recordAudit(tx, ctx, { action: 'editorial.comments.reply', targetType: thread.collection, targetId: thread.entryId, summary: 'Replied in a comment thread', meta: { threadId: thread.id, commentId: comment!.id, ...(mentioned.length ? { mentions: mentioned } : {}) } })
  })
  return (await threadsOf(ctx, [await threadRow(ctx, thread.id)]))[0]!
}

/** Changes your own comment. Permission: its author, who may still update the entry. Audit `editorial.comments.edit`. */
export async function editComment(ctx: ServiceContext, commentId: string, input: z.input<typeof CommentInput>): Promise<Thread> {
  assertPerson(ctx)
  const { comment, thread } = await commentRow(ctx, commentId)
  const { body, mentions } = parseInput(CommentInput, input)
  if (!comment.authorId || comment.authorId !== teamMemberIdOf(ctx)) throw forbidden({ key: 'editorial.errors.ownCommentsOnly' }, 'You may change only your own comments')
  await assertMayWrite(ctx, thread.collection, thread.entryId)
  const mentioned = await checkMentions(ctx, mentions)
  await inTransaction(ctx, async ({ db: tx }) => {
    await tx.update(comments).set({ body, mentions: mentioned, editedAt: new Date() }).where(eq(comments.id, comment.id))
    await recordAudit(tx, ctx, { action: 'editorial.comments.edit', targetType: thread.collection, targetId: thread.entryId, summary: 'Changed a comment', meta: { threadId: thread.id, commentId: comment.id } })
  })
  return (await threadsOf(ctx, [thread]))[0]!
}

/**
 * Deletes a comment: its author (who may still update the entry), or an admin. A thread left without comments goes
 * with it. Audit `editorial.comments.delete`.
 */
export async function deleteComment(ctx: ServiceContext, commentId: string): Promise<void> {
  assertPerson(ctx)
  const { comment, thread } = await commentRow(ctx, commentId)
  const own = !!comment.authorId && comment.authorId === teamMemberIdOf(ctx)
  if (own) await assertMayWrite(ctx, thread.collection, thread.entryId)
  else if (ctx.actor?.role !== 'admin') throw forbidden({ key: 'editorial.errors.ownCommentsOnly' }, 'You may delete only your own comments')
  await inTransaction(ctx, async ({ db: tx }) => {
    await tx.delete(comments).where(eq(comments.id, comment.id))
    const [left] = await tx.select({ n: count() }).from(comments).where(eq(comments.threadId, thread.id))
    if (!left?.n) await tx.delete(threads).where(eq(threads.id, thread.id))
    await recordAudit(tx, ctx, { action: 'editorial.comments.delete', targetType: thread.collection, targetId: thread.entryId, summary: own ? 'Deleted a comment' : 'Deleted another team member\'s comment', meta: { threadId: thread.id, commentId: comment.id } })
  })
}

/** Resolves or reopens a thread. Permission: updating its entry. Audit `editorial.comments.resolve` or `.reopen`. */
export async function resolveThread(ctx: ServiceContext, threadId: string, input: z.input<typeof ResolveInput>): Promise<Thread> {
  assertPerson(ctx)
  const thread = await threadRow(ctx, threadId)
  const { resolved } = parseInput(ResolveInput, input)
  await assertMayWrite(ctx, thread.collection, thread.entryId)
  const row = await inTransaction(ctx, async ({ db: tx }) => {
    const [changed] = await tx.update(threads).set(resolved ? { resolvedAt: new Date(), resolvedBy: teamMemberIdOf(ctx) } : { resolvedAt: null, resolvedBy: null }).where(eq(threads.id, thread.id)).returning()
    await recordAudit(tx, ctx, { action: resolved ? 'editorial.comments.resolve' : 'editorial.comments.reopen', targetType: thread.collection, targetId: thread.entryId, summary: resolved ? 'Resolved a comment thread' : 'Reopened a comment thread', meta: { threadId: thread.id } })
    return changed!
  })
  return (await threadsOf(ctx, [row]))[0]!
}

/**
 * Adds what a reviewer said to the entry's review thread (the open one, or a new one), in the reviewer's transaction
 * `tx`: called by the review services, which checked the reviewer's rights.
 */
export async function addReviewMessage(tx: DbOrTx, ctx: ServiceContext, collection: string, entryId: string, body: string): Promise<void> {
  const author = teamMemberIdOf(ctx)
  const [open] = await tx.select({ id: threads.id }).from(threads)
    .where(and(eq(threads.collection, collection), eq(threads.entryId, entryId), eq(threads.kind, 'review'), isNull(threads.resolvedAt))).limit(1)
  const threadId = open?.id ?? (await tx.insert(threads).values({ collection, entryId, kind: 'review', createdBy: author }).returning({ id: threads.id }))[0]!.id
  await tx.insert(comments).values({ threadId, body: body.slice(0, 4000), authorId: author })
}

/** How many open threads mention the signed-in team member, in collections they may read. */
export async function countMentions(ctx: ServiceContext): Promise<number> {
  assertPerson(ctx)
  const me = teamMemberIdOf(ctx)
  if (!me) return 0
  const rows = await ctx.db.selectDistinct({ id: threads.id, collection: threads.collection }).from(threads)
    .innerJoin(comments, eq(comments.threadId, threads.id))
    .where(and(isNull(threads.resolvedAt), sql`${me}::uuid = any(${comments.mentions})`))
  return rows.filter(row => can(ctx.actor, actionOn(row.collection, 'read'))).length
}

/**
 * The team members a comment can mention, by name: everyone who wrote a comment, scheduled, submitted or reviewed
 * something, or made a release here, and the caller. (SHADE gives modules no list of the whole team: an admin's screen
 * reads its own Team list instead.) Any signed-in team member.
 */
export async function mentionable(ctx: ServiceContext): Promise<Person[]> {
  assertPerson(ctx)
  const ids = new Set<string>()
  const me = teamMemberIdOf(ctx)
  if (me) ids.add(me)
  const add = (rows: { id: string | null }[]) => rows.forEach(row => row.id && ids.add(row.id))
  add(await ctx.db.selectDistinct({ id: comments.authorId }).from(comments).limit(500))
  add(await ctx.db.selectDistinct({ id: editorialSchedules.createdBy }).from(editorialSchedules).limit(500))
  add(await ctx.db.selectDistinct({ id: editorialReviewRequests.submittedBy }).from(editorialReviewRequests).limit(500))
  add(await ctx.db.selectDistinct({ id: editorialReviewRequests.reviewedBy }).from(editorialReviewRequests).limit(500))
  add(await ctx.db.selectDistinct({ id: editorialReleases.createdBy }).from(editorialReleases).limit(500))
  const names = await namesOf(ctx, [...ids])
  return [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
}
