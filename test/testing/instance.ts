import { fileURLToPath } from 'node:url'
import type { ServiceContext } from '@shadestack/plugin-sdk/server'
import { localParts } from '@shadestack/plugin-sdk/server'
import { runQueuedJobs, sessionRouteContext, setCustomRoles, tables, testInstance, type TestInstance } from '@shadestack/plugin-sdk/testing'
import editorial from '../../plugin.ts'
import probe from './fixtures/editorial-probe/plugin.ts'

/*
 * The editorial plugin's tests run on SHADE's test instance with the plugin and its fixture's collections, in Dutch
 * with English (visible) and German (hidden) as the other languages, in the site's time zone (Europe/Amsterdam).
 */

export type Actor = NonNullable<ServiceContext['actor']>

const pluginDirs = {
  'editorial': fileURLToPath(new URL('../..', import.meta.url)),
  'editorial-probe': fileURLToPath(new URL('./fixtures/editorial-probe', import.meta.url))
}

export interface Editorial {
  test: TestInstance
  /** A team member, with an actor for their contexts. */
  member: (name: string, role?: 'admin' | 'editor' | 'ai', customRole?: string) => Promise<Actor>
  /** The plugin's session route, for `actor` signed in with the cookie. */
  as: (actor: Actor) => ServiceContext
  /** The plugin's own context, as its jobs and events get it. */
  plugin: () => ServiceContext
  /** The worker's rounds: due jobs (events heard, schedules due by `now`), until none is left. */
  work: (now?: Date) => Promise<void>
  close: () => Promise<void>
}

export async function editorialInstance(): Promise<Editorial> {
  const test = await testInstance([editorial, probe], { pluginDirs, site: { languages: { default: 'nl', others: [{ code: 'en', visible: true }, { code: 'de', visible: false }] } } })
  return {
    test,
    member: async (name, role = 'editor', customRole) => {
      const [row] = await test.owner.insert(tables.teamMembers).values({ email: `${name.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.org`, name, role, ...(customRole ? { customRole } : {}) }).returning()
      return { id: row!.id, role, name, ...(customRole ? { customRole } : {}) }
    },
    as: actor => sessionRouteContext(test.ctx('editor', { extra: { actor } })),
    plugin: () => test.ctx(null),
    work: async (now = new Date()) => {
      for (let round = 0; round < 10; round++) if (!(await runQueuedJobs(test.ctx(null), 1, now)).length) return
    },
    close: async () => {
      setCustomRoles([])
      await test.close()
    }
  }
}

/** A moment in the site's time zone (Europe/Amsterdam), `minutes` from now. */
export const inMinutes = (minutes: number) => localParts(new Date(Date.now() + minutes * 60_000), 'Europe/Amsterdam')
