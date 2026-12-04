<script setup lang="ts">
import type { Schedule, ScheduleAction, ScheduleTarget } from '../shared/schema'

/**
 * The schedules of one entry or release and the form to add one (decision editorial:0001): pending ones with *Cancel*, a publish
 * or unpublish at a day and time in the site's time zone, and the last ones that ran with their outcome. Used in the
 * entry editor's Schedule dialog and on a release's screen.
 */
const props = defineProps<{
  target: ScheduleTarget
  /** Only publishing can be scheduled (a release). */
  publishOnly?: boolean
}>()
const emit = defineEmits<{ changed: [count: number] }>()

const API = '/api/packages/editorial'
const { t } = useI18n()
const toast = useToast()

const query = computed(() => props.target.type === 'entry'
  ? { type: 'entry', collection: props.target.collection, id: props.target.id }
  : { type: 'release', id: props.target.id })
const { data: schedules, refresh } = await useFetch<Schedule[]>(`${API}/schedules`, { query, default: () => [] })
const pending = computed(() => schedules.value.filter(item => item.status === 'pending'))
const past = computed(() => schedules.value.filter(item => item.status !== 'pending'))
watch(() => pending.value.length, count => emit('changed', count), { immediate: true })

const action = ref<ScheduleAction>('publish')
const date = ref('')
const time = ref('09:00')
const saving = ref(false)
const actions = computed(() => [
  { label: t('editorial.schedule.publish'), value: 'publish' },
  { label: t('editorial.schedule.unpublish'), value: 'unpublish' }
])
const timeZone = computed(() => schedules.value[0]?.timeZone)

/** "Publish on 1 Dec 2026, 09:00", in the site's time zone. */
const label = (item: Schedule) => t(item.action === 'publish' ? 'editorial.schedule.publishOn' : 'editorial.schedule.unpublishOn', { when: formatDate(item.runAt) })
/** "… — failed: Required fields are empty". */
const outcome = (item: Schedule) => {
  const status = `${label(item)} — ${t(`editorial.schedule.status.${item.status}`)}`
  return item.status === 'failed' && item.error ? `${status}: ${item.error}` : status
}

async function submit() {
  saving.value = true
  try {
    await $fetch(`${API}/schedules`, { method: 'POST', body: { target: props.target, action: props.publishOnly ? 'publish' : action.value, date: date.value, time: time.value } })
    toast.add({ title: t('editorial.schedule.scheduled'), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('editorial.schedule.failed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

async function cancel(item: Schedule) {
  try {
    await $fetch(`${API}/schedules/${item.id}/cancel`, { method: 'POST' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('editorial.schedule.cancelFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
</script>

<template>
  <div class="flex flex-col gap-4 text-sm" data-testid="publish-schedule-form">
    <ul v-if="pending.length" class="flex flex-col divide-y divide-default rounded-xl ring ring-default" data-testid="publish-schedule-pending">
      <li v-for="item in pending" :key="item.id" class="flex items-center gap-2 px-3 py-2">
        <UIcon :name="item.action === 'publish' ? 'i-lucide-upload' : 'i-lucide-eye-off'" class="size-4 shrink-0 text-muted" />
        <span class="flex-1">
          {{ label(item) }}
          <span v-if="item.hasNewerEdits" class="block text-xs text-warning" data-testid="publish-schedule-newer">{{ t('editorial.schedule.newer') }}</span>
        </span>
        <UButton
          color="neutral"
          variant="ghost"
          size="sm"
          :label="t('editorial.actions.cancel')"
          @click="cancel(item)"
        />
      </li>
    </ul>
    <p v-else class="text-muted">
      {{ t('editorial.schedule.none') }}
    </p>

    <div class="flex flex-col gap-3">
      <UFormField v-if="!publishOnly" :label="t('editorial.schedule.action')" name="action">
        <USelect v-model="action" :items="actions" class="w-full" />
      </UFormField>
      <div class="flex gap-3">
        <UFormField :label="t('editorial.schedule.date')" name="date" class="flex-1">
          <UInput v-model="date" type="date" class="w-full" />
        </UFormField>
        <UFormField :label="t('editorial.schedule.time')" name="time" class="flex-1">
          <UInput v-model="time" type="time" class="w-full" />
        </UFormField>
      </div>
      <p class="text-xs text-dimmed">
        {{ timeZone ? t('editorial.schedule.timeZone', { zone: timeZone }) : t('editorial.schedule.siteTimeZone') }}
        {{ t('editorial.schedule.latest') }}
      </p>
      <UButton
        icon="i-lucide-calendar-check"
        class="self-start"
        :label="t('editorial.schedule.submit')"
        :loading="saving"
        :disabled="!date || !time"
        @click="submit"
      />
    </div>

    <div v-if="past.length">
      <p class="font-medium text-highlighted">
        {{ t('editorial.schedule.past') }}
      </p>
      <ul class="mt-1 flex flex-col gap-1 text-muted">
        <li v-for="item in past" :key="item.id">
          {{ outcome(item) }}
        </li>
      </ul>
    </div>
  </div>
</template>
