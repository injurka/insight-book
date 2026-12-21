<script setup lang="ts">
import type { LearningBook } from '@injurka/insight-book-plugin-api'
import { ref } from 'vue'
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
  <form class="today-panel" @submit.prevent="save">
    <h2>{{ t('settings') }}</h2>
    <div class="fields">
      <label>{{ t('goal') }}
        <select v-model="draft.goal">
          <option v-for="name in goals" :key="name" :value="name">{{ t(name) }}</option>
        </select>
      </label>
      <label>{{ t('selectBook') }}
        <select v-model="draft.bookId">
          <option :value="0">{{ t('latest') }}</option>
          <option v-for="item in books" :key="item.id" :value="item.id">{{ item.title }}</option>
        </select>
      </label>
      <label v-if="draft.goal === 'level'">{{ t('levelName') }}<input v-model.trim="draft.level" maxlength="24" required></label>
      <label v-if="['words', 'level'].includes(draft.goal)">{{ t('target') }}
        <input
          v-model.number="draft.target"
          type="number"
          min="1"
          max="100000"
          required
        >
      </label>
      <label v-if="draft.goal === 'travel' || draft.goal === 'speaking'">{{ t('topic') }}
        <input v-model.trim="draft.topic" maxlength="160" :required="draft.goal === 'travel'">
      </label>
      <label v-if="draft.goal !== 'daily'">{{ t('deadline') }}
        <input
          v-model="draft.deadline"
          type="date"
          :min="date"
          required
        >
      </label>
      <label>{{ t('startup') }}
        <select v-model="startup">
          <option v-for="value in ['library', 'name', 'latest', 'last']" :key="value" :value="value === 'name' ? 'today' : value">{{ t(value) }}</option>
        </select>
      </label>
      <label>{{ t('reminder') }}
        <span class="time-input"><input v-model="time" type="time"><button type="button" @click="time = ''">{{ t('clear') }}</button></span>
        <small>{{ denied ? t('unavailable') : t('reminderNote') }}</small>
      </label>
    </div>
    <h3>{{ t('weights') }}</h3>
    <p>{{ t('weightNote') }}</p>
    <label v-for="category in categories" :key="category" class="weight">
      {{ t(category) }} <input
        v-model.number="draft.weights[category]"
        type="range"
        min="0"
        max="100"
        step="5"
      >
      <output>{{ draft.weights[category] }}</output>
    </label>
    <div class="actions">
      <button type="button" @click="emit('close')">
        {{ t('close') }}
      </button>
      <button class="primary" type="submit">
        {{ t('save') }}
      </button>
    </div>
  </form>
</template>

<style scoped>
.fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
  gap: 18px;
  margin-bottom: 22px;
}
label {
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
.weight {
  grid-template-columns: minmax(90px, 1fr) 45% 36px;
  align-items: center;
  min-height: 40px;
}
input[type='range'] {
  width: 100%;
  min-width: 0;
  accent-color: var(--fg-accent-color);
}
</style>
