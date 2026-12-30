<script setup lang="ts">
import { ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'
import { useDictionaryStore } from '~/03.domain/dictionary'

const visible = defineModel<boolean>('visible', { required: true })

const store = useDictionaryStore()
const { t } = useI18n()

const deckGroupName = useId()
const selectedDeckId = ref<number | null>(null)

watch(visible, (isOpen) => {
  if (isOpen)
    selectedDeckId.value = null
})

async function move() {
  if (selectedDeckId.value === null)
    return

  if (await store.bulkMoveToDecks([selectedDeckId.value]))
    visible.value = false
}
</script>

<template>
  <KitDialog
    v-model:visible="visible"
    :title="t('dictionary.moveToDeck')"
    :max-width="400"
    :minimizable="false"
  >
    <div
      v-if="store.decks.length"
      class="deck-options"
      role="radiogroup"
      :aria-label="t('dictionary.moveToDeck')"
    >
      <label
        v-for="deck in store.decks"
        :key="deck.id"
        class="deck-row"
        :class="{ 'is-selected': selectedDeckId === deck.id }"
      >
        <input
          v-model="selectedDeckId"
          type="radio"
          :name="deckGroupName"
          :value="deck.id"
        >
        <span class="deck-name">{{ deck.name }}</span>
      </label>
    </div>
    <p v-else class="empty-state">
      {{ t('dictionary.noDecks') }}
    </p>

    <template #footer>
      <KitBtn variant="outlined" @click="visible = false">
        {{ t('common.cancel') }}
      </KitBtn>
      <KitBtn :disabled="selectedDeckId === null" @click="move">
        {{ t('dictionary.move') }}
      </KitBtn>
    </template>
  </KitDialog>
</template>

<style lang="scss" scoped>
.deck-options {
  display: grid;
  gap: 4px;
}

.deck-row {
  position: relative;
  display: flex;
  align-items: center;
  min-height: 44px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: 8px;
  cursor: pointer;

  &:hover {
    background-color: var(--bg-secondary-color);
  }

  &.is-selected {
    border-color: var(--fg-accent-color);
    background-color: var(--bg-accent-color);
  }

  &:has(input:focus-visible) {
    outline: 2px solid var(--fg-secondary-color);
    outline-offset: -2px;
  }

  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: inherit;
  }
}

.deck-name {
  color: var(--fg-primary-color);
  overflow-wrap: anywhere;
}

.empty-state {
  color: var(--fg-secondary-color);
}
</style>
