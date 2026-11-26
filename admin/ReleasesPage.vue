<script setup lang="ts">
// Imported by name, so the template reaches them in a package too (the build injects only what the script uses).
import { formatDate } from '#imports'
import '../shared/actions'
import type { Release } from '../shared/schema'

/**
 * Releases (decision editorial:0001), at /plugins/editorial/releases: open ones, with how many entries they hold and when they go
 * live, and the ones published before. *New release* starts one; entries are added from their editor.
 */
const API = '/api/plugins/editorial'
const { t } = useI18n()
const can = useCan()
useSeoMeta({ title: () => t('editorial.releases.title') })

const { data: releases, error, refresh } = await useFetch<Release[]>(`${API}/releases`, { default: () => [] })
const open = computed(() => releases.value.filter(release => release.status === 'open'))
const published = computed(() => releases.value.filter(release => release.status === 'published'))

const creating = ref(false)
const name = ref('')
const description = ref('')
const { busy, run: create } = useApiAction(async () => {
  const release = await $fetch<Release>(`${API}/releases`, { method: 'POST', body: { name: name.value, description: description.value } })
  creating.value = false
  await navigateTo(`/plugins/editorial/releases/${release.id}`)
}, { failed: 'editorial.releases.createFailed' })
</script>

<template>
  <UDashboardPanel id="editorial-releases">
    <template #header>
      <UDashboardNavbar :title="t('editorial.releases.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('editorial.releases.manage')"
            icon="i-lucide-plus"
            :label="t('editorial.releases.new')"
            @click="creating = true; name = ''; description = ''"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <PageHeader :title="t('editorial.releases.title')" :lead="t('editorial.releases.intro')" />
      <section class="flex flex-col gap-3">
        <h2 class="font-semibold text-highlighted">
          {{ t('editorial.releases.open') }}
        </h2>
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <ListEmpty v-else-if="!open.length" icon="i-lucide-package" :title="t('editorial.releases.noneOpen')" />
        <UCard v-for="release in open" :key="release.id" :data-testid="`release-${release.id}`">
          <div class="flex flex-col gap-1 text-sm">
            <div class="flex flex-wrap items-center gap-2">
              <NuxtLink :to="`/plugins/editorial/releases/${release.id}`" class="font-medium text-highlighted hover:underline">
                {{ release.name }}
              </NuxtLink>
              <UBadge color="neutral" variant="subtle" size="sm" :label="t('editorial.releases.items', { count: release.itemCount }, release.itemCount)" />
              <UBadge
                v-if="release.scheduledAt"
                color="info"
                variant="subtle"
                size="sm"
                icon="i-lucide-calendar-clock"
                :label="t('editorial.releases.goesLive', { when: formatDate(release.scheduledAt) })"
              />
              <UBadge v-if="release.error" color="error" variant="subtle" size="sm" :label="t('editorial.releases.lastFailed')" />
            </div>
            <p v-if="release.description" class="text-muted">
              {{ release.description }}
            </p>
          </div>
        </UCard>
      </section>

      <section v-if="published.length" class="mt-6 flex flex-col gap-3">
        <h2 class="font-semibold text-highlighted">
          {{ t('editorial.releases.published') }}
        </h2>
        <ul class="flex flex-col divide-y divide-default rounded-xl text-sm ring ring-default">
          <li v-for="release in published" :key="release.id" class="flex flex-wrap items-center gap-2 px-3 py-2">
            <NuxtLink :to="`/plugins/editorial/releases/${release.id}`" class="font-medium text-highlighted hover:underline">
              {{ release.name }}
            </NuxtLink>
            <span class="text-muted">
              {{ t('editorial.releases.publishedBy', { name: release.publishedBy?.name ?? '—', when: release.publishedAt ? formatDate(release.publishedAt) : '' }) }}
            </span>
          </li>
        </ul>
      </section>

      <UModal v-model:open="creating" :title="t('editorial.releases.new')" :dismissible="!busy" :close="!busy">
        <template #body>
          <!-- A form, so Enter in the name creates the release; the button in the footer submits it. -->
          <form id="editorial-release-create" class="flex flex-col gap-3" @submit.prevent="name.trim() && create()">
            <UFormField :label="t('editorial.releases.name')" name="name" required>
              <UInput v-model="name" class="w-full" :placeholder="t('editorial.releases.namePlaceholder')" />
            </UFormField>
            <UFormField :label="t('editorial.releases.description')" name="description">
              <UTextarea v-model="description" :rows="2" class="w-full" />
            </UFormField>
          </form>
        </template>
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton color="neutral" variant="ghost" :label="t('editorial.actions.cancel')" @click="creating = false" />
            <UButton type="submit" form="editorial-release-create" :label="t('editorial.releases.create')" :loading="busy" :disabled="!name.trim()" />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
