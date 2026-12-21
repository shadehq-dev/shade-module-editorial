<script setup lang="ts">
import type { ModuleEntrySlotProps } from '@shadestack/module-sdk/shared'
import type { OutdatedTranslations } from '../shared/schema'

/**
 * Per-field translation state (decision 0008 point 7.1) in the entry editor's status row, in short: "2 languages out of
 * date"; nothing when every translation is up to date. The fields themselves are in the Translations panel, which
 * shares this request (the same key), so marking one done there shows here at once.
 */
// The props spelt out: the build compiles them to runtime props, which it cannot from a type of another package.
const props: ModuleEntrySlotProps = defineProps<{ collection: string, entry: { readonly id: string, readonly data: Readonly<Record<string, unknown>>, readonly meta: object }, canPublish: boolean, dirty: boolean }>()

const { t } = useI18n()
const { data } = await useFetch<OutdatedTranslations>('/api/packages/editorial/translations', {
  key: `editorial:translations:${props.collection}:${props.entry.id}`,
  query: { collection: props.collection, id: props.entry.id },
  default: () => ({ languages: [] })
})
</script>

<template>
  <UBadge
    v-if="data.languages.length"
    color="warning"
    variant="soft"
    icon="i-lucide-languages"
    :label="t('editorial.translations.chip', { count: data.languages.length }, data.languages.length)"
    data-testid="entry-outdated"
  />
</template>
