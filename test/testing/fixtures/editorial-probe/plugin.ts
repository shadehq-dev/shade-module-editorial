import { definePlugin } from '@shadestack/plugin-sdk/server'
import { defineCollection } from '@shadestack/plugin-sdk/shared'
import { collectionTables } from './server/collections.generated.sql.ts'

/**
 * A fixture of the editorial plugin's tests: collections to schedule, review, release and translate, with drafts
 * (`pages` with a group, `posts`), a singleton with a repeater (`menu`) and one without drafts (`notes`). No instance
 * ever has it. Its tables: `pnpm exec shade-plugin collections` here, then
 * `pnpm exec drizzle-kit generate --config test/testing/fixtures/editorial-probe/drizzle.config.ts` from the plugin's folder.
 */
export const pages = defineCollection({
  slug: 'editorial-probe-pages',
  labels: { singular: 'Page', plural: 'Pages' },
  titleField: 'title',
  slugField: 'slug',
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200 },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, unique: true, from: 'title' },
    { kind: 'group', name: 'seo', label: 'SEO', fields: [{ kind: 'text', name: 'title', label: 'SEO title', maxLength: 120 }, { kind: 'toggle', name: 'noindex', label: 'Hide from search engines' }] }
  ],
  ai: { read: true, write: true },
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'], ai: ['read', 'create', 'update'] }
})

export const posts = defineCollection({
  slug: 'editorial-probe-posts',
  labels: { singular: 'Post', plural: 'Posts' },
  titleField: 'title',
  slugField: 'slug',
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200 },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, unique: true, from: 'title' },
    { kind: 'date', name: 'date', label: 'Date' }
  ],
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'] }
})

export const menu = defineCollection({
  slug: 'editorial-probe-menu',
  labels: { singular: 'Menu', plural: 'Menu' },
  singleton: true,
  fields: [
    { kind: 'repeater', name: 'items', label: 'Menu items', itemLabel: 'label', fields: [{ kind: 'text', name: 'label', label: 'Label', required: true, maxLength: 60 }, { kind: 'text', name: 'url', label: 'Address', maxLength: 200, translatable: false }] }
  ],
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'] }
})

export const notes = defineCollection({
  slug: 'editorial-probe-notes',
  labels: { singular: 'Note', plural: 'Notes' },
  titleField: 'title',
  drafts: false,
  fields: [{ kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200 }],
  access: { editor: ['read', 'create', 'update', 'delete'] }
})

export const PAGES = pages.slug
export const POSTS = posts.slug
export const MENU = menu.slug
export const NOTES = notes.slug

export default definePlugin({
  name: 'editorial-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: collections for the editorial plugin\'s tests.',
  db: { tables: {}, migrationsFolder: 'migrations', collectionTables },
  collections: [pages, posts, menu, notes]
})
