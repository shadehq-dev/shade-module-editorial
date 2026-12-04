import { expect, type APIRequestContext } from '@playwright/test'

/*
 * What the editorial module's browser tests share: the module and its fixture's collections switched on, and entries
 * made over the API.
 */

export const PAGES = 'editorial-probe-pages'
export const POSTS = 'editorial-probe-posts'

/** The fixture's collections and the module, switched on (they are installed switched off). */
export async function switchOn(request: APIRequestContext) {
  for (const name of ['editorial-probe', 'editorial']) {
    const response = await request.put(`/api/packages/catalog/${name}/enabled`, { data: { enabled: true } })
    expect(response.ok(), await response.text()).toBe(true)
  }
}

/** An entry made over the API: its id. */
export async function createEntry(request: APIRequestContext, collection: string, data: Record<string, unknown>) {
  const response = await request.post(`/api/collections/${collection}`, { data: { data } })
  expect(response.ok(), await response.text()).toBe(true)
  return (await response.json() as { id: string }).id
}
