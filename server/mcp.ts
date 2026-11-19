import { and, asc, count, desc, eq, inArray } from 'drizzle-orm'
import * as z from 'zod'
import { assertCan, can, defineMcpTool, notFound, type PluginMcpTool, type PluginMcpToolSpec } from '@shadestack/plugin-sdk/server'
import '../shared/actions.ts'
import { actionOn } from './common.ts'
import { createThread, listThreads, replyToThread } from './comments.ts'
import { editorialReleaseEntries, editorialReleases, editorialReviewRequests, editorialSchedules } from './editorial.sql.ts'
import { listReviewRequests, submitForReview } from './reviews.ts'
import { listSchedules } from './schedules.ts'
import { outdatedOf } from './translations.ts'

/*
 * The AI's tools for editorial work (E4): reading what is scheduled, waiting for review, in a release, out of date in
 * another language or said in comments, and two writes: submitting an entry for review and adding a comment. Nothing
 * that schedules, approves, publishes, manages releases or marks translations done. Each tool is gated by the plugin's
 * `editorial.ai.read` or `editorial.ai.write` (granted to `ai`), and each handler checks the collection's own action as
 * the AI team member too, so the AI reaches only entries it may read (or update) itself.
 */

const READ = 'editorial.ai.read'
const WRITE = 'editorial.ai.write'

const read = <I extends z.ZodObject>(spec: Omit<PluginMcpToolSpec<I>, 'action' | 'readOnly'>): PluginMcpTool => defineMcpTool({ ...spec, action: READ, readOnly: true })
const write = <I extends z.ZodObject>(spec: Omit<PluginMcpToolSpec<I>, 'action' | 'readOnly'>): PluginMcpTool => defineMcpTool({ ...spec, action: WRITE, readOnly: false })

const Collection = z.string().min(1).max(100).describe('The collection\'s slug')
const EntryId = z.string().min(1).max(100).describe('The entry\'s id')
const Entry = { collection: Collection, id: EntryId }

export const editorialTools: PluginMcpTool[] = [
  read({
    name: 'editorial_list_schedules',
    description: 'The scheduled publishes and unpublishes of one entry: pending ones first (when, and whether it was edited since), then the last ten that ran, with their outcome.',
    input: z.object(Entry),
    handler: async (ctx, { collection, id }) => {
      assertCan(ctx.actor, actionOn(collection, 'read'))
      return { schedules: await listSchedules(ctx, { type: 'entry', collection, id }) }
    }
  }),
  read({
    name: 'editorial_list_review_requests',
    description: 'Review requests: of one entry (collection and id, newest first), or without them the pending ones of every collection you may read (oldest first, at most 50). Approving is for a person.',
    input: z.object({ collection: Collection.optional(), id: EntryId.optional() }),
    handler: async (ctx, { collection, id }) => {
      if (collection && id) {
        assertCan(ctx.actor, actionOn(collection, 'read'))
        return { requests: await listReviewRequests(ctx, { collection, id }) }
      }
      const r = editorialReviewRequests
      const waiting = await ctx.db.selectDistinct({ collection: r.collection }).from(r).where(eq(r.status, 'pending'))
      const readable = waiting.map(row => row.collection).filter(slug => can(ctx.actor, actionOn(slug, 'read')))
      const rows = readable.length ? await ctx.db.select().from(r).where(and(eq(r.status, 'pending'), inArray(r.collection, readable))).orderBy(asc(r.createdAt)).limit(50) : []
      return { requests: rows.map(row => ({ id: row.id, collection: row.collection, entryId: row.entryId, versionId: row.versionId, note: row.note, submittedAt: row.createdAt.toISOString() })) }
    }
  }),
  read({
    name: 'editorial_list_releases',
    description: 'The open releases (entries that go live together), newest first: name, description, how many entries and when it is scheduled to go live, and the entries in collections you may read. Managing releases is for a person.',
    input: z.object({}),
    handler: async (ctx) => {
      const rows = await ctx.db.select().from(editorialReleases).where(eq(editorialReleases.status, 'open')).orderBy(desc(editorialReleases.createdAt)).limit(50)
      const ids = rows.map(row => row.id)
      const items = ids.length ? await ctx.db.select().from(editorialReleaseEntries).where(inArray(editorialReleaseEntries.releaseId, ids)) : []
      const counts = ids.length ? await ctx.db.select({ releaseId: editorialReleaseEntries.releaseId, n: count() }).from(editorialReleaseEntries).where(inArray(editorialReleaseEntries.releaseId, ids)).groupBy(editorialReleaseEntries.releaseId) : []
      const s = editorialSchedules
      const schedules = ids.length ? await ctx.db.select({ targetId: s.targetId, runAt: s.runAt }).from(s).where(and(eq(s.targetType, 'release'), eq(s.status, 'pending'), inArray(s.targetId, ids))) : []
      return {
        releases: rows.map(row => ({
          id: row.id,
          name: row.name,
          description: row.description,
          itemCount: Number(counts.find(c => c.releaseId === row.id)?.n ?? 0),
          scheduledAt: schedules.find(schedule => schedule.targetId === row.id)?.runAt.toISOString() ?? null,
          entries: items.filter(item => item.releaseId === row.id && can(ctx.actor, actionOn(item.collection, 'read'))).map(item => ({ collection: item.collection, entryId: item.entryId, action: item.action }))
        }))
      }
    }
  }),
  read({
    name: 'editorial_list_outdated_translations',
    description: 'The fields of one entry whose translation is out of date, per language: their text in the default language changed after the translation was saved. Marking a field done is for a person.',
    input: z.object(Entry),
    handler: (ctx, { collection, id }) => outdatedOf(ctx, { collection, id })
  }),
  read({
    name: 'editorial_list_comment_threads',
    description: 'The comment threads on one entry, oldest first: on the whole entry or one field, open or resolved, each with its comments and who wrote them.',
    input: z.object(Entry),
    handler: async (ctx, { collection, id }) => ({ threads: await listThreads(ctx, { collection, id }) })
  }),
  write({
    name: 'editorial_submit_for_review',
    description: 'Submits the latest saved version of an entry for review by someone who may publish it, with an optional note for the reviewer. Only for an entry you may update and whose latest version is not live yet.',
    input: z.object({ ...Entry, note: z.string().max(500).optional().describe('A note for the reviewer') }),
    handler: (ctx, input) => submitForReview(ctx, input)
  }),
  write({
    name: 'editorial_add_comment',
    description: 'Adds a comment to an entry: a reply in a thread (threadId, from editorial_list_comment_threads), or a new thread on the entry or one of its fields (fieldPath). At most 4000 characters; no mentions.',
    input: z.object({
      ...Entry,
      threadId: z.uuid().optional().describe('The thread to reply in'),
      fieldPath: z.string().min(1).max(300).optional().describe('A field of the entry a new thread is about'),
      body: z.string().min(1).max(4000)
    }),
    handler: async (ctx, { collection, id, threadId, fieldPath, body }) => {
      if (!threadId) return createThread(ctx, { collection, id, body, ...(fieldPath ? { fieldPath } : {}) })
      // The thread must be this entry's: one of another entry is refused as unknown.
      const thread = (await listThreads(ctx, { collection, id })).find(candidate => candidate.id === threadId)
      if (!thread) throw notFound({ key: 'editorial.errors.threadNotFound' }, 'Thread not found')
      return replyToThread(ctx, threadId, { body })
    }
  })
]
