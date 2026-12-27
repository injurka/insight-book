<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import {
  isNativeSyncProgressNotificationSupported,
  requestNativeSyncProgressNotificationPermission,
} from '~/00.infrastructure/platform/native-sync-progress-notification.service'
import { useAppWakeLock } from '~/01.shared/composables/use-app-wake-lock'
import { useToast } from '~/01.shared/composables/use-toast'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitCheckbox } from '~/02.kit/atoms/kit-checkbox/ui'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'
import { useBookStore } from '~/03.domain/book'
import { useNetworkStore } from '~/03.domain/network'
import { useRepos } from '~/03.domain/repositories'
import { useAuthStore } from '~/03.domain/session'
import { useBookSyncNotification } from '../../composables/use-book-sync-notification'
import { useBookSyncSections } from '../../composables/use-book-sync-sections'
import { calculateProgressPercent, formatNumber, formatPercent } from '../../lib/formatters'
import { chapterPages, estimateSync, formatSyncSize, syncChapters } from '../../lib/sync-chapters'
import { useBookSyncStore } from '../../store/book-sync.store'
import BookSyncCacheOverview from './book-sync-cache-overview.vue'
import BookSyncChapters from './book-sync-chapters.vue'

interface Props {
  bookId: number
}

const props = defineProps<Props>()
const visible = defineModel<boolean>('visible', { required: true })

const { storage } = useRepos()
const bookStore = useBookStore()
const sync = useBookSyncStore()
const networkStore = useNetworkStore()
const authStore = useAuthStore()
const router = useRouter()
const toast = useToast()
const { t, locale } = useI18n()
const { createNotificationOptions } = useBookSyncNotification()

const { syncErrorCode, syncOptions, syncProgress, syncState } = storeToRefs(sync)
const availableBytes = ref(Infinity)
const options = ref({
  cachePages: true,
  cacheOcr: false,
  analyzeSentences: false,
  analyzeWords: false,
  ttsSentences: false,
  ttsWords: false,
})

interface SetupOption {
  key: keyof typeof options.value
  icon: string
  label: string
  hidden?: boolean
  limited?: boolean
}

const selected = ref(new Set<number>())

const currentBook = computed(() =>
  bookStore.currentBookInfo?.id === props.bookId
    ? bookStore.currentBookInfo
    : bookStore.books.find(b => b.id === props.bookId))
const chapters = computed(() => currentBook.value ? syncChapters(currentBook.value) : [])
const chosen = computed(() => chapters.value.filter(chapter => selected.value.has(chapter.first)))
const estimate = computed(() => currentBook.value && estimateSync(currentBook.value, chosen.value, options.value))
const isIdle = computed(() => syncState.value === 'idle')
const isRunning = computed(() => syncState.value === 'running')
const isFinished = computed(() => syncState.value === 'finished')

const { sections } = useBookSyncSections(isFinished)

const hasError = computed(() => syncState.value === 'error')
const hasTokenLimitError = computed(() =>
  syncErrorCode.value === 'TOKEN_LIMIT_EXCEEDED')
const isAccountTokenLimitExceeded = computed(() => {
  if (hasTokenLimitError.value)
    return true

  const user = authStore.user

  if (!user || user.tokenLimit === null || user.tokenLimit === undefined)
    return false

  return (user.usedTokens ?? 0) >= user.tokenLimit
})
const canStart = computed(() => {
  const opts = options.value

  return chosen.value.length > 0 && (
    opts.cachePages
    || (currentBook.value?.type === 'manga' && opts.cacheOcr)
    || opts.ttsSentences
    || opts.ttsWords
    || (!isAccountTokenLimitExceeded.value && (opts.analyzeSentences || opts.analyzeWords))
  )
})
const overallPercent = computed(() => {
  if (isFinished.value)
    return 100

  const p = syncProgress.value

  if (p.pagesTotal <= 0)
    return 0

  return calculateProgressPercent(p.pagesDone, p.pagesTotal)
})
const cachedSummaryItems = computed(() =>
  sections.value.filter(s => s.fromCache > 0 && s.key !== 'pages'))
const syncStateIcon = computed(() => {
  if (hasTokenLimitError.value)
    return 'mdi:alert-octagon-outline'

  if (hasError.value)
    return 'mdi:alert-circle-outline'

  if (isFinished.value)
    return 'mdi:check-circle-outline'

  return 'mdi:loading'
})
const syncStateClass = computed(() => {
  if (hasTokenLimitError.value)
    return 'is-limit-error'

  if (hasError.value)
    return 'is-error'

  if (isFinished.value)
    return 'is-success'

  return 'is-running'
})
const setupOptions = computed(() => {
  const manga = currentBook.value?.type === 'manga'
  const limited = isAccountTokenLimitExceeded.value

  const items: SetupOption[] = [
    {
      key: 'cachePages',
      icon: manga ? 'mdi:image-multiple-outline' : 'mdi:file-document-multiple-outline',
      label: t(manga ? 'bookInfo.pageImages' : 'bookInfo.cachePages'),
    },
    { key: 'cacheOcr', icon: 'mdi:text-box-search-outline', label: t('manga.cacheOcr'), hidden: !manga },
    { key: 'analyzeSentences', icon: 'mdi:brain', label: t('bookInfo.deepAnalysis'), limited },
    { key: 'analyzeWords', icon: 'mdi:format-text', label: t('bookInfo.analyzeWords'), limited },
    { key: 'ttsSentences', icon: 'mdi:headphones', label: t('bookInfo.cacheTtsSentences') },
    { key: 'ttsWords', icon: 'mdi:headphones', label: t('bookInfo.cacheTtsWords') },
  ]

  return items.filter(item => !item.hidden)
})

watch(visible, (val) => {
  if (val && syncState.value !== 'running') {
    void storage.availableCacheBytes().then((bytes) => {
      availableBytes.value = bytes
    }).catch(() => {
      availableBytes.value = Infinity
    })
    const resume = syncState.value === 'error' && syncProgress.value.bookId === props.bookId
    const saved = resume && syncProgress.value.selectedPages ? new Set(syncProgress.value.selectedPages) : null
    selected.value = new Set(chapters.value.filter(ch => !saved || saved.has(ch.first)).map(ch => ch.first))

    if (resume) {
      options.value = { ...syncOptions.value }
    }
    else {
      sync.cancelSync()
      options.value = { ...syncOptions.value, cacheOcr: false }
    }

    if (isAccountTokenLimitExceeded.value) {
      options.value.analyzeSentences = false
      options.value.analyzeWords = false
    }
  }
})

function toggleOption(item: SetupOption, checked: boolean) {
  if (item.limited) {
    toast.warn(t('bookInfo.tokenLimitSetupWarning'))

    return
  }

  options.value[item.key] = checked
}
function resetToSetup() {
  sync.cancelSync()
  options.value.analyzeSentences = false
  options.value.analyzeWords = false
  options.value.cacheOcr = false
  options.value.cachePages = true
}
function goToLimits() {
  visible.value = false
  router.push('/limits')
}
async function start(retry = false) {
  if (networkStore.effectiveOffline) {
    toast.warn(t('network.needOnline'))

    return
  }

  const progress = syncProgress.value
  const selectedPages = retry
    ? progress.selectedPages
    : chosen.value.length < chapters.value.length ? chapterPages(chosen.value) : undefined
  const retryPages = retry
    ? [...progress.missing, ...progress.unrecognized, ...progress.analysisFailed, ...progress.audioFailed]
    : undefined
  const notificationPermissionGranted = await requestNativeSyncProgressNotificationPermission()

  if (isNativeSyncProgressNotificationSupported && !notificationPermissionGranted)
    toast.warn(t('bookInfo.syncNotificationPermissionDenied'))

  sync.startWholeBookSync(props.bookId, { ...options.value, selectedPages, retryPages }, notificationPermissionGranted
    ? createNotificationOptions(currentBook.value?.title, options.value)
    : undefined)
}
function cancel() {
  sync.cancelSync()
}
function close() {
  if (isRunning.value)
    return

  visible.value = false
}

useAppWakeLock(isRunning)
</script>

<template>
  <KitDialog
    v-model:visible="visible"
    :title="t('bookInfo.cacheAnalysis')"
    icon="mdi:cloud-download-outline"
    :persistent="isRunning"
    :max-width="500"
  >
    <div v-if="isIdle" class="sync-setup">
      <div v-if="isAccountTokenLimitExceeded" class="token-limit-setup-alert">
        <Icon icon="mdi:alert-octagon-outline" class="alert-icon" />
        <div class="alert-content">
          <span class="alert-title">{{ t('bookInfo.tokenLimitTitle') }}</span>
          <span class="alert-desc">{{ t('bookInfo.tokenLimitSetupWarning') }}</span>
        </div>
        <KitBtn
          size="sm"
          variant="text"
          color="primary"
          class="alert-action"
          @click="goToLimits"
        >
          {{ t('bookInfo.viewLimits') }}
        </KitBtn>
      </div>

      <BookSyncChapters v-if="chapters.length > 1" v-model="selected" :chapters="chapters" />

      <div class="sync-options">
        <KitCheckbox
          v-for="item in setupOptions"
          :key="item.key"
          class="sync-option"
          :label="item.label"
          :model-value="options[item.key] && !item.limited"
          :aria-disabled="item.limited"
          @update:model-value="toggleOption(item, $event)"
        >
          <template #label>
            <Icon :icon="item.icon" class="option-icon" />
            <span>{{ item.label }}</span>
          </template>
        </KitCheckbox>
      </div>
    </div>

    <div v-else class="sync-progress-view">
      <div class="progress-status-header" :class="syncStateClass">
        <Icon :icon="syncStateIcon" class="status-icon" :class="{ 'spin-animation': isRunning }" />
        <div class="task-block">
          <p class="current-task">
            {{ syncProgress.currentTask }}
          </p>
          <div v-if="!hasError" class="overall-progress">
            <span class="overall-label">
              {{ t('bookInfo.pagesProgress') }}:
              {{ formatNumber(syncProgress.pagesDone) }} / {{ formatNumber(syncProgress.pagesTotal) }}
              · {{ formatPercent(overallPercent, locale) }}%
            </span>
            <div class="progress-bar overall-bar">
              <div
                class="progress-fill"
                :class="{ 'has-progress': overallPercent > 0 }"
                :style="{ width: `${overallPercent}%` }"
              />
            </div>
          </div>
        </div>
      </div>

      <div v-if="hasTokenLimitError" class="token-limit-banner">
        <div class="banner-header">
          <Icon icon="mdi:alert-octagon-outline" class="banner-icon" />
          <div class="banner-title-group">
            <span class="banner-title">{{ t('bookInfo.tokenLimitTitle') }}</span>
            <span class="banner-desc">{{ t('bookInfo.tokenLimitSyncError') }}</span>
          </div>
        </div>
        <div class="banner-actions">
          <KitBtn size="sm" variant="tonal" @click="resetToSetup">
            <Icon icon="mdi:cog-outline" />
            {{ t('bookInfo.changeSyncOptions') }}
          </KitBtn>
          <KitBtn
            size="sm"
            variant="outlined"
            color="primary"
            @click="goToLimits"
          >
            <Icon icon="mdi:lightning-bolt" />
            {{ t('bookInfo.viewLimits') }}
          </KitBtn>
        </div>
      </div>

      <BookSyncCacheOverview
        :book="currentBook"
        :preloaded-count="syncProgress.totalPreloadedCache"
        :tts-from-cache="syncProgress.ttsFromCache"
      />

      <div class="progress-section-header">
        <Icon icon="mdi:progress-clock" class="header-icon" />
        <span>{{ t('bookInfo.syncDataProgress') }}</span>
      </div>

      <div class="progress-bars-container">
        <div
          v-for="section in sections"
          :key="section.key"
          class="progress-section"
          :class="`is-${section.status}`"
        >
          <div class="progress-info">
            <div class="label-group">
              <span v-if="section.fromCache > 0" class="cache-badge">
                <Icon icon="mdi:database-check-outline" />
                {{ t('bookInfo.fromCache') }}: {{ formatNumber(section.fromCache) }}
              </span>
              <span class="label">
                <Icon :icon="section.icon" />
                <span class="label-text">{{ section.label }}</span>
              </span>
            </div>
            <span class="value">
              <template v-if="section.key === 'pages'">
                <b>{{ formatNumber(section.done) }}</b> / {{ formatNumber(section.total) }}
                <span class="percent">· {{ formatPercent(section.precisePercent, locale) }}%</span>
              </template>
              <template v-else-if="isFinished || hasError">
                <template v-if="section.total > 0">
                  <b>{{ formatNumber(section.done) }}</b> / {{ formatNumber(section.total) }}
                </template>
                <template v-else>
                  <b>{{ formatNumber(section.done) }}</b>
                </template>
                <span class="percent">· {{ formatPercent(section.precisePercent, locale) }}%</span>
              </template>
              <template v-else-if="section.estimatedTotal">
                <b>{{ formatNumber(section.done) }}</b> / ~{{ formatNumber(section.estimatedTotal) }}
                <span class="percent">· {{ formatPercent(section.precisePercent, locale) }}%</span>
              </template>
              <template v-else>
                <b>{{ formatNumber(section.done) }}</b>
                <span v-if="section.precisePercent > 0" class="percent">· {{ formatPercent(section.precisePercent, locale) }}%</span>
              </template>
              <Icon
                v-if="section.status === 'done'"
                icon="mdi:check-circle"
                class="section-status done-icon"
              />
            </span>
          </div>
          <div class="progress-bar">
            <div
              class="progress-fill"
              :class="[section.fillClass, { 'has-progress': section.precisePercent > 0 }]"
              :style="{ width: `${section.precisePercent}%` }"
            />
          </div>
        </div>
      </div>

      <div v-if="isFinished && cachedSummaryItems.length > 0" class="sync-summary">
        <Icon icon="mdi:database-check-outline" class="summary-icon" />
        <div class="summary-text">
          <span>{{ t('bookInfo.cacheSummaryHint') }}</span>
          <div class="summary-items">
            <span v-for="item in cachedSummaryItems" :key="item.key" class="summary-item">
              {{ item.label }}: <b>{{ item.fromCache }}</b>
            </span>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <div v-if="isIdle" class="setup-footer">
        <div v-if="estimate" class="sync-estimate" aria-live="polite">
          <div class="estimate-values">
            <div>
              {{ t('bookInfo.pages') }}
              <strong>{{ estimate.pages }}</strong>
            </div>
            <div>
              {{ t('bookInfo.estimateSize') }}
              <strong>{{ formatSyncSize(estimate.bytes, locale) }}</strong>
            </div>
            <div>
              {{ t('bookInfo.estimateTokens') }}
              <strong>{{ estimate.tokens.toLocaleString(locale) }}</strong>
            </div>
          </div>
          <p v-if="estimate.bytes > availableBytes" class="space-warning" role="alert">
            {{ t('bookInfo.spaceWarning', { size: formatSyncSize(availableBytes, locale) }) }}
          </p>
          <div class="estimate-note">
            <span :class="{ hidden: !estimate.pages }">{{ t('bookInfo.estimateHint') }}</span>
            <span v-if="!estimate.pages">{{ t('bookInfo.pickChapter') }}</span>
          </div>
        </div>
        <div class="setup-actions">
          <KitBtn variant="tonal" @click="close">
            {{ t('dictionary.cancel') }}
          </KitBtn>
          <KitBtn color="primary" :disabled="!canStart" @click="start()">
            {{ t('dictionary.start') }}
          </KitBtn>
        </div>
      </div>

      <template v-else-if="isRunning">
        <KitBtn
          color="error"
          variant="outlined"
          @click="cancel"
        >
          {{ t('bookInfo.stop') }}
        </KitBtn>
      </template>

      <template v-else>
        <KitBtn v-if="hasError && !hasTokenLimitError" variant="text" @click="resetToSetup">
          {{ t('bookInfo.changeSyncOptions') }}
        </KitBtn>
        <KitBtn v-if="syncErrorCode === 'PARTIAL_SYNC'" variant="tonal" @click="start(true)">
          {{ t('manga.retryMissing') }}
        </KitBtn>
        <KitBtn color="primary" @click="close">
          {{ t('dictWord.close') }}
        </KitBtn>
      </template>
    </template>
  </KitDialog>
</template>

<style lang="scss" scoped>
.setup-footer {
  display: grid;
  width: 100%;
  gap: 12px;
}

.space-warning {
  color: var(--color-warning, #c47418);
  margin: 0;
}

.sync-estimate {
  display: grid;
  gap: 8px;
  color: var(--fg-secondary-color);
  font-size: 0.78rem;
  container-type: inline-size;
}

.estimate-values {
  display: grid;
  grid-template-columns: 0.85fr 1fr 1.15fr;
  text-align: center;
  font-variant-numeric: tabular-nums;

  > div + div {
    border-left: 1px solid var(--border-secondary-color);
  }

  strong {
    display: block;
    margin-top: 3px;
    color: var(--fg-primary-color);
    font-size: clamp(0.75rem, 3.8cqi, 0.95rem);
    white-space: nowrap;
  }
}

.estimate-note {
  display: grid;
  text-align: center;
  line-height: 1.4;

  span {
    grid-area: 1 / 1;
  }

  .hidden {
    visibility: hidden;
  }
}

.setup-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.sync-setup {
  display: flex;
  flex-direction: column;
  gap: 14px;

  .token-limit-setup-alert {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    background: color-mix(in srgb, var(--fg-warning-color) 8%, var(--bg-secondary-color));
    border: 1px solid color-mix(in srgb, var(--fg-warning-color) 35%, transparent);
    border-radius: 10px;
    padding: 10px 12px;

    .alert-icon {
      font-size: 1.3rem;
      color: var(--fg-warning-color);
      flex-shrink: 0;
      margin-top: 1px;
    }

    .alert-content {
      display: flex;
      flex-direction: column;
      gap: 2px;
      flex: 1;
      min-width: 0;

      .alert-title {
        font-size: 0.85rem;
        font-weight: 600;
        color: var(--fg-primary-color);
      }

      .alert-desc {
        font-size: 0.78rem;
        color: var(--fg-secondary-color);
        line-height: 1.3;
      }
    }

    .alert-action {
      flex-shrink: 0;
      align-self: center;
      font-size: 0.8rem;
    }
  }

  .sync-options {
    display: grid;
    padding: 4px;
    border-radius: 12px;
    background: var(--bg-secondary-color);
  }

  .sync-option {
    min-height: 44px;

    @media (max-height: 680px) {
      min-height: 41px;
    }

    padding: 8px 10px;
    gap: 12px;
    font-size: 0.92rem;

    &:hover {
      background: var(--bg-hover-color);
    }

    &[aria-disabled='true'] {
      opacity: 0.6;
      cursor: not-allowed;
    }

    :deep(.checkbox-box) {
      order: 1;
      margin-left: auto;
    }

    .option-icon {
      flex: none;
      width: 20px;
      height: 20px;
      color: var(--fg-secondary-color);
    }

    &[aria-checked='true'] .option-icon {
      color: var(--fg-accent-color);
    }
  }
}

.sync-progress-view {
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding: 16px 0;

  .progress-status-header {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 12px;

    .status-icon {
      font-size: 3rem;
      color: var(--fg-accent-color);

      &.spin-animation {
        animation: spin 1.5s linear infinite;
      }
    }

    &.is-success .status-icon {
      color: var(--fg-success-color);
    }

    &.is-error .status-icon {
      color: var(--fg-error-color);
    }

    &.is-limit-error .status-icon {
      color: var(--fg-warning-color);
    }

    .task-block {
      display: flex;
      flex-direction: column;
      gap: 10px;
      width: 100%;
    }

    .current-task {
      margin: 0;
      font-size: 1.1rem;
      font-weight: 600;
      color: var(--fg-primary-color);
      font-variant-numeric: tabular-nums;
    }

    .overall-progress {
      display: flex;
      flex-direction: column;
      gap: 6px;

      .overall-label {
        font-size: 0.85rem;
        font-weight: 600;
        color: var(--fg-secondary-color);
        font-variant-numeric: tabular-nums;
      }

      .overall-bar {
        height: 6px;
      }
    }
  }

  .token-limit-banner {
    display: flex;
    flex-direction: column;
    gap: 12px;
    background: color-mix(in srgb, var(--fg-warning-color) 10%, var(--bg-secondary-color));
    border: 1px solid color-mix(in srgb, var(--fg-warning-color) 40%, transparent);
    border-radius: 12px;
    padding: 14px 16px;

    .banner-header {
      display: flex;
      align-items: flex-start;
      gap: 12px;

      .banner-icon {
        font-size: 1.8rem;
        color: var(--fg-warning-color);
        flex-shrink: 0;
        margin-top: 2px;
      }

      .banner-title-group {
        display: flex;
        flex-direction: column;
        gap: 4px;

        .banner-title {
          font-size: 0.95rem;
          font-weight: 600;
          color: var(--fg-primary-color);
        }

        .banner-desc {
          font-size: 0.84rem;
          color: var(--fg-secondary-color);
          line-height: 1.4;
        }
      }
    }

    .banner-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      padding-left: 40px;

      @include media-down(sm) {
        padding-left: 0;
      }
    }
  }

  .progress-section-header {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 4px;
    margin-bottom: -6px;
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--fg-secondary-color);

    .header-icon {
      font-size: 0.95rem;
    }
  }

  .progress-bars-container {
    display: flex;
    flex-direction: column;
    gap: 20px;
    background: var(--bg-secondary-color);
    padding: 20px;
    border-radius: 12px;
    border: 1px solid var(--border-secondary-color);
  }

  .progress-section {
    transition: opacity 0.3s ease;

    &.is-pending {
      opacity: 0.45;
    }

    &.is-active {
      .progress-fill {
        animation: progress-stripes 1s linear infinite;
        background-image: linear-gradient(
          45deg,
          rgba(255, 255, 255, 0.18) 25%,
          transparent 25%,
          transparent 50%,
          rgba(255, 255, 255, 0.18) 50%,
          rgba(255, 255, 255, 0.18) 75%,
          transparent 75%,
          transparent
        );
        background-size: 14px 14px;
      }
    }

    &.is-done {
      .progress-info .label {
        color: var(--fg-success-color);
      }

      .progress-fill {
        background-color: var(--fg-success-color);
      }
    }

    .progress-info {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      margin-bottom: 8px;
      font-size: 0.95rem;
      font-weight: 500;
      gap: 8px;
      min-width: 0;

      .label-group {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 4px;
        min-width: 0;
        flex: 1;

        .label {
          display: flex;
          align-items: center;
          gap: 6px;
          color: var(--fg-primary-color);
          min-width: 0;

          svg {
            color: var(--fg-secondary-color);
            font-size: 1.1rem;
            flex-shrink: 0;
          }

          .label-text {
            overflow: hidden;
            text-overflow: ellipsis;
          }
        }

        .cache-badge {
          display: inline-flex;
          align-items: center;
          gap: 3px;
          padding: 1px 7px;
          border-radius: 999px;
          font-size: 0.72rem;
          font-weight: 600;
          color: var(--fg-success-color);
          background: rgba(var(--bg-accent-color-rgb, 201, 117, 222), 0.08);
          border: 1px solid color-mix(in srgb, var(--fg-success-color) 35%, transparent);
          white-space: nowrap;
          flex-shrink: 0;

          svg {
            font-size: 0.85rem;
            color: var(--fg-success-color);
          }
        }
      }

      .value {
        display: flex;
        align-items: center;
        gap: 6px;
        color: var(--fg-secondary-color);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        font-size: 0.88rem;
        flex-shrink: 0;
        margin-left: auto;
        align-self: flex-end;

        .percent {
          font-size: 0.82rem;
        }

        .section-status {
          font-size: 1.1rem;

          &.done-icon {
            color: var(--fg-success-color);
          }
        }
      }
    }

    .progress-bar {
      height: 8px;
      background-color: var(--bg-tertiary-color);
      border-radius: 4px;
      overflow: hidden;

      .progress-fill {
        height: 100%;
        border-radius: 4px;
        transition: width 0.3s ease;

        &.pages-fill {
          background-color: var(--fg-accent-color);
        }

        &.sentences-fill {
          background-color: var(--fg-accent-color);
        }

        &.words-fill {
          background-color: var(--fg-accent-color);
        }

        &.tts-fill {
          background-color: var(--fg-info-color);
        }
      }
    }
  }

  .sync-summary {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    background: rgba(var(--bg-accent-color-rgb, 201, 117, 222), 0.08);
    border: 1px solid color-mix(in srgb, var(--fg-success-color) 30%, transparent);
    border-radius: 12px;
    padding: 14px 16px;

    .summary-icon {
      font-size: 1.6rem;
      color: var(--fg-success-color);
      flex-shrink: 0;
    }

    .summary-text {
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-size: 0.9rem;
      color: var(--fg-primary-color);

      .summary-items {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;

        .summary-item {
          font-size: 0.85rem;
          color: var(--fg-secondary-color);
          background: var(--bg-tertiary-color);
          border-radius: 8px;
          padding: 3px 10px;

          b {
            color: var(--fg-success-color);
            font-variant-numeric: tabular-nums;
          }
        }
      }
    }
  }
}

@keyframes progress-stripes {
  from {
    background-position: 0 0;
  }
  to {
    background-position: 14px 0;
  }
}

@keyframes spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.fade-enter-active,
.fade-leave-active {
  transition:
    opacity 0.3s,
    transform 0.3s;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
  transform: translateY(-5px);
}
</style>
