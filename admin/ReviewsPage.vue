<script setup lang="ts">
// Imported by name, so the template reaches them in a package too (the build injects only what the script uses).
import { formatDate, timeAgo } from '#imports'
import type { ReviewRequest } from '../shared/schema'

/**
 * What waits for review (decision editorial:0001), at /plugins/editorial/reviews, for those who may publish it: review requests
 * from writers, each with the comparison against what is live. A request is approved (its version is published, by
 * the reviewer) or sent back with a comment, which the writer sees on the entry. The AI's changes are reviewed on
 * SHADE's own AI changes screen, linked here.
 */
const API = '/api/plugins/editorial'
const { t } = useI18n()
const toast = useToast()
const can = useCan()
useSeoMeta({ title: () => t('editorial.reviews.title') })

const { data: queue, error, refresh } = await useFetch<ReviewRequest[]>(`${API}/reviews`, { default: () => [] })
const editorOf = (collection: string, id: string) => `/collections/${collection}/${id}`

// ── The comparison ──
interface Change { labels: string[] }
const diffOpen = ref(false)
const diffTitle = ref('')
const diff = ref<Change[] | null>(null)
async function compare(request: ReviewRequest) {
  diffTitle.value = request.title
  diff.value = null
  diffOpen.value = true
  diff.value = await $fetch<Change[]>(`/api/collections/${request.collection}/${request.entryId}/versions/${request.versionId}/changes`, { query: request.publishedVersionId ? { since: request.publishedVersionId } : {} })
    .catch((cause: unknown) => {
      toast.add({ title: t('editorial.reviews.compareFailed'), description: apiErrorMessage(cause), color: 'error' })
      return []
    })
}

// ── Deciding ──
const deciding = ref<{ request: ReviewRequest, action: 'approve' | 'send-back' } | null>(null)
const comment = ref('')
const busy = ref(false)
function decide(request: ReviewRequest, action: 'approve' | 'send-back') {
  deciding.value = { request, action }
  comment.value = ''
}
async function submitDecision() {
  if (!deciding.value) return
  const { request, action } = deciding.value
  busy.value = true
  try {
    await $fetch(`${API}/reviews/${request.id}/${action}`, { method: 'POST', body: comment.value.trim() ? { comment: comment.value.trim() } : {} })
    toast.add({ title: action === 'approve' ? t('editorial.reviews.approved', { title: request.title }) : t('editorial.reviews.sentBack', { title: request.title }), color: 'success' })
    deciding.value = null
    await refresh()
  } catch (cause) {
    toast.add({ title: t('editorial.reviews.decideFailed'), description: apiErrorMessage(cause), color: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UDashboardPanel id="editorial-reviews">
    <template #header>
      <UDashboardNavbar :title="t('editorial.reviews.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('content.read')"
            color="neutral"
            variant="ghost"
            icon="i-lucide-sparkles"
            to="/ai-changes"
            :label="t('editorial.reviews.aiChanges')"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <PageHeader :title="t('editorial.reviews.title')" :lead="t('editorial.reviews.lead')" />
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <ListEmpty v-else-if="!queue.length" icon="i-lucide-list-checks" :title="t('editorial.reviews.empty')" />
      <section v-else class="flex flex-col gap-3" data-testid="review-requests">
        <UCard v-for="request in queue" :key="request.id" :data-testid="`review-${request.entryId}`">
          <div class="flex flex-col gap-2 text-sm">
            <div class="flex flex-wrap items-center gap-2">
              <NuxtLink :to="editorOf(request.collection, request.entryId)" class="font-medium text-highlighted hover:underline">
                {{ request.title || '—' }}
              </NuxtLink>
              <span class="text-xs text-muted">{{ request.collection }}</span>
              <UBadge
                v-if="request.changedSince"
                color="warning"
                variant="subtle"
                size="sm"
                :label="t('editorial.reviews.changedSince')"
              />
            </div>
            <p class="text-muted" :title="formatDate(request.createdAt)">
              {{ t('editorial.reviews.by', { name: request.submittedBy?.name ?? '—', when: timeAgo(request.createdAt) }) }}
            </p>
            <p v-if="request.note" class="italic">
              “{{ request.note }}”
            </p>
            <div class="flex flex-wrap gap-2">
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-lucide-git-compare"
                :label="t('editorial.reviews.compare')"
                @click="compare(request)"
              />
              <UButton
                size="sm"
                icon="i-lucide-check"
                :label="t('editorial.reviews.approve')"
                @click="decide(request, 'approve')"
              />
              <UButton
                color="warning"
                variant="soft"
                size="sm"
                icon="i-lucide-undo-2"
                :label="t('editorial.reviews.sendBack')"
                @click="decide(request, 'send-back')"
              />
            </div>
          </div>
        </UCard>
      </section>

      <USlideover v-model:open="diffOpen" :title="t('editorial.reviews.compareTitle', { title: diffTitle })" :ui="{ content: 'max-w-2xl' }">
        <template #body>
          <USkeleton v-if="diff === null" class="h-16 w-full" />
          <p v-else-if="!diff.length" class="text-sm">
            {{ t('editorial.reviews.noChanges') }}
          </p>
          <ul v-else class="flex list-disc flex-col gap-1 ps-5 text-sm" data-testid="review-diff">
            <li v-for="(change, index) in diff" :key="index">
              {{ change.labels.join(' › ') }}
            </li>
          </ul>
        </template>
      </USlideover>

      <UModal
        :open="!!deciding"
        :title="deciding?.action === 'approve' ? t('editorial.reviews.approveTitle', { title: deciding.request.title }) : t('editorial.reviews.sendBackTitle', { title: deciding?.request.title ?? '' })"
        @update:open="(value: boolean) => { if (!value) deciding = null }"
      >
        <template #body>
          <div class="flex flex-col gap-3 text-sm">
            <p class="text-muted">
              {{ deciding?.action === 'approve' ? t('editorial.reviews.approveHelp') : t('editorial.reviews.sendBackHelp') }}
            </p>
            <UFormField :label="t('editorial.reviews.comment')" name="comment" :required="deciding?.action === 'send-back'">
              <UTextarea v-model="comment" :rows="3" class="w-full" />
            </UFormField>
          </div>
        </template>
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :label="t('editorial.actions.cancel')"
              @click="deciding = null"
            />
            <UButton
              :color="deciding?.action === 'approve' ? 'primary' : 'warning'"
              :label="deciding?.action === 'approve' ? t('editorial.reviews.approve') : t('editorial.reviews.sendBack')"
              :loading="busy"
              :disabled="deciding?.action === 'send-back' && !comment.trim()"
              @click="submitDecision"
            />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
