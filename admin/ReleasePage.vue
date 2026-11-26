<script setup lang="ts">
// Imported by name, so the template reaches them in a package too (the build injects only what the script uses).
import { formatDate } from '#imports'
import '../shared/actions'
import type { ReleaseEntry, ReleaseWithItems } from '../shared/schema'
import ReleasePreview from './ReleasePreview.vue'
import ScheduleForm from './ScheduleForm.vue'

/**
 * One release (decision editorial:0001), at /plugins/editorial/releases/:id: what it publishes and unpublishes, *Publish now*
 * (all or nothing; when an entry cannot go live, nothing does and the reasons are shown), its preview, a scheduled
 * time, renaming and deleting. Published releases are read-only, as a record.
 */
const API = '/api/plugins/editorial'
const route = useRoute()
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const can = useCan()

const id = computed(() => String(route.params.id))
const { data: release, error, refresh } = await useFetch<ReleaseWithItems>(() => `${API}/releases/${id.value}`)
// An unknown release (or one that failed to load) is the error page, never an empty page. Fatal: in the browser Nuxt
// shows only a fatal error thrown while setting up.
if (error.value) throw createError({ statusCode: apiErrorOf(error.value)?.code === 'NOT_FOUND' ? 404 : 500, statusMessage: apiErrorMessage(error.value), fatal: true })
useSeoMeta({ title: () => release.value?.name ?? t('editorial.releases.title') })

const manage = computed(() => can('editorial.releases.manage') && release.value?.status === 'open')
const editorOf = (item: ReleaseEntry) => `/collections/${item.collection}/${item.entryId}`
/** Nothing to do for this item now: already in the state the release wants. */
const settled = (item: ReleaseEntry) => (item.action === 'publish' ? item.status === 'published' && !item.hasUnpublishedChanges : item.status !== 'published')

const publishing = ref(false)
async function publishNow() {
  if (!release.value) return
  const ok = await confirm({
    title: t('editorial.releases.publishTitle', { name: release.value.name }),
    description: t('editorial.releases.publishDescription', { count: release.value.items.length }, release.value.items.length),
    confirmLabel: t('editorial.releases.publishNow')
  })
  if (!ok) return
  publishing.value = true
  try {
    await $fetch(`${API}/releases/${id.value}/publish`, { method: 'POST', body: {} })
    toast.add({ title: t('editorial.releases.publishedToast', { name: release.value.name }), color: 'success' })
  } catch (cause) {
    toast.add({ title: t('editorial.releases.publishFailed'), description: apiErrorMessage(cause), color: 'error' })
  } finally {
    publishing.value = false
    await refresh()
  }
}

async function remove(item: ReleaseEntry) {
  try {
    release.value = await $fetch<ReleaseWithItems>(`${API}/releases/${id.value}/items/${item.id}`, { method: 'DELETE' })
    toast.add({ title: t('editorial.releases.itemRemoved', { title: item.title || t('editorial.releases.missing') }), color: 'success' })
  } catch (cause) {
    toast.add({ title: t('editorial.releases.removeFailed'), description: apiErrorMessage(cause), color: 'error' })
  }
}

const editing = ref(false)
const name = ref('')
const description = ref('')
function edit() {
  name.value = release.value?.name ?? ''
  description.value = release.value?.description ?? ''
  editing.value = true
}
async function saveDetails() {
  try {
    await $fetch(`${API}/releases/${id.value}`, { method: 'PUT', body: { name: name.value, description: description.value } })
    editing.value = false
    await refresh()
  } catch (cause) {
    toast.add({ title: t('editorial.releases.saveFailed'), description: apiErrorMessage(cause), color: 'error' })
  }
}
const { run: destroyRelease } = useConfirmedAction<{ name: string }>({
  confirm: item => ({ title: t('editorial.releases.deleteTitle', { name: item.name }), description: t('editorial.releases.deleteDescription'), confirmLabel: t('editorial.actions.delete'), danger: true }),
  request: async () => {
    await $fetch(`${API}/releases/${id.value}`, { method: 'DELETE' })
    await navigateTo('/plugins/editorial/releases')
  },
  failed: () => t('editorial.releases.deleteFailed')
})
function destroy() {
  if (release.value) void destroyRelease(release.value)
}
</script>

<template>
  <UDashboardPanel id="editorial-release">
    <template #header>
      <UDashboardNavbar :title="release?.name ?? ''">
        <template #leading>
          <UButton
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="ghost"
            to="/plugins/editorial/releases"
            :aria-label="t('editorial.releases.back')"
            :title="t('editorial.releases.back')"
          />
        </template>
        <template #right>
          <ReleasePreview v-if="release && release.status === 'open' && release.items.length && can('content.read')" :release="release.id" />
          <template v-if="manage">
            <UButton color="neutral" variant="ghost" icon="i-lucide-pencil" :aria-label="t('editorial.releases.edit')" :title="t('editorial.releases.edit')" @click="edit" />
            <UButton color="neutral" variant="ghost" icon="i-lucide-trash-2" :aria-label="t('editorial.actions.delete')" :title="t('editorial.actions.delete')" @click="destroy" />
            <UButton icon="i-lucide-rocket" :label="t('editorial.releases.publishNow')" :loading="publishing" :disabled="!release?.items.length" @click="publishNow" />
          </template>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div v-if="release" class="flex flex-col gap-6">
        <UAlert
          v-if="release.status === 'published'"
          color="success"
          variant="subtle"
          icon="i-lucide-check"
          :title="t('editorial.releases.publishedBy', { name: release.publishedBy?.name ?? '—', when: release.publishedAt ? formatDate(release.publishedAt) : '' })"
        />
        <UAlert v-else-if="release.error" color="error" variant="subtle" icon="i-lucide-triangle-alert" :title="t('editorial.releases.failedTitle')" data-testid="release-error">
          <template #description>
            <ul class="list-disc ps-4">
              <li v-for="line in release.error.split('\n')" :key="line">
                {{ line }}
              </li>
            </ul>
          </template>
        </UAlert>

        <p v-if="release.description" class="text-sm">
          {{ release.description }}
        </p>

        <section class="flex flex-col gap-3">
          <h2 class="font-semibold text-highlighted">
            {{ t('editorial.releases.contents') }}
          </h2>
          <p v-if="!release.items.length" class="text-sm text-muted">
            {{ t('editorial.releases.empty') }}
          </p>
          <ul v-else class="flex flex-col divide-y divide-default rounded-xl text-sm ring ring-default" data-testid="release-items">
            <li v-for="item in release.items" :key="item.id" class="flex flex-wrap items-center gap-2 px-3 py-2">
              <UIcon :name="item.action === 'publish' ? 'i-lucide-upload' : 'i-lucide-eye-off'" class="size-4 shrink-0 text-muted" />
              <NuxtLink v-if="item.status !== 'missing'" :to="editorOf(item)" class="font-medium text-highlighted hover:underline">
                {{ item.title || '—' }}
              </NuxtLink>
              <span v-else class="font-medium text-error">{{ t('editorial.releases.missing') }}</span>
              <span class="text-xs text-muted">{{ item.collection }}</span>
              <UBadge color="neutral" variant="subtle" size="sm" :label="item.action === 'publish' ? t('editorial.releases.willPublish') : t('editorial.releases.willUnpublish')" />
              <span v-if="item.status !== 'missing' && settled(item) && release.status === 'open'" class="text-xs text-dimmed">
                {{ t('editorial.releases.nothingToDo') }}
              </span>
              <span v-if="item.hasNewerEdits && release.status === 'open'" class="text-xs text-warning" data-testid="release-item-newer">
                {{ t('editorial.releases.newer') }}
              </span>
              <UButton
                v-if="manage"
                class="ms-auto"
                color="neutral"
                variant="ghost"
                size="sm"
                icon="i-lucide-x"
                :aria-label="t('editorial.releases.remove', { title: item.title })"
                :title="t('editorial.releases.remove', { title: item.title })"
                @click="remove(item)"
              />
            </li>
          </ul>
        </section>

        <section v-if="manage" class="flex flex-col gap-3" data-testid="publish-schedule-section">
          <USeparator :label="t('editorial.schedule.title')" />
          <ScheduleForm :target="{ type: 'release', id: release.id }" publish-only />
        </section>
      </div>

      <UModal v-model:open="editing" :title="t('editorial.releases.edit')">
        <template #body>
          <div class="flex flex-col gap-3">
            <UFormField :label="t('editorial.releases.name')" name="name" required>
              <UInput v-model="name" class="w-full" />
            </UFormField>
            <UFormField :label="t('editorial.releases.description')" name="description">
              <UTextarea v-model="description" :rows="2" class="w-full" />
            </UFormField>
          </div>
        </template>
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton color="neutral" variant="ghost" :label="t('editorial.actions.cancel')" @click="editing = false" />
            <UButton :label="t('editorial.actions.save')" :disabled="!name.trim()" @click="saveDetails" />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
