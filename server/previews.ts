import type * as z from 'zod'
import { assertCan, conflict, createSetPreview, isShadeError, listSetPreviewShares, parseInput, revokePreviewShare, type PreviewSets, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { ReleasePreviewInput } from '../shared/schema.ts'
import { getRelease } from './releases.ts'

/*
 * A release's preview (SHADE's version-set previews, E4 point 4): its items as it would publish them, on a frontend
 * with a preview route. SHADE reads the set from `releaseSets` at every read of the link, as its maker.
 */

/** The manifest's `previewSets`: an open release's items, read as the link's maker (their `editorial.releases.read`); null once it is gone or published. */
export const releaseSets: PreviewSets = async (ctx, subject) => {
  const release = await getRelease(ctx, subject).catch((error: unknown) => {
    if (isShadeError(error) && error.code === 'NOT_FOUND') return null
    throw error
  })
  if (!release || release.status !== 'open') return null
  return { name: release.name, items: release.items.map(item => ({ collection: item.collection, id: item.entryId, action: item.action, versionId: item.versionId })) }
}

/**
 * A preview link of an open release (a share link with `shareHours`). Permission `editorial.releases.read`, and what
 * SHADE asks for a set's link (every item's collection readable; a signed-in admin or editor). CONFLICT once published.
 */
export async function createReleasePreview(ctx: ServiceContext, id: string, input: z.input<typeof ReleasePreviewInput>) {
  const release = await getRelease(ctx, id)
  if (release.status !== 'open') throw conflict({ key: 'editorial.errors.releasePublished' }, 'This release is already published')
  return createSetPreview(ctx, { ...parseInput(ReleasePreviewInput, input), subject: release.id })
}

/** A release's share links that have not expired. Permission `editorial.releases.read`. */
export async function listReleasePreviewShares(ctx: ServiceContext, id: string) {
  const release = await getRelease(ctx, id)
  return listSetPreviewShares(ctx, release.id)
}

/**
 * Revokes one of the releases' share links, made by anyone: `editorial.releases.manage` first (the maker revokes their
 * own through SHADE's own route too).
 */
export async function revokeReleasePreviewShare(ctx: ServiceContext, share: string): Promise<void> {
  assertCan(ctx.actor, 'editorial.releases.manage')
  await revokePreviewShare(ctx, share)
}
