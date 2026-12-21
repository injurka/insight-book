<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { tokenActions } from '@injurka/insight-book-contracts'
import { useI18n } from 'vue-i18n'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { KitSkeleton } from '~/02.kit/atoms/kit-skeleton/ui'
import { KitViewSwitcher } from '~/02.kit/molecules/kit-view-switcher/ui'
import { useTokenStats } from '../../composables/use-token-stats'
import { formatCurrency, formatDurationSeconds, formatNumber } from '../../lib/formatters'

const { t } = useI18n()
const settingsStore = useGlobalSettingsStore()
const {
  isTokensLoading,
  totalTokens,
  totalCost,
  tokensByAction,
  selectedPeriod,
} = useTokenStats()

const knownActions = new Set<string>(tokenActions)
const periodOptions = [
  { id: 'today', label: 'Сегодня', icon: 'mdi:calendar-today' },
  { id: 'week', label: 'Неделя', icon: 'mdi:calendar-week' },
  { id: 'all', label: 'Все время', icon: 'mdi:infinity' },
]
</script>

<template>
  <div class="header-row">
    <h2 class="section-title">
      {{ t('settings.tokenUsageTitle') }}
    </h2>
    <KitViewSwitcher v-model="selectedPeriod" :items="periodOptions" />
  </div>

  <div
    class="settings-card tokens-card"
    :class="{ 'is-loading': isTokensLoading }"
    :aria-busy="isTokensLoading"
  >
    <div
      v-if="isTokensLoading && totalTokens.input === 0 && totalTokens.output === 0"
      class="tokens-skeleton"
      aria-hidden="true"
    >
      <div class="tokens-summary-skeleton">
        <div v-for="i in 3" :key="`summary-${i}`" class="token-stat-skeleton">
          <KitSkeleton width="96px" height="14px" />
          <KitSkeleton width="112px" height="38px" />
        </div>
      </div>

      <div class="divider" />

      <div class="models-tokens-skeleton">
        <div v-for="i in 3" :key="`action-${i}`" class="model-row-skeleton">
          <KitSkeleton width="152px" height="18px" />
          <div class="model-stats-skeleton">
            <KitSkeleton width="68px" height="16px" />
            <KitSkeleton width="68px" height="16px" />
            <KitSkeleton width="56px" height="16px" />
          </div>
        </div>
      </div>
    </div>

    <template v-else-if="totalTokens.input > 0 || totalTokens.output > 0">
      <div class="total-tokens">
        <div class="stat-item">
          <span class="label">{{ t('settings.inputTokens') }}</span>
          <span class="value text-accent">{{ formatNumber(totalTokens.input, settingsStore.appLanguage) }}</span>
        </div>
        <div class="stat-item">
          <span class="label">{{ t('settings.outputTokens') }}</span>
          <span class="value">{{ formatNumber(totalTokens.output, settingsStore.appLanguage) }}</span>
        </div>
        <div v-if="totalCost" class="stat-item">
          <span class="label">{{ t('settings.totalCost') }}</span>
          <span class="value text-success">{{ formatCurrency(totalCost) }}</span>
        </div>
      </div>

      <div class="divider" />

      <div class="models-tokens-list">
        <div v-for="act in tokensByAction" :key="act.action" class="model-row-wrapper">
          <div class="model-row">
            <div class="model-name">
              <Icon icon="mdi:flash-outline" class="bot-icon" />
              <span :title="act.action">{{ knownActions.has(act.action) ? t(`settings.actions.${act.action}`) : t('settings.otherAiAction') }}</span>
            </div>
            <div class="model-stats">
              <span
                v-if="act.audioOutputSeconds && act.audioOutputSeconds > 0"
                class="m-audio-badge"
                :title="t('settings.audioGeneratedDuration')"
              >
                <Icon icon="mdi:volume-high" class="audio-badge-icon" />
                {{ formatDurationSeconds(act.audioOutputSeconds, settingsStore.appLanguage) }}
              </span>
              <span
                v-else-if="act.audioInputSeconds && act.audioInputSeconds > 0"
                class="m-audio-badge"
                :title="t('settings.audioRecordedDuration')"
              >
                <Icon icon="mdi:microphone" class="audio-badge-icon" />
                {{ formatDurationSeconds(act.audioInputSeconds, settingsStore.appLanguage) }}
              </span>
              <span class="m-in" :title="t('settings.inputTokens')">
                <Icon icon="mdi:arrow-down" class="token-icon" /> {{ formatNumber(act.input, settingsStore.appLanguage) }}
              </span>
              <span class="m-out" :title="t('settings.outputTokens')">
                <Icon icon="mdi:arrow-up" class="token-icon" /> {{ formatNumber(act.output, settingsStore.appLanguage) }}
              </span>
              <span v-if="act.cost" class="m-cost" :title="t('settings.totalCost')">
                ~{{ formatCurrency(act.cost) }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </template>
    <div v-else class="empty-state">
      <Icon icon="mdi:database-off-outline" class="empty-icon" />
      <p>{{ t('settings.tokensNoData') }}</p>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 32px;
  margin-bottom: 16px;
  gap: 16px;

  @include media-down(sm) {
    flex-direction: column;
    align-items: stretch;
  }
}

.section-title {
  margin: 0;
  font-size: 1.4rem;
}

.settings-card {
  background: var(--bg-secondary-color);
  padding: 12px;
  border-radius: 12px;
  border: 1px solid var(--border-secondary-color);
  margin-bottom: 16px;
  transition: opacity 0.2s ease;

  &.is-loading {
    opacity: 0.6;
    pointer-events: none;
  }
}

.tokens-card {
  display: flex;
  flex-direction: column;
  gap: 24px;

  .tokens-skeleton {
    display: flex;
    flex-direction: column;
    gap: 24px;
  }

  .tokens-summary-skeleton {
    display: flex;
    flex-wrap: wrap;
    gap: 48px;
    padding: 12px 12px 0;

    @include media-down(sm) {
      gap: 24px;
    }
  }

  .token-stat-skeleton {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .models-tokens-skeleton {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .model-row-skeleton {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 44px;
    padding: 12px 16px;
    background: var(--bg-tertiary-color);
    border: 1px solid var(--border-secondary-color);
    border-radius: 8px;

    @include media-down(md) {
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
    }
  }

  .model-stats-skeleton {
    display: flex;
    gap: 16px;

    @include media-down(sm) {
      margin-left: 28px;
      gap: 12px;
      flex-wrap: wrap;
    }
  }

  .total-tokens {
    display: flex;
    flex-wrap: wrap;
    gap: 48px;
    padding: 12px 12px 0 12px;

    @include media-down(sm) {
      gap: 24px;
    }
  }
  .divider {
    height: 1px;
    background: var(--border-secondary-color);
  }
  .models-tokens-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .model-row-wrapper {
    display: flex;
    flex-direction: column;
    background: var(--bg-tertiary-color);
    border-radius: 8px;
    border: 1px solid var(--border-secondary-color);
    overflow: hidden;
    .model-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 12px 16px;
      @include media-down(md) {
        flex-direction: column;
        align-items: flex-start;
        gap: 8px;
      }
      .model-name {
        display: flex;
        align-items: center;
        gap: 8px;
        font-weight: 500;
        color: var(--fg-primary-color);
        .bot-icon {
          font-size: 1.2rem;
          color: var(--fg-accent-color);
        }
      }
      .model-stats {
        display: flex;
        gap: 16px;
        font-size: 0.9rem;
        font-variant-numeric: tabular-nums;
        font-weight: 500;
        @include media-down(sm) {
          margin-left: 28px;
          gap: 12px;
          flex-wrap: wrap;
        }
        .token-icon {
          font-size: 1rem;
          margin-right: 2px;
        }
        .m-audio-badge {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 2px 8px;
          border-radius: 6px;
          background: var(--bg-secondary-color);
          border: 1px solid var(--border-secondary-color);
          color: var(--fg-accent-color);
          font-size: 0.8rem;
          font-weight: 600;

          .audio-badge-icon {
            font-size: 0.95rem;
          }
        }
        .m-in {
          color: var(--fg-accent-color);
          display: flex;
          align-items: center;
        }
        .m-out {
          color: var(--fg-secondary-color);
          display: flex;
          align-items: center;
        }
        .m-cost {
          color: var(--fg-success-color);
          display: flex;
          align-items: center;
          margin-left: 8px;
          @include media-down(sm) {
            margin-left: 0;
          }
        }
      }
    }
  }
}
.stat-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  .label {
    font-size: 0.9rem;
    color: var(--fg-secondary-color);
    text-transform: uppercase;
    font-weight: 600;
    letter-spacing: 0.5px;
  }
  .value {
    font-size: 2rem;
    font-weight: 600;
    display: inline-flex;
    &.text-accent {
      color: var(--fg-accent-color);
    }
    &.text-success {
      color: var(--fg-success-color);
    }
  }
}
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 60px;
  color: var(--fg-secondary-color);
  border: 1px dashed var(--border-primary-color);
  border-radius: 16px;
  background-color: var(--bg-secondary-color);
  .empty-icon {
    font-size: 3rem;
    opacity: 0.5;
  }
  p {
    margin: 0;
    font-size: 1.1rem;
  }
}
</style>
