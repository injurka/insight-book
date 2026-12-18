<script setup lang="ts">
import type { UserDictItem } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { DIFFICULTY_SYSTEMS, formatDifficultyLabel } from '~/01.shared/constants/difficulties'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitSafeHtml } from '~/02.kit/atoms/kit-safe-html/ui'

interface Props {
  item: UserDictItem
  viewMode: 'list' | 'grid'
  isEditMode: boolean
  isSelected: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{
  click: [item: UserDictItem]
  edit: [item: UserDictItem]
  delete: [item: UserDictItem]
}>()

const { t } = useI18n()
const status = computed(() => getStatusLabel(props.item.state))

function getStatusLabel(state: number) {
  switch (state) {
    case 0: return { label: t('dictionary.statusNew'), color: 'var(--fg-info-color)' }
    case 1: return { label: t('dictionary.statusLearning'), color: 'var(--fg-warning-color)' }
    case 2: return { label: t('dictionary.statusReview'), color: 'var(--fg-success-color)' }
    case 3: return { label: t('dictionary.statusRelearning'), color: 'var(--fg-error-color)' }
    default: return { label: t('dictionary.statusUnknown'), color: 'var(--fg-muted-color)' }
  }
}

function getDifficultyClass(lang: string, diffValue: string | null) {
  if (!diffValue)
    return ''

  const system = DIFFICULTY_SYSTEMS[lang] || DIFFICULTY_SYSTEMS.default
  const found = system.find(s => s.value === diffValue)

  if (!found)
    return ''

  if (found.level <= 2)
    return 'level-easy'

  if (found.level <= 4)
    return 'level-medium'

  return 'level-hard'
}
</script>

<template>
  <div
    class="dict-item"
    :class="{ 'is-selected': isSelected, 'is-grid-mode': viewMode === 'grid' }"
    @click="emit('click', item)"
  >
    <button
      v-if="isEditMode"
      type="button"
      class="card-selection"
      :aria-label="item.word"
      :aria-pressed="isSelected"
      @click.stop="emit('click', item)"
    />

    <div class="dict-item-content">
      <div class="badges-group">
        <span
          v-if="item.difficulty"
          class="diff-badge"
          :class="getDifficultyClass(item.language, item.difficulty)"
        >
          {{ formatDifficultyLabel(item.difficulty, item.language) }}
        </span>
        <span
          v-if="item.deckIds && item.deckIds.length > 1"
          class="multi-deck-badge"
          :title="t('dictionary.inMultipleDecks') || 'Слово в нескольких колодах'"
        >
          <Icon icon="mdi:folder-multiple-outline" />
        </span>
        <span class="srs-badge" :style="{ '--badge-color': status.color }">
          {{ status.label }}
        </span>
      </div>
      <div class="word-group">
        <span class="dict-word">{{ item.word }}</span>
        <span v-if="item.transcription" class="dict-transcription">{{ item.transcription }}</span>
      </div>
      <KitSafeHtml class="dict-translation" :html="item.translation" />
    </div>

    <div v-if="isEditMode" class="dict-actions" @click.stop>
      <KitBtn
        icon="mdi:pencil"
        variant="text"
        size="xs"
        :title="t('dictionary.editItem')"
        @click="emit('edit', item)"
      />
      <KitBtn
        icon="mdi:delete-outline"
        variant="text"
        size="xs"
        color="error"
        :title="t('dictionary.deleteItem')"
        @click="emit('delete', item)"
      />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.dict-item {
  --card-tint: color-mix(in srgb, var(--fg-accent-color) 5.25%, transparent);

  display: grid;
  position: relative;
  grid-template: 'content actions' / minmax(0, 1fr) auto;
  align-items: center;
  min-height: calc(var(--dictionary-row-height) - 12px);
  padding: 8px 10px 8px 16px;
  background-color: color-mix(in srgb, var(--bg-primary-color) 60%, var(--bg-secondary-color));
  background-image: linear-gradient(110deg, var(--card-tint), transparent 70%);
  border-radius: 14px;
  border: 1px solid var(--border-secondary-color);
  border-inline-start: 3px solid color-mix(in srgb, var(--fg-accent-color) 30%, var(--border-secondary-color));
  margin-bottom: 12px;
  overflow: hidden;
  cursor: pointer;
  box-shadow: 0 2px 6px rgba(var(--fg-primary-color-rgb), 0.06);
  transition:
    border-color 0.2s,
    background-color 0.2s,
    box-shadow 0.2s;

  &:hover {
    border-color: color-mix(in srgb, var(--fg-accent-color) 50%, var(--border-secondary-color));
    box-shadow: 0 3px 10px rgba(var(--fg-primary-color-rgb), 0.09);
  }

  &.is-selected {
    border-color: var(--fg-accent-color);
    background-color: var(--bg-accent-color);
  }

  .card-selection {
    position: absolute;
    inset: 0;
    padding: 0;
    border: 0;
    border-radius: inherit;
    background: transparent;
    pointer-events: none;

    &:focus-visible {
      outline: 2px solid var(--fg-accent-color);
      outline-offset: -5px;
    }
  }
  .dict-item-content {
    grid-area: content;
    align-self: stretch;
    display: grid;
    grid-template:
      '. badges' minmax(0, 1fr)
      'word badges' auto
      'translation translation' auto
      '. .' minmax(0, 1fr) / minmax(0, 1fr) fit-content(55%);
    column-gap: 8px;
    min-width: 0;
  }
  .word-group {
    grid-area: word;
    margin-bottom: 3px;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  .badges-group {
    grid-area: badges;
    align-self: start;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px 6px;
    min-width: 0;
  }
  .dict-word,
  .dict-transcription {
    display: inline-block;
    max-inline-size: 100%;
  }
  .dict-word {
    margin: 0;
    font-size: 1.25rem;
    font-weight: 700;
    line-height: 1.25;
    color: color-mix(in srgb, var(--fg-accent-color) 70%, var(--fg-primary-color));
  }
  .dict-transcription {
    margin-inline-start: 0.3em;
    font-size: 0.85rem;
    line-height: 1.35;
    color: var(--fg-secondary-color);
  }
  .dict-translation {
    grid-area: translation;
    font-size: 0.95rem;
    line-height: 1.4;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .dict-actions {
    grid-area: actions;
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-inline-start: 8px;
  }

  &.is-grid-mode {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    margin-bottom: 0;
    min-height: calc(var(--dictionary-row-height) - 16px);
    .dict-item-content {
      flex-grow: 1;
    }
    .dict-actions {
      flex-direction: row;
      margin-top: 4px;
      margin-inline-start: 0;
      justify-content: flex-end;
      border-top: 1px solid var(--border-secondary-color);
      padding-top: 4px;
    }
  }
}
.diff-badge,
.srs-badge,
.multi-deck-badge {
  --badge-color: var(--fg-secondary-color);

  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 1.6em;
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
  line-height: 1.2;
  color: color-mix(in srgb, var(--badge-color) 60%, var(--fg-primary-color));
  background-color: color-mix(in srgb, var(--badge-color) 12%, transparent);
}
.diff-badge {
  &.level-easy {
    --badge-color: var(--fg-success-color);
  }
  &.level-medium {
    --badge-color: var(--fg-warning-color);
  }
  &.level-hard {
    --badge-color: var(--fg-error-color);
  }
}
.srs-badge::before {
  content: '';
  flex: none;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background-color: var(--badge-color);
}
.multi-deck-badge {
  padding-inline: 5px;

  svg {
    font-size: 1rem;
  }
}
</style>
