<script setup lang="ts">
// Imported by name, so the template reaches them in a package too (the build injects only what the script uses).
import { formatDate } from '#imports'
import type { UpcomingSchedule } from '../shared/schema'

/**
 * "Scheduled and waiting" on the dashboard (decision 0012 point 22): how many review requests wait for you, and what is
 * scheduled to go live or come off next (of what you may read), each linked to its entry or release.
 */
const API = '/api/packages/editorial'
const { t } = useI18n()
const { data: reviews } = await useFetch<{ count: number }>(`${API}/reviews/count`, { key: 'editorial:dashboard:review-count', default: () => ({ count: 0 }) })
const { data: upcoming, error } = await useFetch<UpcomingSchedule[]>(`${API}/schedules/upcoming`, { key: 'editorial:dashboard:upcoming', default: () => [] })
const linkOf = (item: UpcomingSchedule) => item.target.type === 'release' ? `/modules/editorial/releases/${item.target.id}` : `/collections/${item.target.collection}/${item.target.id}`
</script>

<template>
  <div class="flex flex-1 flex-col gap-3 text-sm" data-testid="editorial-scheduled-widget">
    <NuxtLink to="/modules/editorial/reviews" class="flex items-center gap-2 rounded-lg p-2 hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary">
      <UIcon name="i-lucide-list-checks" class="size-4 text-muted" aria-hidden="true" />
      <span class="flex-1">{{ t('editorial.widgets.waitingReviews', { count: reviews.count }, reviews.count) }}</span>
    </NuxtLink>
    <p v-if="error" class="text-muted">
      {{ t('editorial.widgets.scheduledFailed') }}
    </p>
    <p v-else-if="!upcoming.length" class="text-muted">
      {{ t('editorial.widgets.scheduledNone') }}
    </p>
    <ul v-else class="flex flex-col gap-1">
      <li v-for="item in upcoming.slice(0, 5)" :key="item.id" class="flex flex-wrap items-baseline gap-x-2">
        <UIcon :name="item.action === 'publish' ? 'i-lucide-upload' : 'i-lucide-eye-off'" class="size-3.5 self-center text-muted" aria-hidden="true" />
        <NuxtLink :to="linkOf(item)" class="font-medium text-highlighted hover:underline">{{ item.title || '—' }}</NuxtLink>
        <span class="text-muted">{{ t(item.action === 'publish' ? 'editorial.schedule.publishOn' : 'editorial.schedule.unpublishOn', { when: formatDate(item.runAt) }) }}</span>
      </li>
    </ul>
  </div>
</template>
