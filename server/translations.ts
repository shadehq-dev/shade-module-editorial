import { and, eq, inArray, notInArray } from 'drizzle-orm'
import type * as z from 'zod'
import {
  assertCan,
  assertMayChangeEntry,
  getEntry,
  inTransaction,
  lockKey,
  parseInput,
  readSiteSettings,
  recordAudit,
  validation,
  type Entry,
  type PluginEntryColumnValues,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import { getCollection } from '@shadestack/plugin-sdk/shared'
import { ColumnQuery, EntryTarget, TranslationDoneInput, type OutdatedTranslations } from '../shared/schema.ts'
import { actionOn, assertPerson } from './common.ts'
import { editorialOutdatedTranslations as outdated, editorialTextMarks as marks } from './editorial.sql.ts'
import { fingerprint, hasTranslatable, isEmpty, textsOf } from './texts.ts'

/*
 * Per-field translation state (decision 0005 point 7.1; core's until batch E4). A translated field goes out of date
 * when its default-language text changes after the translation was last saved or marked as done; saving that field's
 * translation changed, or marking it as done, brings it up to date again. Collections without drafts keep no versions,
 * so the plugin keeps a fingerprint of each text as it last saw it saved (`editorial_text_marks`, per language) and
 * compares every save with it. Only the out-of-date fields are stored (`editorial_outdated_translations`).
 */

const fieldsOf = (collection: string) => {
  const config = getCollection(collection)
  return config && hasTranslatable(config.fields) ? config.fields : null
}

const ofEntry = <T extends typeof marks | typeof outdated>(table: T, collection: string, id: string) =>
  and(eq(table.collection, collection), eq(table.entryId, id))

/**
 * Hears a save (`entries.entry.saved`, as the plugin, with the event's full view: the saved version in the language it
 * was saved in). In the default language: each text whose fingerprint changed goes out of date in every language that
 * has its own text for it; texts no longer in the entry are forgotten. In another language: each text whose fingerprint
 * changed (or that is new) is up to date again. Then the fingerprints of that language are the saved ones.
 */
export async function trackSave(ctx: ServiceContext, collection: string, entry: Entry | null, locale: string | undefined): Promise<void> {
  const fields = fieldsOf(collection)
  if (!fields || !entry) return
  const id = entry.id.toLowerCase()
  const site = await readSiteSettings(ctx.db)
  const language = !locale || locale === site.languages.default ? '' : locale
  const missing = new Set(entry.meta.missing ?? [])
  const texts = textsOf(fields, entry.data).filter(text => !missing.has(text.path) && !isEmpty(text.value))
  const now = new Map(texts.map(text => [text.key, fingerprint(text.value)]))
  await inTransaction(ctx, async (txCtx) => {
    const tx = txCtx.db
    await lockKey(txCtx, `translations:${collection}:${id}`)
    const known = await tx.select().from(marks).where(ofEntry(marks, collection, id))
    const before = new Map(known.filter(mark => mark.locale === language).map(mark => [mark.path, mark.hash]))
    if (language === '') {
      const changed = [...now].filter(([key, hash]) => before.has(key) && before.get(key) !== hash).map(([key]) => key)
      const stale = known.filter(mark => mark.locale !== '' && changed.includes(mark.path))
      if (stale.length) await tx.insert(outdated).values(stale.map(mark => ({ collection, entryId: id, locale: mark.locale, path: mark.path }))).onConflictDoNothing()
      // Text no longer in the entry (a repeater item removed) is neither out of date nor up to date: forgotten.
      const kept = [...now.keys()]
      await tx.delete(outdated).where(and(ofEntry(outdated, collection, id), kept.length ? notInArray(outdated.path, kept) : undefined))
      await tx.delete(marks).where(and(ofEntry(marks, collection, id), kept.length ? notInArray(marks.path, kept) : undefined))
    } else {
      const fresh = [...now].filter(([key, hash]) => before.get(key) !== hash).map(([key]) => key)
      if (fresh.length) await tx.delete(outdated).where(and(ofEntry(outdated, collection, id), eq(outdated.locale, language), inArray(outdated.path, fresh)))
    }
    await tx.delete(marks).where(and(ofEntry(marks, collection, id), eq(marks.locale, language)))
    if (now.size) await tx.insert(marks).values([...now].map(([path, hash]) => ({ collection, entryId: id, locale: language, path, hash })))
  })
}

/** The site's other languages, in its order. */
const otherLanguages = async (ctx: ServiceContext) => (await readSiteSettings(ctx.db)).languages.others.map(other => other.code)

/**
 * An entry's out-of-date fields per language, as the entry reads (repeater items by position), leaving out fields the
 * reader may not see. Permission: reading the entry.
 */
export async function outdatedOf(ctx: ServiceContext, query: z.input<typeof EntryTarget>): Promise<OutdatedTranslations> {
  const { collection, id } = parseInput(EntryTarget, query)
  assertCan(ctx.actor, actionOn(collection, 'read'))
  const entry = await getEntry(ctx, collection, id)
  const fields = fieldsOf(collection)
  if (!fields) return { languages: [] }
  const rows = await ctx.db.select().from(outdated).where(ofEntry(outdated, collection, entry.id.toLowerCase()))
  const texts = textsOf(fields, entry.data)
  return {
    languages: (await otherLanguages(ctx)).map(locale => {
      const keys = new Set(rows.filter(row => row.locale === locale).map(row => row.path))
      return { locale, paths: texts.filter(text => keys.has(text.key)).map(text => text.path) }
    }).filter(language => language.paths.length)
  }
}

/**
 * Marks one out-of-date translated field as done: its translation stays as it is and is up to date again.
 * - Permission: the collection's update action, within the team member's entry limits, on a field they may see.
 * - `locale`: one of the site's other languages; `path`: a translatable field of the entry, as the entry reads.
 *   VALIDATION otherwise; NOT_FOUND for an entry that isn't there.
 * - Audit `editorial.translations.done`, when it was out of date. Returns the language's out-of-date paths.
 */
export async function markTranslationDone(ctx: ServiceContext, collection: string, id: string, input: z.input<typeof TranslationDoneInput>): Promise<{ outdated: string[] }> {
  assertPerson(ctx)
  assertCan(ctx.actor, actionOn(collection, 'update'))
  const { locale, path } = parseInput(TranslationDoneInput, input)
  const entry = await getEntry(ctx, collection, id)
  // Within the team member's entry limits (decision 0006 point 17), as a save of its text would be.
  await assertMayChangeEntry(ctx, collection, entry.id, 'update')
  if (!(await otherLanguages(ctx)).includes(locale)) throw validation({ key: 'editorial.errors.invalidInput' }, 'Invalid input', [{ path: 'locale', message: 'Choose one of the site’s other languages', key: 'editorial.errors.notOtherLanguage' }])
  const fields = fieldsOf(collection)
  const text = fields ? textsOf(fields, entry.data).find(candidate => candidate.path === path) : undefined
  if (!text) throw validation({ key: 'editorial.errors.invalidInput' }, 'Invalid input', [{ path: 'path', message: 'Not a translatable field of this entry', key: 'editorial.errors.notTranslatable' }])
  const key = entry.id.toLowerCase()
  await inTransaction(ctx, async ({ db: tx }) => {
    const done = await tx.delete(outdated).where(and(ofEntry(outdated, collection, key), eq(outdated.locale, locale), eq(outdated.path, text.key))).returning({ path: outdated.path })
    if (done.length) {
      await recordAudit(tx, ctx, { action: 'editorial.translations.done', targetType: collection, targetId: key, summary: `Marked the ${locale} text of ${path} as done`, meta: { locale, done: path } })
    }
  })
  return { outdated: (await outdatedOf(ctx, { collection, id })).languages.find(language => language.locale === locale)?.paths ?? [] }
}

/**
 * The entry list's column (SHADE's `entryColumns`): for a page of ids, each entry's languages with out-of-date text
 * (`EN, DE`); with `filter=outdated`, the ids of the entries with any (at most 1000). Permission: reading the collection.
 */
export async function translationColumn(ctx: ServiceContext, query: z.input<typeof ColumnQuery>): Promise<PluginEntryColumnValues | { ids: string[] }> {
  const { collection, ids, filter } = parseInput(ColumnQuery, query)
  assertCan(ctx.actor, actionOn(collection, 'read'))
  const languages = await otherLanguages(ctx)
  if (!languages.length || !fieldsOf(collection)) return filter ? { ids: [] } : { values: {} }
  const inLanguages = and(eq(outdated.collection, collection), inArray(outdated.locale, languages))
  if (filter) {
    const rows = await ctx.db.selectDistinct({ entryId: outdated.entryId }).from(outdated).where(inLanguages).limit(1000)
    return { ids: rows.map(row => row.entryId) }
  }
  const wanted = (ids ?? '').split(',').map(part => part.trim().toLowerCase()).filter(Boolean).slice(0, 200)
  if (!wanted.length) return { values: {} }
  const rows = await ctx.db.selectDistinct({ entryId: outdated.entryId, locale: outdated.locale }).from(outdated).where(and(inLanguages, inArray(outdated.entryId, wanted)))
  const values: PluginEntryColumnValues['values'] = {}
  for (const id of wanted) {
    const codes = languages.filter(code => rows.some(row => row.entryId === id && row.locale === code))
    if (codes.length) values[id] = { text: codes.map(code => code.toUpperCase()).join(', '), color: 'warning' }
  }
  return { values }
}
