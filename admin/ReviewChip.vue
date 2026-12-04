<script setup lang="ts">
import type { ModuleEntrySlotProps } from '@shadestack/module-sdk/shared'
import type { ReviewRequest } from '../shared/schema'

/**
 * The latest review request of an entry (decision editorial:0001), in the editor's status row: waiting for review, approved, or
 * sent back. It opens what the reviewer said (or the note), and *Withdraw* while it waits. Nothing when there is none.
 */
// The props spelt out: the build compiles them to runtime props, which it cannot from a type of another package.
const props: ModuleEntrySlotProps = defineProps<{ collection: string, entry: { readonly id: string, readonly data: Readonly<Record<string, unknown>>, readonly meta: object }, canPublish: boolean, dirty: boolean }>()
const emit = defineEmits<{ changed: [] }>()

const { t } = useI18n()
const toast = useToast()
// The same key as Submit for review's: submitting there shows here at once.
const { data: requests, refresh } = await useFetch<ReviewRequest[]>('/api/packages/editorial/reviews/for', {
  key: `editorial:reviews:${props.collection}:${props.entry.id}`,
  query: { collection: props.collection, id: props.entry.id },
  default: () => []
})
const latest = computed(() => requests.value.find(request => request.status !== 'superseded' && request.status !== 'withdrawn') ?? null)
const look = computed(() => {
  const request = latest.value
  if (request?.status === 'pending') return { color: 'info' as const, icon: 'i-lucide-hourglass', label: t('editorial.reviews.status.pending'), text: request.note }
  if (request?.status === 'sent-back') return { color: 'warning' as const, icon: 'i-lucide-message-square-warning', label: t('editorial.reviews.status.sentBack', { name: request.reviewedBy?.name ?? '' }), text: request.comment }
  if (request?.status === 'approved') return { color: 'success' as const, icon: 'i-lucide-check', label: t('editorial.reviews.status.approved', { name: request.reviewedBy?.name ?? '' }), text: request.comment }
  return null
})

async function withdraw() {
  if (!latest.value) return
  try {
    await $fetch(`/api/packages/editorial/reviews/${latest.value.id}/withdraw`, { method: 'POST' })
    await refresh()
    emit('changed')
  } catch (error) {
    toast.add({ title: t('editorial.reviews.withdrawFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
</script>

<template>
  <UPopover v-if="look && latest">
    <UButton
      :color="look.color"
      variant="soft"
      size="sm"
      :icon="look.icon"
      :label="look.label"
      data-testid="review-status"
    />
    <template #content>
      <div class="flex max-w-sm flex-col gap-2 p-3 text-sm" data-testid="review-status-detail">
        <p class="font-medium text-highlighted">
          {{ look.label }}
        </p>
        <p v-if="look.text" class="whitespace-pre-line">
          {{ look.text }}
        </p>
        <UButton
          v-if="latest.status === 'pending'"
          class="self-start"
          color="neutral"
          variant="outline"
          size="sm"
          :label="t('editorial.reviews.withdraw')"
          @click="withdraw"
        />
      </div>
    </template>
  </UPopover>
</template>
