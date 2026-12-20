<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { useQuery } from '@pinia/colada'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRepos } from '~/00.plugins/di'
import { queryKeys, scopedQueryKey } from '~/01.shared/lib/query-keys'
import { useNetworkStore } from '~/01.shared/store/network.store'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { useLibraryStore } from '~/05.modules/library'
import { formatNumber } from '../lib/formatters'

const libraryStore = useLibraryStore()
const networkStore = useNetworkStore()
const settingsStore = useGlobalSettingsStore()
const repos = useRepos()
const { t, locale } = useI18n()
const bookId = computed(() => libraryStore.currentBookInfo?.id ?? null)

const { data: sentenceCoverage } = useQuery({
  key: () => scopedQueryKey([...queryKeys.books.sentenceCoverage(bookId.value), settingsStore.appLanguage]),
  enabled: () => bookId.value !== null && !networkStore.effectiveOffline,
  query: ({ signal }) => bookId.value === null ? Promise.resolve(null) : repos.book.getSentenceCoverage(bookId.value, signal),
  staleTime: 30_000,
})

const sentenceMetric = computed(() => ({
  key: 'sentences',
  icon: 'mdi:message-text-outline',
  label: t(sentenceCoverage.value ? 'translatedSentences' : 'bookInfo.cachedSentences'),
  count: sentenceCoverage.value?.translated ?? libraryStore.currentBookInfo?.cachedSentences ?? 0,
  total: sentenceCoverage.value?.total ?? 0,
}))

const pageMetrics = computed(() => {
  const { analyzedPages, totalPages = 0 } = libraryStore.currentBookInfo ?? {}

  if (analyzedPages === undefined || totalPages <= 0)
    return []

  return [{
    key: 'pages',
    icon: 'mdi:file-check-outline',
    label: t(libraryStore.currentBookInfo?.type === 'manga' ? 'manga.ocrPages' : 'bookStats.analyzedPages'),
    count: analyzedPages,
    total: totalPages,
  }]
})

const metrics = computed(() => {
  const {
    cachedWords = 0,
    cachedTts = 0,
    stats,
  } = libraryStore.currentBookInfo ?? {}
  const { totalSentences = 0, totalWords = 0 } = stats ?? {}

  return [
    ...pageMetrics.value,
    sentenceMetric.value,
    {
      key: 'words',
      icon: 'mdi:book-alphabet',
      label: t('translatedWords'),
      count: cachedWords,
      total: totalWords,
    },
    {
      key: 'tts',
      icon: 'mdi:volume-high',
      label: t('voicedTts'),
      count: cachedTts,
      total: totalSentences + totalWords,
    },
  ].map(metric => ({
    ...metric,
    percent: metric.total > 0 ? Math.min(100, Math.max(0, metric.count / metric.total * 100)) : null,
    complete: metric.total > 0 && metric.count >= metric.total,
  }))
})

function formatPercent(value: number) {
  const formatter = new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 })

  return value > 0 && value < 0.1 ? `<${formatter.format(0.1)}%` : `${formatter.format(value)}%`
}
</script>

<template>
  <div class="crowdsource-list">
    <div
      v-for="metric in metrics"
      :key="metric.key"
      class="cs-card"
      :class="[`cs-card--${metric.key}`, { 'is-complete': metric.complete }]"
    >
      <div class="cs-card-header">
        <div class="cs-icon-wrap">
          <Icon :icon="metric.icon" />
        </div>
        <div class="cs-meta">
          <span class="cs-label">{{ metric.label }}</span>
          <span class="cs-value">
            <b>{{ formatNumber(metric.count) }}</b>
            <span v-if="metric.total > 0" class="cs-total"> / {{ formatNumber(metric.total) }}</span>
          </span>
        </div>
        <span v-if="metric.percent !== null" class="cs-badge">{{ formatPercent(metric.percent) }}</span>
      </div>
      <div v-if="metric.percent !== null" class="cs-progress">
        <div class="cs-fill" :style="{ width: `${metric.percent}%` }" />
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.crowdsource-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.cs-card {
  --metric-color: var(--fg-info-color);

  &--sentences {
    --metric-color: var(--fg-accent-color);
  }
  &--words {
    --metric-color: var(--fg-success-color);
  }
  &--tts {
    --metric-color: var(--fg-warning-color);
  }

  padding: 14px 16px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--metric-color) 3%, var(--bg-secondary-color));
  border: 1px solid var(--border-primary-color);

  &.is-complete {
    border-color: color-mix(in srgb, var(--fg-success-color) 35%, transparent);

    .cs-icon-wrap,
    .cs-badge {
      background: color-mix(in srgb, var(--fg-success-color) 15%, transparent);
      color: var(--fg-success-color);
    }

    .cs-fill {
      background: var(--fg-success-color);
    }
  }
}
.cs-card-header {
  display: flex;
  align-items: center;
  gap: 10px;
}
.cs-icon-wrap {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: color-mix(in srgb, var(--metric-color) 12%, var(--bg-secondary-color));
  color: var(--metric-color);
  font-size: 1.25rem;
}
.cs-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cs-label {
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--fg-muted-color);
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.cs-value {
  color: var(--fg-primary-color);
  line-height: 1.3;
  font-variant-numeric: tabular-nums;

  b {
    font-size: 1.1rem;
    font-weight: 600;
  }
}
.cs-total {
  font-size: 0.85rem;
  color: var(--fg-secondary-color);
  white-space: nowrap;
}
.cs-badge {
  flex-shrink: 0;
  padding: 4px 8px;
  border-radius: 99px;
  background: color-mix(in srgb, var(--metric-color) 12%, var(--bg-secondary-color));
  color: var(--metric-color);
  font-size: 0.75rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.cs-progress {
  height: 4px;
  margin-top: 10px;
  background: var(--bg-tertiary-color);
  border-radius: 99px;
  overflow: hidden;
}
.cs-fill {
  height: 100%;
  border-radius: inherit;
  background: var(--metric-color);
  transition: width 0.3s ease;
}
@media (prefers-reduced-motion: reduce) {
  .cs-fill {
    transition: none;
  }
}
</style>
