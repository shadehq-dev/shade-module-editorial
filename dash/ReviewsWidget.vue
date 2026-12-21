<script setup lang="ts">
import type { ReviewRequest } from '../shared/schema'

/**
 * "Waiting for review" on the dashboard (decision 0012 point 22): the first five requests waiting for you, each with who
 * sent it and when, linked to the queue; or that nothing waits. It was core's dashboard module before E4.
 */
const { t } = useI18n()
const { data, error } = await useFetch<ReviewRequest[]>('/api/packages/editorial/reviews', { key: 'editorial:dashboard:reviews', default: () => [] })
const waiting = computed(() => data.value.slice(0, 5))
</script>

<template>
  <div class="flex flex-1 flex-col gap-3 text-sm" data-testid="editorial-reviews-widget">
    <p v-if="error" class="text-muted">
      {{ t('editorial.widgets.reviewsFailed') }}
    </p>
    <p v-else-if="!waiting.length" class="text-muted">
      {{ t('editorial.widgets.reviewsNone') }}
    </p>
    <ul v-else class="flex flex-col gap-1">
      <li v-for="request in waiting" :key="request.id" class="flex flex-wrap items-baseline gap-x-2">
        <span class="font-medium text-highlighted">{{ request.title || '—' }}</span>
        <span class="text-muted">
          {{ request.submittedBy?.name ?? t('editorial.widgets.someone') }} ·
          <RelativeTime :value="request.createdAt" />
        </span>
      </li>
    </ul>
    <div class="mt-auto">
      <UButton to="/modules/editorial/reviews" color="primary" variant="link" class="px-0" size="sm" :label="t('editorial.widgets.reviewsOpen')" trailing-icon="i-lucide-arrow-right" />
    </div>
  </div>
</template>
