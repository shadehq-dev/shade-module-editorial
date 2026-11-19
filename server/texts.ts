import { createHash } from 'node:crypto'
import { isTranslatable, type FieldDescriptor } from '@shadestack/plugin-sdk/shared'

/*
 * An entry's translatable texts and their fingerprints (decision 0005 point 7.1): groups by their members, repeater
 * items by their place in the list. (Core's own translation state named items by id; the plugin hears saves through
 * their events, whose view of a version gives its items ids of that version only, so a place is what stays the same.)
 */

type Data = Record<string, unknown>

/** One translatable text: its path as the entry reads (repeater items by position), the key it is stored under, and its value. */
export interface Text {
  key: string
  path: string
  value: unknown
}

const join = (base: string, name: string) => (base ? `${base}.${name}` : name)

/** Whether `fields` (or the members of their groups and repeaters) hold translatable text. */
export function hasTranslatable(fields: readonly FieldDescriptor[]): boolean {
  return fields.some(field => (field.kind === 'group' || field.kind === 'repeater') ? hasTranslatable(field.fields) : isTranslatable(field))
}

/** Every translatable text in `data` (the default language, or one language's text), in field order. */
export function textsOf(fields: readonly FieldDescriptor[], data: Data, path = ''): Text[] {
  const texts: Text[] = []
  for (const field of fields) {
    const value = data[field.name]
    if (field.kind === 'group') {
      texts.push(...textsOf(field.fields, (value as Data | null) ?? {}, join(path, field.name)))
    } else if (field.kind === 'repeater') {
      if (!hasTranslatable(field.fields)) continue
      for (const [index, item] of ((value as Data[] | null) ?? []).entries()) texts.push(...textsOf(field.fields, item, join(path, `${field.name}.${index}`)))
    } else if (isTranslatable(field)) {
      texts.push({ key: join(path, field.name), path: join(path, field.name), value: value ?? null })
    }
  }
  return texts
}

export const isEmpty = (value: unknown) => value === null || value === undefined || value === ''

/** JSON with object keys sorted, so the same value always gives the same text. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(name => `${JSON.stringify(name)}:${stable((value as Data)[name])}`).join(',')}}`
  return JSON.stringify(value ?? null)
}

/** A text's fingerprint: SHA-256 of its stable JSON, base64url. */
export const fingerprint = (value: unknown) => createHash('sha256').update(stable(value)).digest('base64url')
