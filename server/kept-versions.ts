import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type { KeptVersions } from '@shadestack/plugin-sdk/server'
import { editorialReleaseEntries, editorialReleases, editorialReviewRequests, editorialSchedules } from './editorial.sql.ts'

/**
 * The versions the plugin waits to publish (the manifest's `keptVersions`, SHADE's E4 point 2), so the versions'
 * retention leaves them however old and `versionsAwaitingPublish` names them: the version kept by an item of an open
 * release, by a pending or running schedule to publish an entry, or by a pending review request. A release's own
 * schedule publishes its items, which are counted already. Ids lowercase, each once (a union). Each is kept only while
 * it is the latest, read with `lockLatestVersion` in the transaction that keeps it (decision 0008 point 18).
 */
export const keptVersions: KeptVersions = (db, collection, entryId) => {
  const s = editorialSchedules
  const r = editorialReviewRequests
  const i = editorialReleaseEntries
  return db.select({ versionId: sql<string>`lower(${i.versionId})` }).from(i)
    .innerJoin(editorialReleases, eq(editorialReleases.id, i.releaseId))
    .where(and(eq(i.collection, collection), entryId === undefined ? undefined : eq(i.entryId, entryId), eq(i.action, 'publish'), isNotNull(i.versionId), eq(editorialReleases.status, 'open')))
    .union(db.select({ versionId: sql<string>`lower(${s.versionId})` }).from(s)
      .where(and(eq(s.targetType, 'entry'), eq(s.collection, collection), entryId === undefined ? undefined : eq(s.targetId, entryId), eq(s.action, 'publish'), inArray(s.status, ['pending', 'running']), isNotNull(s.versionId))))
    .union(db.select({ versionId: sql<string>`lower(${r.versionId}::text)` }).from(r)
      .where(and(eq(r.collection, collection), entryId === undefined ? undefined : eq(r.entryId, entryId), eq(r.status, 'pending'))))
}
