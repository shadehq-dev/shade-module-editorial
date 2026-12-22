<script setup lang="ts">
import type { ModuleEntrySlotProps } from '@shadestack/module-sdk/shared'
import type { Schedule } from '../shared/schema'
import ScheduleForm from './ScheduleForm.vue'

/**
 * Scheduled publishing from the entry editor (decision editorial:0001): a button next to Publish, for those who may publish the
 * entry, showing how many are pending, that opens the schedules and the form in a dialog.
 */
// The props spelt out: the build compiles them to runtime props, which it cannot from a type of another package.
const props: ModuleEntrySlotProps = defineProps<{ collection: string, entry: { readonly id: string, readonly data: Readonly<Record<string, unknown>>, readonly meta: object }, canPublish: boolean, dirty: boolean }>()

const { t } = useI18n()
const open = ref(false)
const { data } = await useFetch<Schedule[]>('/api/packages/editorial/schedules', {
  query: { type: 'entry', collection: props.collection, id: props.entry.id },
  default: () => [],
  immediate: props.canPublish
})
const pending = ref(data.value.filter(item => item.status === 'pending').length)
</script>

<template>
  <template v-if="canPublish">
    <UChip :show="pending > 0" :text="pending" size="3xl">
      <UButton
        icon="i-lucide-calendar-clock"
        color="neutral"
        variant="ghost"
        :aria-label="t('editorial.schedule.open')"
        :title="t('editorial.schedule.open')"
        data-testid="publish-schedule"
        @click="open = true"
      />
    </UChip>
    <UModal v-model:open="open" :title="t('editorial.schedule.title')">
      <template #body>
        <ScheduleForm :target="{ type: 'entry', collection, id: entry.id }" @changed="pending = $event" />
      </template>
    </UModal>
  </template>
</template>
