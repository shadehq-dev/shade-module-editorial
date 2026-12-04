<script setup lang="ts">
import type { ModuleEntrySlotProps } from '@shadestack/module-sdk/shared'
import type { ReleaseMembership } from '../shared/schema'

/**
 * The open release an entry is in, as a link to it, in the editor's status row; nothing when it is in none. It shares
 * the Add to release button's request (the same key), so adding or removing there shows here at once.
 */
// The props spelt out: the build compiles them to runtime props, which it cannot from a type of another package.
const props: ModuleEntrySlotProps = defineProps<{ collection: string, entry: { readonly id: string, readonly data: Readonly<Record<string, unknown>>, readonly meta: object }, canPublish: boolean, dirty: boolean }>()
const { t } = useI18n()
const { data: membership } = await useFetch<ReleaseMembership | null>('/api/packages/editorial/releases/for', {
  key: `editorial:release:${props.collection}:${props.entry.id}`,
  query: { collection: props.collection, id: props.entry.id },
  default: () => null
})
</script>

<template>
  <UButton
    v-if="membership"
    :to="`/plugins/editorial/releases/${membership.release.id}`"
    icon="i-lucide-package"
    color="info"
    variant="soft"
    size="sm"
    :label="t('editorial.releases.inRelease', { name: membership.release.name })"
    data-testid="release-chip"
  />
</template>
