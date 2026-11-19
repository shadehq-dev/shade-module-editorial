<script setup lang="ts">
// Imported by name, so the template reaches them in a package too (the build injects only what the script uses).
import { formatDate } from '#imports'
import '../shared/actions'

/**
 * A release's preview (SHADE's version-set previews): *Preview* opens a 10-minute link to a frontend's preview route
 * in a new tab, showing the release as it would publish; *Share a preview link…* makes a link of 1, 3 or 7 days for
 * someone outside the team, lists the share links made, and revokes one. Shown only while a frontend has a preview route.
 */
const props = defineProps<{ release: string }>()

interface Frontend { id: string, name: string }
interface Link { url: string }
interface Share { id: string, frontend: string, createdBy: string | null, createdAt: string, expiresAt: string, revokedAt: string | null }

const API = '/api/plugins/editorial'
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const can = useCan()

const { data: frontends } = await useFetch<Frontend[]>('/api/previews/frontends', { key: 'preview-frontends', default: () => [] })
const make = (frontendId: string, shareHours?: number) => $fetch<Link>(`${API}/releases/${props.release}/preview`, { method: 'POST', body: { frontendId, ...(shareHours ? { shareHours } : {}) } })

/** Opens the preview in a new tab, opened at the click (a browser lets only a click open one) and sent to the link once made. */
async function open(frontendId: string) {
  const tab = window.open('', '_blank')
  try {
    const link = await make(frontendId)
    if (tab) {
      tab.opener = null
      tab.location.href = link.url
    } else {
      window.open(link.url, '_blank', 'noopener')
    }
  } catch (error) {
    tab?.close()
    toast.add({ title: t('editorial.previews.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const items = computed(() => [
  frontends.value.map(frontend => ({ label: t('editorial.previews.openOn', { name: frontend.name }), icon: 'i-lucide-external-link', onSelect: () => open(frontend.id) })),
  [{ label: t('editorial.previews.share'), icon: 'i-lucide-share-2', onSelect: () => { sharing.value = true } }]
])

// ── Share links ──
const sharing = ref(false)
const frontendId = ref('')
const hours = ref(72)
const durations = computed(() => [
  { label: t('editorial.previews.day'), value: 24 },
  { label: t('editorial.previews.days', { count: 3 }), value: 72 },
  { label: t('editorial.previews.days', { count: 7 }), value: 168 }
])
const made = ref<string | null>(null)
const shares = ref<Share[]>([])
const loadShares = async () => {
  shares.value = await $fetch<Share[]>(`${API}/releases/${props.release}/preview-shares`).catch(() => [])
}
watch(sharing, async (value) => {
  if (!value) return
  made.value = null
  frontendId.value = frontends.value[0]?.id ?? ''
  await loadShares()
})
const { busy, run: share } = useApiAction(async () => {
  made.value = (await make(frontendId.value, hours.value)).url
  await loadShares()
}, { failed: 'editorial.previews.failed' })

async function copy() {
  if (!made.value) return
  await navigator.clipboard.writeText(made.value)
  toast.add({ title: t('editorial.previews.copied'), color: 'success' })
}

async function revoke(id: string) {
  const ok = await confirm({ title: t('editorial.previews.revokeTitle'), description: t('editorial.previews.revokeDescription'), confirmLabel: t('editorial.previews.revoke'), danger: true })
  if (!ok) return
  try {
    // Who manages releases revokes any of them here; the maker their own through SHADE's own route.
    await $fetch(can('editorial.releases.manage') ? `${API}/preview-shares/${id}` : `/api/previews/shares/${id}`, { method: 'DELETE' })
    toast.add({ title: t('editorial.previews.revokedDone'), color: 'success' })
    await loadShares()
  } catch (error) {
    toast.add({ title: t('editorial.previews.revokeFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
</script>

<template>
  <template v-if="frontends.length">
    <UDropdownMenu :items="items" :content="{ align: 'end' }">
      <UButton
        color="neutral"
        variant="ghost"
        icon="i-lucide-eye"
        :aria-label="t('editorial.previews.preview')"
        :title="t('editorial.previews.preview')"
        data-testid="preview-button"
      />
    </UDropdownMenu>

    <UModal v-model:open="sharing" :title="t('editorial.previews.shareTitle')" :description="t('editorial.previews.shareHelp')">
      <template #body>
        <div class="flex flex-col gap-4 text-sm" data-testid="preview-share">
          <form class="flex flex-col gap-3" @submit.prevent="share()">
            <UFormField v-if="frontends.length > 1" :label="t('editorial.previews.frontend')" name="frontend">
              <USelect v-model="frontendId" :items="frontends.map(frontend => ({ label: frontend.name, value: frontend.id }))" class="w-full" />
            </UFormField>
            <UFormField :label="t('editorial.previews.lasts')" name="hours">
              <USelect v-model="hours" :items="durations" class="w-full" />
            </UFormField>
            <UButton type="submit" class="self-start" :loading="busy" :label="t('editorial.previews.create')" />
          </form>
          <UFormField v-if="made" :label="t('editorial.previews.link')" name="link">
            <div class="flex gap-2">
              <UInput :model-value="made" readonly class="w-full" data-testid="preview-share-link" />
              <UButton color="neutral" variant="outline" icon="i-lucide-copy" :aria-label="t('editorial.previews.copy')" :title="t('editorial.previews.copy')" @click="copy" />
            </div>
          </UFormField>
          <section class="flex flex-col gap-2">
            <h3 class="font-medium">
              {{ t('editorial.previews.shares') }}
            </h3>
            <p v-if="!shares.length" class="text-muted">
              {{ t('editorial.previews.noShares') }}
            </p>
            <div v-for="item in shares" :key="item.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-default py-2" data-testid="preview-share-row">
              <span class="min-w-0 flex-1">
                {{ item.frontend }}
                <span class="block text-xs text-muted">{{ t('editorial.previews.sharedBy', { name: item.createdBy ?? '—', when: formatDate(item.createdAt) }) }}</span>
              </span>
              <UBadge v-if="item.revokedAt" color="neutral" variant="subtle" :label="t('editorial.previews.revoked')" />
              <template v-else>
                <span class="text-xs text-muted">{{ t('editorial.previews.expires', { when: formatDate(item.expiresAt) }) }}</span>
                <UButton color="error" variant="ghost" size="sm" :label="t('editorial.previews.revoke')" @click="revoke(item.id)" />
              </template>
            </div>
          </section>
        </div>
      </template>
    </UModal>
  </template>
</template>
