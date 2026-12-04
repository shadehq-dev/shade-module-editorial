import type { CollectionAction } from '@shadestack/module-sdk/shared'

/**
 * The module's permission names, each with its classes (decision 0010), registered at runtime by the loader (manifest
 * `permissions`). Scheduling, reviews, translation state and comments use the collections' own actions (read, update,
 * publish); releases have their own, as core's had (decision editorial:0001 points 14–19), never held by the AI or a module.
 */
export const EDITORIAL_ACTIONS = {
  /** See the releases and what is in them. */
  'editorial.releases.read': ['never-package', 'never-ai'],
  /** Create releases, change what is in them, publish or schedule them. Publishing also needs each item's publish permission. */
  'editorial.releases.manage': ['never-package', 'never-ai'],
  /**
   * The AI's tools (MCP): reading schedules, review requests, releases, out-of-date translations and comment threads,
   * each only of collections the AI may read itself.
   */
  'editorial.ai.read': [],
  /** The AI's tools that write: submitting for review and adding a comment, each only where the AI may update the entry. */
  'editorial.ai.write': []
} as const

/*
 * Its services work on any collection with drafts: they name a collection's actions by its slug
 * (`collections.<slug>.read`, `.update`, `.publish`), as SHADE's own screens do. Every collection's actions are
 * registered, so they type-check here whatever the slug.
 */
declare module '@shadestack/module-sdk/shared' {
  interface ActionRegistry extends Record<CollectionAction, true> {
    'editorial.releases.read': true
    'editorial.releases.manage': true
    'editorial.ai.read': true
    'editorial.ai.write': true
  }
}
