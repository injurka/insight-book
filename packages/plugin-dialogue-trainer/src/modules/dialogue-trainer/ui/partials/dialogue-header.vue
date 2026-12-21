<script setup lang="ts">
import type { DialogueSettings } from '../../../../shared/types/dialogue'
import { Icon } from '@iconify/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { KitBtn, KitDropdown, KitSlider } from '~/02.kit'
import {
  DIFFICULTY_OPTIONS,
  STYLE_OPTIONS,
  SUPPORTED_PRACTICE_LANGUAGES,
} from '../../../../shared/constants/presets'

interface Props {
  settings: DialogueSettings
  hasMessages: boolean
  volume?: number
  speed?: number
}

const props = withDefaults(defineProps<Props>(), {
  volume: 1,
  speed: 1,
})
const emit = defineEmits<{
  (e: 'openSettings'): void
  (e: 'openHistory'): void
  (e: 'newDialogue'): void
  (e: 'deleteDialogue'): void
  (e: 'update:volume', val: number): void
  (e: 'update:speed', val: number): void
  (e: 'toggleAutoExpandTranslations'): void
  (e: 'toggleAutoExpandTranscriptions'): void
}>()

const { t } = useI18n()
const router = useRouter()

let lastNonZeroVolume = props.volume || 1

const targetLanguageName = computed(() => {
  const found = SUPPORTED_PRACTICE_LANGUAGES.find(l => l.code === props.settings.targetLanguage)

  return found ? t(found.nameKey, found.fallbackName) : props.settings.targetLanguage.toUpperCase()
})
const difficultyName = computed(() => {
  const found = DIFFICULTY_OPTIONS.find(d => d.value === props.settings.difficulty)

  return found ? t(found.labelKey, found.fallbackLabel) : props.settings.difficulty
})
const styleName = computed(() => {
  const found = STYLE_OPTIONS.find(s => s.value === props.settings.style)

  return found ? t(found.labelKey, found.fallbackLabel) : props.settings.style
})
const volumePercent = computed(() => Math.round((props.volume ?? 1) * 100))
const volumeIcon = computed(() => {
  if (volumePercent.value === 0) {
    return 'mdi:volume-off'
  }

  if (volumePercent.value < 50) {
    return 'mdi:volume-medium'
  }

  return 'mdi:volume-high'
})
const speedValue = computed(() => Number((props.speed ?? 1).toFixed(2)))
const speedLabel = computed(() => `${Number(speedValue.value.toFixed(2))}x`)
function toggleMute() {
  if (volumePercent.value > 0) {
    lastNonZeroVolume = props.volume || 1
    emit('update:volume', 0)
  }
  else {
    emit('update:volume', lastNonZeroVolume > 0 ? lastNonZeroVolume : 1)
  }
}
function onVolumeInput(value: number) {
  const val = value / 100

  if (val > 0) {
    lastNonZeroVolume = val
  }

  emit('update:volume', val)
}
function resetSpeed() {
  emit('update:speed', 1)
}
</script>

<template>
  <header class="dialogue-header">
    <div class="header-left">
      <KitBtn
        icon="mdi:arrow-left"
        variant="text"
        :aria-label="t('plugins.dialogue-trainer.cancel')"
        class="back-btn"
        @click="router.back()"
      />

      <div class="header-titles">
        <h1 class="header-title">
          <Icon icon="mdi:account-voice" class="title-icon" />
          <span class="title-text">{{ t('plugins.dialogue-trainer.pageTitle') }}</span>
        </h1>

        <!-- Mobile & Compact Subtitle (Clickable parameters) -->
        <button type="button" class="header-subtitle-row" @click="emit('openSettings')">
          <span class="sub-badge">{{ targetLanguageName }}</span>
          <span class="sub-sep">·</span>
          <span class="sub-topic">{{ settings.topic || difficultyName }}</span>
        </button>
      </div>
    </div>

    <!-- Active Settings Tags (Desktop >= 900px) -->
    <div class="header-center">
      <button type="button" class="param-tags" @click="emit('openSettings')">
        <span class="param-tag">
          <Icon icon="mdi:translate" />
          {{ targetLanguageName }}
        </span>
        <span class="param-tag">
          <Icon icon="mdi:speedometer" />
          {{ difficultyName }}
        </span>
        <span class="param-tag">
          <Icon icon="mdi:emoticon-outline" />
          {{ styleName }}
        </span>
      </button>
    </div>

    <!-- Header Actions (Compact Three-dots Popover Menu) -->
    <div class="header-right">
      <KitDropdown placement="bottom-end" width="300px">
        <template #activator="{ props: activatorProps }">
          <KitBtn
            icon="mdi:dots-vertical"
            variant="text"
            size="sm"
            class="header-more-btn"
            :class="{ 'is-active-btn': activatorProps?.isOpen }"
            :aria-label="t('plugins.dialogue-trainer.actions', 'Действия')"
          />
        </template>

        <div class="header-menu-list">
          <KitBtn
            size="sm"
            variant="subtle"
            class="header-menu-item"
            @click="emit('newDialogue')"
          >
            <Icon icon="mdi:plus" class="item-icon new-icon" />
            <span class="item-label">{{ t('plugins.dialogue-trainer.newDialogue') }}</span>
          </KitBtn>

          <KitBtn
            size="sm"
            variant="subtle"
            class="header-menu-item"
            @click="emit('openSettings')"
          >
            <Icon icon="mdi:tune" class="item-icon" />
            <span class="item-label">{{ t('plugins.dialogue-trainer.setupTitle') }}</span>
          </KitBtn>

          <KitBtn
            size="sm"
            variant="subtle"
            class="header-menu-item"
            @click="emit('openHistory')"
          >
            <Icon icon="mdi:history" class="item-icon" />
            <span class="item-label">{{ t('plugins.dialogue-trainer.history') }}</span>
          </KitBtn>

          <div class="header-menu-divider" />

          <!-- Quick Toggle for Auto-expanding Transcriptions -->
          <KitBtn
            size="sm"
            variant="subtle"
            class="header-menu-item header-menu-toggle-item"
            :aria-pressed="Boolean(settings.autoExpandTranscriptions)"
            @click="emit('toggleAutoExpandTranscriptions')"
          >
            <Icon
              icon="mdi:alphabet-latin"
              class="item-icon"
              :class="{ 'is-active-icon': settings.autoExpandTranscriptions }"
            />
            <span class="item-label">{{ t('plugins.dialogue-trainer.autoExpandTranscriptions') }}</span>
            <Icon aria-hidden="true" :icon="Boolean(settings.autoExpandTranscriptions) ? 'mdi:checkbox-marked' : 'mdi:checkbox-blank-outline'" />
          </KitBtn>

          <!-- Quick Toggle for Auto-expanding Translations -->
          <KitBtn
            size="sm"
            variant="subtle"
            class="header-menu-item header-menu-toggle-item"
            :aria-pressed="Boolean(settings.autoExpandTranslations)"
            @click="emit('toggleAutoExpandTranslations')"
          >
            <Icon
              :icon="settings.autoExpandTranslations ? 'mdi:translate' : 'mdi:translate-off'"
              class="item-icon"
              :class="{ 'is-active-icon': settings.autoExpandTranslations }"
            />
            <span class="item-label">{{ t('plugins.dialogue-trainer.autoExpandTranslations') }}</span>
            <Icon aria-hidden="true" :icon="Boolean(settings.autoExpandTranslations) ? 'mdi:checkbox-marked' : 'mdi:checkbox-blank-outline'" />
          </KitBtn>

          <div class="header-menu-divider" />

          <!-- Volume Control -->
          <div
            class="header-menu-volume"
            @click.stop
            @mousedown.stop
            @touchstart.stop
          >
            <KitBtn
              size="sm"
              variant="subtle"
              class="volume-btn"
              :title="volumePercent === 0 ? t('plugins.dialogue-trainer.volumeUnmute') : t('plugins.dialogue-trainer.volumeMute')"
              :aria-label="volumePercent === 0 ? t('plugins.dialogue-trainer.volumeUnmute') : t('plugins.dialogue-trainer.volumeMute')"
              @click="toggleMute"
            >
              <Icon :icon="volumeIcon" class="item-icon" />
            </KitBtn>

            <div class="volume-slider-wrapper">
              <KitSlider
                :model-value="volumePercent"
                :min="0"
                :max="100"
                :step="1"
                :label="t('plugins.dialogue-trainer.volume')"
                @update:model-value="onVolumeInput"
              />
            </div>

            <span class="volume-percent">{{ volumePercent }}%</span>
          </div>

          <!-- Voice Speed Control -->
          <div
            class="header-menu-volume"
            @click.stop
            @mousedown.stop
            @touchstart.stop
          >
            <KitBtn
              size="sm"
              variant="subtle"
              class="volume-btn"
              :title="t('plugins.dialogue-trainer.voiceSpeedReset')"
              :aria-label="t('plugins.dialogue-trainer.voiceSpeedReset')"
              @click="resetSpeed"
            >
              <Icon icon="mdi:play-speed" class="item-icon" />
            </KitBtn>

            <div class="volume-slider-wrapper">
              <KitSlider
                :model-value="speedValue"
                :min="0.5"
                :max="2"
                :step="0.05"
                :label="t('plugins.dialogue-trainer.voiceSpeed')"
                @update:model-value="emit('update:speed', $event)"
              />
            </div>

            <span class="volume-percent">{{ speedLabel }}</span>
          </div>

          <div v-if="hasMessages" class="header-menu-divider" />

          <KitBtn
            v-if="hasMessages"
            size="sm"
            variant="subtle"
            class="header-menu-item"
            color="error"
            @click="emit('deleteDialogue')"
          >
            <Icon icon="mdi:delete-outline" class="item-icon" />
            <span class="item-label">{{ t('plugins.dialogue-trainer.deleteSession') }}</span>
          </KitBtn>
        </div>
      </KitDropdown>
    </div>
  </header>
</template>

<style lang="scss" scoped>
.dialogue-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: calc(56px + var(--safe-area-top, env(safe-area-inset-top, 0px)));
  box-sizing: border-box;
  padding: var(--safe-area-top, env(safe-area-inset-top, 0px)) max(16px, env(safe-area-inset-right, 0px)) 0
    max(16px, env(safe-area-inset-left, 0px));
  border-bottom: 1px solid var(--border-secondary-color);
  background: var(--bg-primary-color);
  flex-wrap: nowrap;

  @media (max-width: 600px) {
    gap: 8px;
    padding-left: max(10px, env(safe-area-inset-left, 0px));
    padding-right: max(10px, env(safe-area-inset-right, 0px));
  }
}

.header-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.back-btn {
  width: 36px !important;
  height: 36px !important;
  border-radius: 50% !important;
  flex-shrink: 0;
}

.header-titles {
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.header-title {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 700;
  color: var(--fg-primary-color);
  display: flex;
  align-items: center;
  gap: 6px;
  line-height: 1.25;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;

  .title-icon {
    color: var(--fg-accent-color);
    font-size: 1.2rem;
    flex-shrink: 0;
  }

  .title-text {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  @media (max-width: 480px) {
    font-size: 0.95rem;

    .title-icon {
      font-size: 1.1rem;
    }
  }
}

.header-subtitle-row,
.param-tags {
  border: 0;
  font: inherit;
  background: none;
  color: inherit;
  padding: 0;
  text-align: start;
}
.header-subtitle-row {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 0.74rem;
  color: var(--fg-secondary-color);
  margin-top: 1px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;

  .sub-badge {
    font-weight: 700;
    font-size: 0.68rem;
    padding: 1px 5px;
    border-radius: 4px;
    background: rgba(var(--fg-accent-color-rgb), 0.12);
    color: var(--fg-accent-color);
    letter-spacing: 0.2px;
    flex-shrink: 0;
  }

  .sub-sep {
    opacity: 0.45;
    flex-shrink: 0;
  }

  .sub-topic {
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 220px;

    @media (max-width: 480px) {
      max-width: 140px;
    }
  }
}

.header-center {
  display: flex;
  align-items: center;

  @media (max-width: 900px) {
    display: none;
  }
}

.param-tags {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  background: var(--bg-secondary-color);
  border: 1px solid var(--border-secondary-color);
  border-radius: 20px;
  cursor: pointer;
  transition: border-color 0.2s;

  &:hover {
    border-color: var(--border-primary-color);
  }
}

.param-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--fg-secondary-color);
  padding: 2px 6px;
  border-radius: 12px;
  white-space: nowrap;

  &:hover {
    color: var(--fg-primary-color);
  }
}

.header-right {
  display: flex;
  align-items: center;
  flex-shrink: 0;
}

.header-more-btn {
  width: 36px !important;
  height: 36px !important;
  min-width: 36px !important;
  border-radius: 50% !important;
  padding: 0 !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;

  :deep(.kit-btn-icon) {
    margin: 0 !important;
    font-size: 1.3rem;
  }
}

.header-menu-list {
  display: flex;
  flex-direction: column;
}

.header-menu-list .header-menu-item {
  height: auto;
  min-height: 36px;
  padding: 8px 10px;
  text-align: start;
  white-space: normal;
  :deep(.kit-btn-content) {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
  }
  .item-label {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .item-icon {
    font-size: 1.1rem;
    flex-shrink: 0;
  }
  &[aria-pressed='true'] .item-icon,
  .new-icon {
    color: var(--fg-accent-color);
  }
}

.header-menu-divider {
  height: 1px;
  margin: 4px 6px;
  background: var(--border-primary-color);
}

.header-menu-volume {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  user-select: none;

  .volume-btn {
    padding: 0;
    width: 32px;
    flex-shrink: 0;
  }
  .volume-slider-wrapper {
    flex: 1;
    display: flex;
    align-items: center;
    min-width: 0;
  }

  .volume-percent {
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--fg-secondary-color);
    min-width: 34px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
}
@media (max-width: 350px) {
  .dialogue-header {
    height: calc(68px + var(--safe-area-top, 0px));
  }
  .sub-sep {
    display: none;
  }
  .sub-topic {
    flex-basis: 100%;
    white-space: nowrap;
  }
  .header-titles .header-subtitle-row {
    row-gap: 1px;
    flex-wrap: wrap;
    white-space: normal;
  }
}
</style>
