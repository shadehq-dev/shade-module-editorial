import { and, eq, lt } from 'drizzle-orm'
import type { DbOrTx } from '@shadestack/module-sdk/server'
import { editorialOutdatedTranslations, editorialTextMarks, editorialThreads, editorialTrashedEntries as trashed } from './editorial.sql.ts'

/*
 * What the module keeps beside an entry (its translation state and comment threads) stays while the entry is in
 * SHADE's trash, and goes once it would be deleted for good: SHADE sends no event for that, so the module notes when
 * it heard the entry go to the trash (`entries.entry.deleted`), forgets the note when the entry is saved again (a
 * restore), and its retention kind `trashed` forgets what is left, as long after as the trash keeps entries by default.
 */

/** Notes that an entry went to the trash. */
export async function noteTrashed(db: DbOrTx, collection: string, entryId: string): Promise<void> {
  await db.insert(trashed).values({ collection, entryId: entryId.toLowerCase() }).onConflictDoNothing()
}

/** An entry saved again (restored from the trash) is no longer noted. */
export async function noteRestored(db: DbOrTx, collection: string, entryId: string): Promise<void> {
  await db.delete(trashed).where(and(eq(trashed.collection, collection), eq(trashed.entryId, entryId.toLowerCase())))
}

/** Forgets the translation state and comment threads of entries in the trash since before `before`; how many entries. */
export async function forgetTrashed(db: DbOrTx, before: Date): Promise<number> {
  const gone = await db.delete(trashed).where(lt(trashed.trashedAt, before)).returning()
  for (const { collection, entryId } of gone) {
    await db.delete(editorialOutdatedTranslations).where(and(eq(editorialOutdatedTranslations.collection, collection), eq(editorialOutdatedTranslations.entryId, entryId)))
    await db.delete(editorialTextMarks).where(and(eq(editorialTextMarks.collection, collection), eq(editorialTextMarks.entryId, entryId)))
    await db.delete(editorialThreads).where(and(eq(editorialThreads.collection, collection), eq(editorialThreads.entryId, entryId)))
  }
  return gone.length
}
