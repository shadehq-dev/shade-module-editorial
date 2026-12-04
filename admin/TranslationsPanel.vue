<script setup lang="ts">
import type { ModulePanelProps } from '@shadestack/module-sdk/shared'
import type { OutdatedTranslations } from '../shared/schema'

/**
 * Per-field translation state (decision 0008 point 7.1), in the entry editor's sidebar beside every collection: the
 * out-of-date fields per language, each with its new text in the default language and *Mark as done* (for those who
 * may update the entry), or that every translation is up to date. It shares its request with the status row's chip.
 */
// The props spelt out: the build compiles them to runtime props, which it cannot from a type of another package.
const props: ModulePanelProps = defineProps<{ collection: string, entry: { readonly id: string, readonly data: Readonly<Record<string, unknown>>, readonly meta: object } }>()
const emit = defineEmits<{ changed: [] }>()

const API = '/api/packages/editorial'
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const { languages, load, nameOf } = useLanguages()
await load()

const { data, refresh } = await useFetch<OutdatedTranslations>(`${API}/translations`, {
  key: `editorial:translations:${props.collection}:${props.entry.id}`,
  query: { collection: props.collection, id: props.entry.id },
  default: () => ({ languages: [] })
})
const mayUpdate = computed(() => can(`collections.${props.collection}.update` as never) && !(props.entry.meta as { limited?: boolean }).limited)
const defaultName = computed(() => languages.value ? nameOf(languages.value.default) : '')

/** The entry's text in the default language (the editor may show another language), to say what changed. */
const { data: source } = await useFetch<{ data: Record<string, unknown> }>(`/api/collections/${props.collection}/${props.entry.id}`, {
  key: `editorial:source:${props.collection}:${props.entry.id}`
})
/** A value at a path as the entry reads (`items.0.label`), as text. */
function textAt(path: string): string {
  let value: unknown = source.value?.data
  for (const part of path.split('.')) value = value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined
  if (value === null || value === undefined) return ''
  return typeof value === 'string' ? value : JSON.stringify(value)
}

async function done(locale: string, path: string) {
  try {
    await $fetch(`${API}/translations/done`, { method: 'POST', body: { collection: props.collection, id: props.entry.id, locale, path } })
    await refresh()
    emit('changed')
  } catch (error) {
    toast.add({ title: t('editorial.translations.doneFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
</script>

<template>
  <div class="flex flex-col gap-4 text-sm" data-testid="translations-panel">
    <p v-if="!data.languages.length" class="text-muted">
      {{ t('editorial.translations.upToDate') }}
    </p>
    <template v-else>
      <p class="text-muted">
        {{ t('editorial.translations.help') }}
      </p>
      <section v-for="language in data.languages" :key="language.locale" class="flex flex-col gap-2">
        <h3 class="font-semibold text-highlighted">
          {{ t('editorial.translations.inLanguage', { language: nameOf(language.locale), count: language.paths.length }, language.paths.length) }}
        </h3>
        <ul class="flex flex-col divide-y divide-default rounded-xl ring ring-default">
          <li v-for="path in language.paths" :key="path" class="flex flex-col gap-1 px-3 py-2" data-testid="field-outdated">
            <code class="text-xs text-muted">{{ path }}</code>
            <span v-if="source">{{ t('editorial.translations.newText', { language: defaultName, text: textAt(path) }) }}</span>
            <UButton
              v-if="mayUpdate"
              class="self-start"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-lucide-check"
              :label="t('editorial.translations.markDone')"
              @click="done(language.locale, path)"
            />
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
