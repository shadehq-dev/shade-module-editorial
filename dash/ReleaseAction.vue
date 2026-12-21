<script setup lang="ts">
import type { ModuleEntrySlotProps } from '@shadestack/module-sdk/shared'
import type { Release, ReleaseEntryAction, ReleaseMembership, ReleaseWithItems } from '../shared/schema'

/**
 * Releases from the entry editor (decision editorial:0001): *Add to release* (an open one, or a new one by name; to publish or to
 * unpublish), or, when the entry is in one, which, with a link and *Remove from release*. For those who manage releases.
 */
// The props spelt out: the build compiles them to runtime props, which it cannot from a type of another package.
const props: ModuleEntrySlotProps = defineProps<{ collection: string, entry: { readonly id: string, readonly data: Readonly<Record<string, unknown>>, readonly meta: object }, canPublish: boolean, dirty: boolean }>()
const emit = defineEmits<{ changed: [] }>()

const API = '/api/packages/editorial'
const { t } = useI18n()
const toast = useToast()
const { data: membership, refresh } = await useFetch<ReleaseMembership | null>(`${API}/releases/for`, {
  key: `editorial:release:${props.collection}:${props.entry.id}`,
  query: { collection: props.collection, id: props.entry.id },
  default: () => null
})

const open = ref(false)
const releases = ref<Release[]>([])
const NEW = '__new__'
const choice = ref<string>(NEW)
const newName = ref('')
const action = ref<ReleaseEntryAction>('publish')
const choices = computed(() => [
  ...releases.value.map(release => ({ label: release.name, value: release.id })),
  { label: t('editorial.releases.newOne'), value: NEW }
])
const actions = computed(() => [
  { label: t('editorial.releases.willPublish'), value: 'publish' },
  { label: t('editorial.releases.willUnpublish'), value: 'unpublish' }
])
const label = computed(() => (membership.value ? t('editorial.releases.inRelease', { name: membership.value.release.name }) : t('editorial.releases.add')))

watch(open, async (value) => {
  if (!value || membership.value) return
  releases.value = await $fetch<Release[]>(`${API}/releases`, { query: { status: 'open' } }).catch(() => [])
  choice.value = releases.value[0]?.id ?? NEW
  newName.value = ''
  action.value = 'publish'
})

const { busy, run: add } = useApiAction(async () => {
  const releaseId = choice.value === NEW
    ? (await $fetch<Release>(`${API}/releases`, { method: 'POST', body: { name: newName.value } })).id
    : choice.value
  const release = await $fetch<ReleaseWithItems>(`${API}/releases/${releaseId}/items`, { method: 'POST', body: { collection: props.collection, id: props.entry.id, action: action.value } })
  toast.add({ title: t('editorial.releases.added', { name: release.name }), color: 'success' })
  open.value = false
  await refresh()
  emit('changed')
}, { failed: 'editorial.releases.addFailed' })

async function removeFromRelease() {
  if (!membership.value) return
  try {
    await $fetch(`${API}/releases/${membership.value.release.id}/items/${membership.value.item.id}`, { method: 'DELETE' })
    open.value = false
    await refresh()
    emit('changed')
  } catch (error) {
    toast.add({ title: t('editorial.releases.removeFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
</script>

<template>
  <UChip :show="!!membership" size="3xl">
    <UButton
      color="neutral"
      variant="ghost"
      icon="i-lucide-package"
      :aria-label="label"
      :title="label"
      data-testid="release-add"
      @click="open = true"
    />
  </UChip>

  <UModal
    v-model:open="open"
    :title="membership ? label : t('editorial.releases.add')"
    :dismissible="!busy"
    :close="!busy"
  >
    <template #body>
      <div v-if="membership" class="flex flex-col gap-3 text-sm">
        <p>
          {{ membership.item.action === 'publish' ? t('editorial.releases.memberPublish') : t('editorial.releases.memberUnpublish') }}
        </p>
        <UButton
          class="self-start"
          color="neutral"
          variant="outline"
          icon="i-lucide-external-link"
          :to="`/modules/editorial/releases/${membership.release.id}`"
          :label="t('editorial.releases.openRelease')"
        />
      </div>
      <div v-else class="flex flex-col gap-3 text-sm">
        <p class="text-muted">
          {{ t('editorial.releases.addHelp') }}
        </p>
        <UFormField :label="t('editorial.releases.release')" name="release">
          <USelect v-model="choice" :items="choices" class="w-full" />
        </UFormField>
        <UFormField
          v-if="choice === NEW"
          :label="t('editorial.releases.name')"
          name="name"
          required
        >
          <UInput v-model="newName" class="w-full" :placeholder="t('editorial.releases.namePlaceholder')" />
        </UFormField>
        <UFormField :label="t('editorial.releases.action')" name="action">
          <USelect v-model="action" :items="actions" class="w-full" />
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
          v-if="membership"
          color="error"
          variant="soft"
          :label="t('editorial.releases.removeFromRelease')"
          @click="removeFromRelease"
        />
        <UButton
          v-else
          icon="i-lucide-package-plus"
          :label="t('editorial.releases.add')"
          :loading="busy"
          :disabled="choice === NEW && !newName.trim()"
          @click="add"
        />
      </div>
    </template>
  </UModal>
</template>
