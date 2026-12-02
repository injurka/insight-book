<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { useI18n } from 'vue-i18n'

export interface AnalyzerUsageContext {
  whenToUse: string
  formalityScore: number
  formalityLabel: string
  emotionalNuance: string
  culturalNote?: string
  typicalContexts: string[]
}

export interface Props {
  usageContext: AnalyzerUsageContext
  i18nPrefix: string
}

const props = defineProps<Props>()

const { t } = useI18n()

const formalitySteps = [1, 2, 3, 4, 5]
</script>

<template>
  <section class="usage-card">
    <header class="section-header">
      <div class="header-icon-box">
        <Icon icon="mdi:book-open-variant-outline" />
      </div>
      <div class="header-titles">
        <h3 class="section-title">
          {{ t(`${props.i18nPrefix}.usageSectionTitle`) }}
        </h3>
        <p class="section-subtitle">
          {{ t(`${props.i18nPrefix}.usageSectionSubtitle`) }}
        </p>
      </div>
    </header>

    <div class="usage-grid">
      <div class="usage-panel">
        <span class="panel-kicker">{{ t(`${props.i18nPrefix}.whenToUseLabel`) }}</span>
        <p class="panel-text">
          {{ props.usageContext.whenToUse }}
        </p>
      </div>

      <div class="usage-panel">
        <div class="formality-row">
          <span class="panel-kicker">{{ t(`${props.i18nPrefix}.formalityLabel`) }}</span>
          <span class="formality-badge">{{ props.usageContext.formalityLabel }} ({{ props.usageContext.formalityScore }}/5)</span>
        </div>

        <div class="formality-meter" aria-hidden="true">
          <span
            v-for="step in formalitySteps"
            :key="step"
            class="meter-bar"
            :class="{ filled: step <= props.usageContext.formalityScore }"
          />
        </div>

        <div class="nuance-sub">
          <span class="panel-kicker">{{ t(`${props.i18nPrefix}.emotionalNuanceLabel`) }}</span>
          <p class="panel-text">
            {{ props.usageContext.emotionalNuance }}
          </p>
        </div>
      </div>
    </div>

    <div v-if="props.usageContext.culturalNote" class="cultural-note-banner">
      <div class="cn-title">
        <Icon icon="mdi:lightbulb-on-outline" />
        <span>{{ t(`${props.i18nPrefix}.culturalNoteLabel`) }}</span>
      </div>
      <p>{{ props.usageContext.culturalNote }}</p>
    </div>

    <div v-if="props.usageContext.typicalContexts.length > 0" class="situations-row">
      <span class="panel-kicker">{{ t(`${props.i18nPrefix}.typicalContextsLabel`) }}:</span>
      <div class="situations-chips">
        <span
          v-for="(ctx, idx) in props.usageContext.typicalContexts"
          :key="`${ctx}_${idx}`"
          class="situation-chip"
        >
          <Icon icon="mdi:tag-outline" />
          <span>{{ ctx }}</span>
        </span>
      </div>
    </div>
  </section>
</template>

<style lang="scss" scoped>
.usage-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 22px;
  border-radius: 22px;
  background: var(--bg-secondary-color);
  border: 1px solid var(--border-secondary-color);

  @media (max-width: 639.98px) {
    padding: 0;
    border-radius: 0;
    background: transparent;
    border: none;
    gap: 10px;
  }
}

.section-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;

  @media (max-width: 639.98px) {
    gap: 9px;
  }

  .header-icon-box {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 42px;
    height: 42px;
    border-radius: 12px;
    background: rgba(16, 185, 129, 0.14);
    color: #10b981;
    font-size: 1.35rem;
    flex-shrink: 0;

    @media (max-width: 639.98px) {
      width: 32px;
      height: 32px;
      border-radius: 9px;
      font-size: 1.1rem;
    }
  }

  .section-title {
    margin: 0 0 2px;
    font-size: 1.12rem;
    font-weight: 800;
    color: var(--fg-primary-color);

    @media (max-width: 639.98px) {
      font-size: 0.98rem;
    }
  }

  .section-subtitle {
    margin: 0;
    font-size: 0.82rem;
    color: var(--fg-secondary-color);

    @media (max-width: 639.98px) {
      font-size: 0.74rem;
    }
  }
}

.usage-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;

  @media (max-width: 959.98px) {
    grid-template-columns: 1fr;
  }

  @media (max-width: 639.98px) {
    gap: 10px;
  }
}

.usage-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border-radius: 15px;
  background: var(--bg-primary-color);
  border: 1px solid var(--border-secondary-color);

  @media (max-width: 639.98px) {
    padding: 11px 12px;
    gap: 8px;
    border-radius: 13px;
    background: var(--bg-secondary-color);
  }
}

.panel-kicker {
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--fg-secondary-color);
}

.panel-text {
  margin: 0;
  font-size: 0.88rem;
  line-height: 1.5;
  color: var(--fg-primary-color);
}

.formality-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.formality-badge {
  font-size: 0.78rem;
  font-weight: 700;
  color: var(--fg-accent-color);
}

.formality-meter {
  --formality-gap: 6px;

  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: var(--formality-gap);

  .meter-bar {
    height: 7px;
    border-radius: 999px;
    background-color: var(--bg-tertiary-color);

    &.filled {
      background-image: linear-gradient(90deg, #22c55e, #eab308, #ef4444);
      background-size: calc(500% + 4 * var(--formality-gap)) 100%;
      background-repeat: no-repeat;
    }

    &:nth-child(2) {
      background-position: 25% 0;
    }

    &:nth-child(3) {
      background-position: 50% 0;
    }

    &:nth-child(4) {
      background-position: 75% 0;
    }

    &:nth-child(5) {
      background-position: 100% 0;
    }
  }
}

.nuance-sub {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 4px;
}

.cultural-note-banner {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 14px 16px;
  border-radius: 15px;
  background: rgba(245, 158, 11, 0.08);
  border: 1px solid rgba(245, 158, 11, 0.28);

  .cn-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.78rem;
    font-weight: 800;
    color: #d97706;
  }

  p {
    margin: 0;
    font-size: 0.86rem;
    line-height: 1.5;
    color: var(--fg-primary-color);
  }
}

.situations-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.situations-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.situation-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 11px;
  border-radius: 999px;
  background: var(--bg-primary-color);
  border: 1px solid var(--border-secondary-color);
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--fg-primary-color);
}
</style>
