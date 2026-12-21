<script setup lang="ts">
import type { LearningBook } from '@injurka/insight-book-plugin-api'
import { ref } from 'vue'
import { KitBtn, KitCheckbox, KitInput, KitSelect, KitSlider } from '~/02.kit'
import { useText } from '../locales'
import { categories, journalSchema } from '../model/plan'
import { useToday } from '../model/runtime'

interface Props {
  books: LearningBook[]
}

defineProps<Props>()
const emit = defineEmits<{ close: [] }>()
const {
  journal,
  settings,
  date,
  api,
  reminder,
  setReminder,
} = useToday()
const t = useText()
const startup = ref(localStorage.getItem(`today-start:${api.scope()}`) || 'library')
const time = ref(reminder.value)
const denied = ref(false)
const goals = ['daily', 'book', 'words', 'level', 'speaking', 'travel'] as const
const draft = ref(journalSchema.shape.settings.parse(settings.value))

async function save() {
  const scope = api.scope()
  denied.value = false

  if (time.value && time.value !== reminder.value) {
    try {
      denied.value = typeof Notification === 'undefined' || await Notification.requestPermission() !== 'granted'
    }
    catch {
      denied.value = true
    }
  }

  if (scope !== api.scope() || denied.value)
    return

  localStorage.setItem(`today-start:${scope}`, startup.value)
  setReminder(time.value)
  const next = draft.value

  if (settings.value.goal !== next.goal || !next.started)
    next.started = date.value

  journal.value = { ...journal.value, settings: next, changed: Date.now() }
  emit('close')
}
</script>

<template>
  <form class="preferences" @submit.prevent="save">
    <section class="today-panel">
      <h2>{{ t('settings') }}</h2>
      <div class="fields">
        <div class="field">
          {{ t('goal') }}
          <KitSelect v-model="draft.goal" :aria-label="t('goal')" :options="goals.map(value => ({ value, label: t(value) }))" />
        </div>
        <div class="field">
          {{ t('selectBook') }}
          <KitSelect v-model="draft.bookId" :aria-label="t('selectBook')" :options="[{ value: 0, label: t('latest') }, ...books.map(item => ({ value: item.id, label: item.title }))]" />
        </div>
        <label v-if="draft.goal === 'level'">{{ t('levelName') }}<KitInput v-model.trim="draft.level" maxlength="24" required /></label>
        <label v-if="['words', 'level'].includes(draft.goal)">{{ t('target') }}
          <KitInput
            v-model.number="draft.target"
            type="number"
            min="1"
            max="100000"
            required
          />
        </label>
        <label v-if="draft.goal === 'travel' || draft.goal === 'speaking'">{{ t('topic') }}
          <KitInput v-model.trim="draft.topic" maxlength="160" :required="draft.goal === 'travel'" />
        </label>
        <label v-if="draft.goal !== 'daily'">{{ t('deadline') }}
          <KitInput
            v-model="draft.deadline"
            type="date"
            :min="date"
            required
          />
        </label>
      </div>
    </section>
    <section class="today-panel">
      <div class="group-title">
        <h3>{{ t('weights') }}</h3>
        <KitBtn
          size="xs"
          variant="text"
          prepend-icon="mdi:restore"
          @click="draft.weights = journalSchema.shape.settings.parse({}).weights"
        >
          {{ t('resetWeights') }}
        </KitBtn>
      </div>
      <small>{{ t('weightNote') }}</small>
      <div class="weights">
        <div v-for="category in categories" :key="category" class="weight">
          <span>{{ t(category) }}</span>
          <KitSlider v-model="draft.weights[category]" :label="t(category)" :step="5" />
          <output aria-hidden="true">{{ draft.weights[category] }}</output>
        </div>
      </div>
    </section>
    <section class="today-panel">
      <h3>{{ t('launch') }}</h3>
      <div class="fields">
        <div class="field">
          {{ t('startup') }}
          <KitSelect v-model="startup" :aria-label="t('startup')" :options="['library', 'name', 'latest', 'last'].map(key => ({ value: key === 'name' ? 'today' : key, label: t(key) }))" />
          <KitCheckbox v-model="draft.showOnHome" :label="t('showOnHome')" />
        </div>
        <div class="field">
          {{ t('reminder') }}
          <span class="time-input"><KitInput v-model="time" type="time" :aria-label="t('reminder')" /><KitBtn
            v-if="time"
            icon="mdi:close"
            size="sm"
            variant="subtle"
            :aria-label="t('clear')"
            @click="time = ''"
          /></span>
          <small>{{ denied ? t('unavailable') : t('reminderNote') }}</small>
        </div>
      </div>
    </section>
    <div class="actions">
      <KitBtn size="sm" variant="subtle" @click="emit('close')">
        {{ t('close') }}
      </KitBtn>
      <KitBtn size="sm" variant="solid" type="submit">
        {{ t('save') }}
      </KitBtn>
    </div>
  </form>
</template>

<style scoped>
.fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
  gap: 18px;
  margin-top: 16px;
}
label,
.field {
  min-width: 0;
  display: grid;
  gap: 7px;
  color: var(--fg-secondary-color);
  font-size: 0.86rem;
  align-content: start;
}
.time-input,
.actions {
  display: flex;
  gap: 8px;
}
.actions {
  justify-content: flex-end;
  margin-top: 20px;
}
.group-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 6px;
}
.weights {
  margin-top: 12px;
}
.weight {
  display: grid;
  grid-template-columns: minmax(140px, 30%) minmax(0, 1fr) 42px;
  gap: 16px;
  align-items: center;
  padding: 4px 0;
  font-size: 0.88rem;
}
.weight + .weight {
  border-top: 1px solid var(--border-secondary-color);
}
output {
  background: var(--bg-primary-color);
  border-radius: 7px;
  padding: 4px 0;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.kit-checkbox {
  color: var(--fg-primary-color);
  padding-inline: 0;
}
html:is([data-theme='dark'], [data-theme='oled']) .time-input :deep(input) {
  color-scheme: dark;
}
@media (max-width: 580px) {
  .weight {
    grid-template-columns: 1fr 42px;
    gap: 0 8px;
    padding: 10px 0 2px;
  }
  .weight .kit-slider {
    grid-area: 2 / 1 / 3 / -1;
  }
}
</style>
