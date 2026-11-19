import { entryTitle, forbidden, getEntry, isShadeError, notFound, teamMemberNames, unauthorized, validation, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { getCollection } from '@shadestack/plugin-sdk/shared'
import '../shared/actions.ts'
import type { Person } from '../shared/schema.ts'

/*
 * What the editorial plugin's services share: the action names of an entry's collection, who is asking, an entry's
 * state now, and team members' names.
 */

export type Verb = 'read' | 'update' | 'publish'

/** A collection's action (`collections.<slug>.<verb>`), as SHADE registers it for every collection. */
export const actionOn = (collection: string, verb: Verb) => `collections.${collection}.${verb}` as const

/**
 * A team member, signed in: UNAUTHORIZED without anyone, FORBIDDEN for a plugin, a program or core's own work, which
 * act as themselves (a queue and a badge are a person's).
 */
export function assertPerson(ctx: ServiceContext): void {
  const actor = ctx.actor
  if (!actor) throw unauthorized()
  if (actor.role === 'plugin' || actor.role === 'system' || actor.role === 'program') throw forbidden({ key: 'editorial.errors.peopleOnly' }, 'Only a signed-in team member may do this')
}

/** The entry now, for the editorial parts: its title and versions. */
export interface EntryState {
  title: string
  status: 'draft' | 'published'
  latestVersionId: string | null
  publishedVersionId: string | null
  hasUnpublishedChanges: boolean
}

/**
 * An entry of a collection with drafts, as `ctx` reads it (its read permission). NOT_FOUND for an unknown collection
 * or entry; VALIDATION with `liveKey` for a collection whose entries are live when saved.
 */
export async function entryState(ctx: ServiceContext, collection: string, id: string, liveKey: string, liveMessage: string): Promise<EntryState> {
  const config = getCollection(collection)
  if (!config) throw notFound({ key: 'editorial.errors.collectionNotFound' }, 'Collection not found')
  if (config.drafts === false) throw validation({ key: liveKey }, liveMessage)
  const entry = await getEntry(ctx, collection, id)
  return {
    title: entryTitle(collection, entry.data),
    status: entry.meta.status,
    latestVersionId: entry.meta.latestVersionId,
    publishedVersionId: entry.meta.publishedVersionId,
    hasUnpublishedChanges: entry.meta.hasUnpublishedChanges
  }
}

/** NOT_FOUND is null: an entry gone (or a release) is shown as missing, not as an error. */
export function goneAsNull(error: unknown): null {
  if (isShadeError(error) && (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN' || error.code === 'VALIDATION')) return null
  throw error
}

/** Names of team members by id, one query. */
export function namesOf(ctx: ServiceContext, ids: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  return teamMemberNames(ctx.db, ids)
}

export const personOf = (names: ReadonlyMap<string, string>, id: string | null): Person | null => (id ? { id, name: names.get(id) ?? '' } : null)

/**
 * Why a publish failed, in one line: the service's message and, for validation, the issues. Cut at 500 characters (the
 * columns keeping it are text; the limit is for reading).
 */
export function reasonOf(error: unknown): string {
  if (isShadeError(error)) {
    const issues = error.issues?.map(issue => issue.message).filter(Boolean) ?? []
    return [error.message, ...issues].join(' ').slice(0, 500)
  }
  return 'Publishing failed'
}
