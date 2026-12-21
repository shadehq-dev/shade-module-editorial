<script setup lang="ts">
import type { ModulePanelProps } from '@shadestack/module-sdk/shared'
import type { Comment, Person, Thread } from '../shared/schema'

/**
 * Comment threads on the entry (KA15), in the entry editor's sidebar beside every collection. A thread is on the whole entry or one field; its comments are replies, one level deep.
 * Those who may update the entry start threads, reply (mentioning team members), resolve and reopen them, and change
 * or delete their own comments; an admin may delete any. Reading needs the collection's read action.
 */
// The props spelt out: the build compiles them to runtime props, which it cannot from a type of another package.
const props: ModulePanelProps = defineProps<{ collection: string, entry: { readonly id: string, readonly data: Readonly<Record<string, unknown>>, readonly meta: object } }>()

const API = '/api/packages/editorial'
const MAX = 4000
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
const { teamMember } = useSession()

// The same key as the status row's chip: what changes here shows there at once.
const { data: threads, refresh } = await useFetch<Thread[]>(`${API}/threads`, {
  key: `editorial:threads:${props.collection}:${props.entry.id}`,
  query: { collection: props.collection, id: props.entry.id },
  default: () => []
})
const mayWrite = computed(() => can(`collections.${props.collection}.update` as never) && !(props.entry.meta as { limited?: boolean }).limited)
const me = computed(() => teamMember.value?.id ?? null)
const isAdmin = computed(() => teamMember.value?.role === 'admin')
const showResolved = ref(false)
const shown = computed(() => threads.value.filter(thread => showResolved.value || !thread.resolvedAt))

/** The team members a comment can mention. */
const { data: people } = await useFetch<Person[]>(`${API}/mentionable`, { key: 'editorial:mentionable', default: () => [] })
const peopleItems = computed(() => people.value.map(person => ({ label: person.name, value: person.id })))

// ── A new thread ──
const body = ref('')
const fieldPath = ref('__entry')
const mentions = ref<string[]>([])
/** The fields a thread can be about; a select item may not have an empty value, so the whole entry is `WHOLE`. */
const WHOLE = '__entry'
const fields = computed(() => [{ label: t('editorial.comments.wholeEntry'), value: WHOLE }, ...Object.keys(props.entry.data).map(name => ({ label: name, value: name }))])
const { busy, run: start } = useApiAction(async () => {
  await $fetch(`${API}/threads`, { method: 'POST', body: { collection: props.collection, id: props.entry.id, body: body.value, mentions: mentions.value, ...(fieldPath.value !== WHOLE ? { fieldPath: fieldPath.value } : {}) } })
  body.value = ''
  fieldPath.value = WHOLE
  mentions.value = []
  await refresh()
}, { failed: 'editorial.comments.failed' })

// ── Replies, edits, resolving ──
const replies = ref<Record<string, string>>({})
const editing = ref<{ id: string, body: string } | null>(null)
async function act(work: () => Promise<unknown>) {
  try {
    await work()
    await refresh()
  } catch (error) {
    toast.add({ title: t('editorial.comments.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}
const reply = (thread: Thread) => act(async () => {
  await $fetch(`${API}/threads/${thread.id}/comments`, { method: 'POST', body: { body: replies.value[thread.id] ?? '' } })
  replies.value[thread.id] = ''
})
const resolve = (thread: Thread, resolved: boolean) => act(() => $fetch<unknown>(`${API}/threads/${thread.id}/resolved` as string, { method: 'PUT', body: { resolved } }))
const saveEdit = (comment: Comment) => act(async () => {
  await $fetch(`${API}/comments/${comment.id}`, { method: 'PUT', body: { body: editing.value?.body ?? '', mentions: comment.mentions.map(person => person.id) } })
  editing.value = null
})
async function remove(comment: Comment) {
  const ok = await confirm({ title: t('editorial.comments.deleteTitle'), description: t('editorial.comments.deleteDescription'), confirmLabel: t('editorial.actions.delete'), danger: true })
  if (ok) await act(() => $fetch<unknown>(`${API}/comments/${comment.id}` as string, { method: 'DELETE' }))
}
const own = (comment: Comment) => !!me.value && comment.author?.id === me.value
</script>

<template>
  <div class="flex flex-col gap-4 text-sm" data-testid="comments">
    <form v-if="mayWrite" class="flex flex-col gap-2" @submit.prevent="body.trim() && start()">
      <UFormField :label="t('editorial.comments.new')" name="body">
        <UTextarea v-model="body" :rows="3" :maxlength="MAX" class="w-full" />
      </UFormField>
      <div class="flex flex-wrap gap-2">
        <UFormField :label="t('editorial.comments.field')" name="field" class="min-w-40 flex-1">
          <USelect v-model="fieldPath" :items="fields" value-key="value" class="w-full" />
        </UFormField>
        <UFormField :label="t('editorial.comments.mentions')" name="mentions" class="min-w-40 flex-1">
          <USelectMenu v-model="mentions" :items="peopleItems" value-key="value" multiple class="w-full" />
        </UFormField>
      </div>
      <UButton type="submit" class="self-start" icon="i-lucide-send" :label="t('editorial.comments.start')" :loading="busy" :disabled="!body.trim()" />
    </form>

    <USwitch v-model="showResolved" :label="t('editorial.comments.showResolved')" />
    <p v-if="!shown.length" class="text-muted">
      {{ t('editorial.comments.none') }}
    </p>
    <article
      v-for="thread in shown"
      :key="thread.id"
      class="flex flex-col gap-2 rounded-xl p-3 ring ring-default"
      :class="{ 'opacity-70': thread.resolvedAt }"
      data-testid="comment-thread"
    >
      <div class="flex flex-wrap items-center gap-2 text-xs text-muted">
        <UBadge v-if="thread.kind === 'review'" color="warning" variant="subtle" size="sm" :label="t('editorial.comments.review')" />
        <code v-if="thread.fieldPath">{{ thread.fieldPath }}</code>
        <span v-if="thread.resolvedAt">{{ t('editorial.comments.resolvedBy', { name: thread.resolvedBy?.name ?? '—' }) }}</span>
      </div>
      <div v-for="comment in thread.comments" :key="comment.id" class="flex flex-col gap-1" data-testid="comment">
        <p class="text-xs text-muted">
          <span class="font-medium text-highlighted">{{ comment.author?.name ?? t('editorial.comments.someone') }}</span>
          · <RelativeTime :value="comment.createdAt" />
          <span v-if="comment.editedAt"> · {{ t('editorial.comments.edited') }}</span>
        </p>
        <template v-if="editing?.id === comment.id">
          <UTextarea v-model="editing.body" :rows="2" :maxlength="MAX" class="w-full" />
          <div class="flex gap-2">
            <UButton size="xs" :label="t('editorial.actions.save')" :disabled="!editing.body.trim()" @click="saveEdit(comment)" />
            <UButton size="xs" color="neutral" variant="ghost" :label="t('editorial.actions.cancel')" @click="editing = null" />
          </div>
        </template>
        <p v-else class="whitespace-pre-line">
          {{ comment.body }}
        </p>
        <p v-if="comment.mentions.length" class="text-xs text-muted">
          {{ t('editorial.comments.mentioned', { names: comment.mentions.map(person => person.name).join(', ') }) }}
        </p>
        <div v-if="editing?.id !== comment.id && ((own(comment) && mayWrite) || isAdmin)" class="flex gap-1">
          <UButton v-if="own(comment) && mayWrite" size="xs" color="neutral" variant="ghost" :label="t('editorial.actions.edit')" @click="editing = { id: comment.id, body: comment.body }" />
          <UButton size="xs" color="error" variant="ghost" :label="t('editorial.actions.delete')" @click="remove(comment)" />
        </div>
      </div>
      <template v-if="mayWrite">
        <div class="flex gap-2">
          <UInput v-model="replies[thread.id]" :placeholder="t('editorial.comments.reply')" :aria-label="t('editorial.comments.reply')" :maxlength="MAX" class="flex-1" />
          <UButton size="sm" :label="t('editorial.comments.send')" :disabled="!replies[thread.id]?.trim()" @click="reply(thread)" />
        </div>
        <UButton
          class="self-start"
          size="xs"
          color="neutral"
          variant="outline"
          :icon="thread.resolvedAt ? 'i-lucide-rotate-ccw' : 'i-lucide-check'"
          :label="thread.resolvedAt ? t('editorial.comments.reopen') : t('editorial.comments.resolve')"
          @click="resolve(thread, !thread.resolvedAt)"
        />
      </template>
    </article>
  </div>
</template>
