<script setup lang="ts">
import type { ModuleEntrySlotProps } from '@shadestack/module-sdk/shared'
import type { Thread } from '../shared/schema'

/**
 * Comment threads (KA15) in the entry editor's status row, in short: how many are open; nothing when none is. The
 * threads themselves are in the Comments panel, which shares this request (the same key), so a change there shows
 * here at once.
 */
// The props spelt out: the build compiles them to runtime props, which it cannot from a type of another package.
const props: ModuleEntrySlotProps = defineProps<{ collection: string, entry: { readonly id: string, readonly data: Readonly<Record<string, unknown>>, readonly meta: object }, canPublish: boolean, dirty: boolean }>()

const { t } = useI18n()
const { data: threads } = await useFetch<Thread[]>('/api/packages/editorial/threads', {
  key: `editorial:threads:${props.collection}:${props.entry.id}`,
  query: { collection: props.collection, id: props.entry.id },
  default: () => []
})
const openCount = computed(() => threads.value.filter(thread => !thread.resolvedAt).length)
</script>

<template>
  <UBadge
    v-if="openCount"
    color="neutral"
    variant="soft"
    icon="i-lucide-message-square"
    :label="t('editorial.comments.chip', { count: openCount }, openCount)"
    data-testid="comments-chip"
  />
</template>
