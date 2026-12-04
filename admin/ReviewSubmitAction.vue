<script setup lang="ts">
import type { ModuleEntrySlotProps } from '@shadestack/module-sdk/shared'
import type { ReviewRequest } from '../shared/schema'

/**
 * "Submit for review" (decision editorial:0001), next to Publish, for a team member who may update the entry but not publish it:
 * submits the latest saved version with an optional note. With unsaved changes it asks to save first, so what is
 * reviewed is what was typed. Below 2xl it shows its icon; its name stays for screen readers and the tooltip.
 */
// The props spelt out: the build compiles them to runtime props, which it cannot from a type of another package.
const props: ModuleEntrySlotProps = defineProps<{ collection: string, entry: { readonly id: string, readonly data: Readonly<Record<string, unknown>>, readonly meta: object }, canPublish: boolean, dirty: boolean }>()
const emit = defineEmits<{ changed: [] }>()

const { t } = useI18n()
const can = useCan()
const toast = useToast()
const shown = computed(() => !props.canPublish && can(`collections.${props.collection}.update` as never))
const open = ref(false)
const note = ref('')
// The review chip's request (the same key), read again once submitted, so the chip shows it at once.
const { refresh } = await useFetch<ReviewRequest[]>('/api/packages/editorial/reviews/for', {
  key: `editorial:reviews:${props.collection}:${props.entry.id}`,
  query: { collection: props.collection, id: props.entry.id },
  default: () => [],
  immediate: shown.value
})

const { busy, run: submit } = useApiAction(async () => {
  await $fetch('/api/packages/editorial/reviews', { method: 'POST', body: { collection: props.collection, id: props.entry.id, ...(note.value.trim() ? { note: note.value.trim() } : {}) } })
  toast.add({ title: t('editorial.reviews.submitted'), color: 'success' })
  open.value = false
  note.value = ''
  await refresh()
  emit('changed')
}, { failed: 'editorial.reviews.submitFailed' })
</script>

<template>
  <template v-if="shown">
    <UButton
      icon="i-lucide-send"
      :disabled="dirty"
      data-testid="review-submit"
      :aria-label="t('editorial.reviews.submit')"
      :title="dirty ? t('editorial.reviews.saveFirst') : t('editorial.reviews.submit')"
      @click="open = true"
    >
      <span class="sr-only 2xl:not-sr-only">{{ t('editorial.reviews.submit') }}</span>
    </UButton>
    <UModal
      v-model:open="open"
      :title="t('editorial.reviews.submitTitle')"
      :dismissible="!busy"
      :close="!busy"
    >
      <template #body>
        <div class="flex flex-col gap-3 text-sm">
          <p class="text-muted">
            {{ t('editorial.reviews.submitHelp') }}
          </p>
          <UFormField :label="t('editorial.reviews.note')" name="note">
            <UTextarea v-model="note" :rows="3" class="w-full" />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('editorial.actions.cancel')"
          @click="open = false"
        />
        <UButton
          icon="i-lucide-send"
          :label="t('editorial.reviews.submit')"
          :loading="busy"
          @click="submit"
        />
      </div>
    </template>
  </UModal>
</template>
</template>
