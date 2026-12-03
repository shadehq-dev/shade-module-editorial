import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, isShadeError, type PluginRequest, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { setCustomRoles, tables } from '@shadestack/plugin-sdk/testing'
import { createThread } from '../../server/comments.ts'
import { addToRelease, createRelease } from '../../server/releases.ts'
import { submitForReview } from '../../server/reviews.ts'
import { routes } from '../../server/routes.ts'
import { createSchedule } from '../../server/schedules.ts'
import { PAGES } from '../testing/fixtures/editorial-probe/plugin.ts'
import { editorialInstance, inMinutes, type Editorial } from '../testing/instance.ts'

/*
 * Every route of the plugin refuses whoever may not use it: nobody signed in, and a team member whose role grants
 * nothing. The few that answer any signed-in team member (their own queue, badge, dashboard and mention list) answer
 * them with nothing. A new route must be added here, or this test fails.
 */
describe('the plugin\'s routes, swept for access', () => {
  let e: Editorial
  let ids: Record<string, string>

  beforeEach(async () => {
    e = await editorialInstance()
    const eva = e.as(await e.member('Eva'))
    const page = await createEntry(eva, PAGES, { data: { title: 'Sweep', slug: 'sweep' } })
    const release = await createRelease(eva, { name: 'Sweep' })
    const item = (await addToRelease(eva, release.id, { collection: PAGES, id: page.id })).items[0]!
    const schedule = await createSchedule(eva, { target: { type: 'entry', collection: PAGES, id: page.id }, action: 'publish', ...inMinutes(60) })
    const review = await submitForReview(eva, { collection: PAGES, id: page.id })
    const thread = await createThread(eva, { collection: PAGES, id: page.id, body: 'Sweep' })
    ids = { page: page.id, release: release.id, item: item.id, schedule: schedule.id, review: review.id, thread: thread.id, comment: thread.comments[0]!.id }
    setCustomRoles([{ key: 'nothing', actions: [] }])
    await e.test.owner.insert(tables.teamRoles).values({ key: 'nothing', name: 'Nothing' })
  })
  afterEach(() => e.close())

  const entry = () => ({ collection: PAGES, id: ids.page! })
  /** A request each route would take from someone allowed. */
  const requests: Record<string, () => Partial<PluginRequest>> = {
    'GET /schedules/upcoming': () => ({}),
    'GET /schedules': () => ({ query: { type: 'entry', ...entry() } }),
    'POST /schedules': () => ({ body: { target: { type: 'entry', ...entry() }, action: 'unpublish', ...inMinutes(90) } }),
    'POST /schedules/:id/cancel': () => ({ params: { id: ids.schedule! } }),
    'GET /reviews': () => ({}),
    'GET /reviews/count': () => ({}),
    'GET /reviews/inbox': () => ({}),
    'GET /reviews/for': () => ({ query: entry() }),
    'POST /reviews': () => ({ body: entry() }),
    'POST /reviews/:id/approve': () => ({ params: { id: ids.review! }, body: {} }),
    'POST /reviews/:id/send-back': () => ({ params: { id: ids.review! }, body: { comment: 'No' } }),
    'POST /reviews/:id/withdraw': () => ({ params: { id: ids.review! } }),
    'GET /badge': () => ({}),
    'GET /releases': () => ({}),
    'POST /releases': () => ({ body: { name: 'New' } }),
    'GET /releases/for': () => ({ query: entry() }),
    'GET /releases/:id': () => ({ params: { id: ids.release! } }),
    'PUT /releases/:id': () => ({ params: { id: ids.release! }, body: { name: 'Renamed' } }),
    'DELETE /releases/:id': () => ({ params: { id: ids.release! } }),
    'POST /releases/:id/items': () => ({ params: { id: ids.release! }, body: entry() }),
    'DELETE /releases/:id/items/:item': () => ({ params: { id: ids.release!, item: ids.item! } }),
    'POST /releases/:id/publish': () => ({ params: { id: ids.release! }, body: {} }),
    'POST /releases/:id/preview': () => ({ params: { id: ids.release! }, body: {} }),
    'GET /releases/:id/preview-shares': () => ({ params: { id: ids.release! } }),
    'DELETE /preview-shares/:id': () => ({ params: { id: '00000000-0000-4000-8000-000000000000' } }),
    'GET /translations': () => ({ query: entry() }),
    'POST /translations/done': () => ({ body: { ...entry(), locale: 'en', path: 'title' } }),
    'GET /translations/column': () => ({ query: { collection: PAGES, ids: ids.page! } }),
    'GET /threads': () => ({ query: entry() }),
    'POST /threads': () => ({ body: { ...entry(), body: 'Hello' } }),
    'POST /threads/:id/comments': () => ({ params: { id: ids.thread! }, body: { body: 'Hello' } }),
    'PUT /threads/:id/resolved': () => ({ params: { id: ids.thread! }, body: { resolved: true } }),
    'PUT /comments/:id': () => ({ params: { id: ids.comment! }, body: { body: 'Changed' } }),
    'DELETE /comments/:id': () => ({ params: { id: ids.comment! } }),
    'GET /mentionable': () => ({})
  }
  /** Routes any signed-in team member may call: about themselves, answering nothing to a role without rights. */
  const anyTeamMember: Record<string, unknown> = {
    'GET /schedules/upcoming': [],
    'GET /reviews': [],
    'GET /reviews/count': { count: 0 },
    'GET /reviews/inbox': { items: [] },
    'GET /badge': { count: 0 },
    'GET /mentionable': expect.any(Array)
  }

  const call = async (ctx: ServiceContext, key: string): Promise<{ code: string } | { answer: unknown }> => {
    const route = routes.find(candidate => `${candidate.method} ${candidate.path}` === key)!
    const request = { params: {}, query: {}, body: undefined, headers: {}, ip: null, ...requests[key]!() } as PluginRequest
    try {
      return { answer: await route.handler(ctx, request) }
    } catch (error) {
      if (isShadeError(error)) return { code: error.code }
      throw error
    }
  }

  it('lists every route in the sweep', () => {
    expect(routes.map(route => `${route.method} ${route.path}`).sort()).toEqual(Object.keys(requests).sort())
    expect(routes.every(route => !route.auth || route.auth === 'session')).toBe(true)
  })

  it('refuses nobody signed in on every route', async () => {
    for (const key of Object.keys(requests)) expect([key, await call(e.test.ctx(null), key)]).toEqual([key, { code: 'UNAUTHORIZED' }])
  })

  it('refuses a team member whose role grants nothing, or answers them nothing', async () => {
    const nobody = e.as(await e.member('Nina', 'editor', 'nothing'))
    for (const key of Object.keys(requests)) {
      const outcome = await call(nobody, key)
      if (key in anyTeamMember) expect([key, outcome]).toEqual([key, { answer: anyTeamMember[key] }])
      else expect([key, outcome]).toEqual([key, { code: 'FORBIDDEN' }])
    }
  })
})
