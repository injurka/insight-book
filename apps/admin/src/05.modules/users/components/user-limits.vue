<script setup lang="ts">
import { KitCollapsible, KitFormGroup, KitInput } from '@injurka/insight-book-ui-kit'
import { ref } from 'vue'
import { formatLimit, formatTokens } from '~/03.domain/user'

const tokenLimit = defineModel<number | null>('tokenLimit', { required: true })
const bookLimit = defineModel<number | null>('bookLimit', { required: true })
const expanded = ref(false)
</script>

<template>
  <KitCollapsible
    v-model="expanded"
    title="Индивидуальные лимиты"
    :hint="`${formatTokens(tokenLimit)} токенов · ${formatLimit(bookLimit)} книг`"
  >
    <div class="limits">
      <KitFormGroup>
        <template #label>
          Лимит токенов
        </template>
        <KitInput
          :model-value="tokenLimit"
          type="number"
          min="0"
          placeholder="Без лимита"
          @update:model-value="tokenLimit = $event === '' ? null : Number($event)"
        />
      </KitFormGroup>
      <KitFormGroup>
        <template #label>
          Лимит книг
        </template>
        <KitInput
          :model-value="bookLimit"
          type="number"
          min="0"
          placeholder="Без лимита"
          @update:model-value="bookLimit = $event === '' ? null : Number($event)"
        />
      </KitFormGroup>
    </div>
    <small>Пустое поле снимает ограничение. Ноль запрещает использование.</small>
  </KitCollapsible>
</template>

<style scoped>
.limits {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr));
  gap: 12px;
}
</style>
