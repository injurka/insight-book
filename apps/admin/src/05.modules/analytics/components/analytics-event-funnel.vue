<script setup lang="ts">
import type { ChipItem } from '@injurka/insight-book-ui-kit'
import type { CustomFunnelStepResult, ProductEventCatalogItem } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitBtn, KitChipGroup, KitPanel, KitSelect, KitSkeleton } from '@injurka/insight-book-ui-kit'
import { computed, onMounted, ref, watch } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { useListQuery } from '~/01.shared/composables/use-list-query'
import { formatTransitionMinutes } from '~/03.domain/user'

interface Props {
  catalog: ProductEventCatalogItem[]
  periodDays: number
}
interface FunnelPreset {
  key: string
  label: string
  steps: string[]
}

const props = defineProps<Props>()

const { admin } = useRepos()
const query = useListQuery()

const PRESETS: FunnelPreset[] = [
  {
    key: 'reader-journey',
    label: 'Путь читателя',
    steps: ['book_opened', 'ai_word_lookup', 'word_saved_to_dict', 'srs_training_finished'],
  },
  {
    key: 'upload-to-read',
    label: 'Свои книги',
    steps: ['book_uploaded', 'book_opened', 'reading_session_ended'],
  },
  {
    key: 'catalog-flow',
    label: 'Публичный каталог',
    steps: ['public_book_search', 'public_book_downloaded', 'book_opened'],
  },
]
const presetFromUrl = PRESETS.find(item => item.key === query.read('funnel')) ?? PRESETS[0]
const stepsFromUrl = query.read('steps').split(',').filter(name => props.catalog.some(item => item.name === name)).slice(0, 5)
const customMode = ref(query.read('funnel') === 'custom' && stepsFromUrl.length >= 2)
const activePreset = ref(customMode.value ? 'custom' : presetFromUrl.key)
const stepEvents = ref(customMode.value ? stepsFromUrl : [...presetFromUrl.steps])
let latest = 0
const results = ref<CustomFunnelStepResult[]>([])
const loading = ref(false)
const presetChips: ChipItem<string>[] = [
  ...PRESETS.map(p => ({ value: p.key, label: p.label })),
  { value: 'custom', label: 'Настроить шаги', icon: 'mdi:tune-variant' },
]

const selectedChip = computed<string>({
  get: () => (customMode.value ? 'custom' : activePreset.value),
  set: (key) => {
    if (key === 'custom') {
      enableCustomMode()

      return
    }

    const preset = PRESETS.find(p => p.key === key)

    if (preset)
      choosePreset(preset)
  },
})
const selectOptions = computed(() =>
  props.catalog.map(item => ({
    value: item.name,
    label: item.label,
  })))

watch([activePreset, stepEvents], () => query.merge({ funnel: activePreset.value, steps: customMode.value ? stepEvents.value.join(',') : undefined }), { deep: true })
watch(() => props.periodDays, () => loadFunnel())

async function loadFunnel() {
  if (stepEvents.value.length < 2)
    return

  const id = ++latest
  loading.value = true

  try {
    const res = await admin.analyticsCustomFunnel(stepEvents.value, props.periodDays)

    if (id === latest)
      results.value = res.steps
  }
  catch {
    if (id === latest)
      results.value = []
  }
  finally {
    if (id === latest)
      loading.value = false
  }
}
function choosePreset(preset: FunnelPreset) {
  activePreset.value = preset.key
  customMode.value = false
  stepEvents.value = [...preset.steps]
  loadFunnel()
}
function enableCustomMode() {
  activePreset.value = 'custom'
  customMode.value = true
}
function updateStep(index: number, newEvent: string) {
  stepEvents.value[index] = newEvent
  activePreset.value = 'custom'
  loadFunnel()
}
function addStep() {
  if (stepEvents.value.length >= 5 || props.catalog.length === 0)
    return

  const fallback = props.catalog.find(c => !stepEvents.value.includes(c.name))?.name ?? props.catalog[0].name
  stepEvents.value.push(fallback)
  loadFunnel()
}
function removeStep(index: number) {
  if (stepEvents.value.length <= 2)
    return

  stepEvents.value.splice(index, 1)
  loadFunnel()
}

onMounted(() => loadFunnel())
</script>

<template>
  <KitPanel title="Последовательная воронка по событиям" icon="mdi:filter-check-outline">
    <template #meta>
      Строгий порядок действий во времени ({{ periodDays }} дн.)
    </template>

    <div class="toolbar">
      <KitChipGroup
        v-model="selectedChip"
        :items="presetChips"
        surface="inset"
        aria-label="Пресеты воронки"
      />
    </div>

    <div v-if="customMode" class="builder">
      <div v-for="(ev, idx) in stepEvents" :key="idx" class="builder-step">
        <span class="builder-num">{{ idx + 1 }}</span>
        <div class="builder-select">
          <KitSelect
            :model-value="ev"
            :options="selectOptions"
            @update:model-value="val => updateStep(idx, val)"
          />
        </div>
        <KitBtn
          v-if="stepEvents.length > 2"
          variant="ghost-danger"
          size="sm"
          icon
          title="Удалить шаг"
          aria-label="Удалить шаг"
          @click="removeStep(idx)"
        >
          <Icon icon="mdi:close" />
        </KitBtn>
      </div>

      <KitBtn
        v-if="stepEvents.length < 5"
        variant="outline"
        size="sm"
        @click="addStep"
      >
        <Icon icon="mdi:plus" />
        <span>Добавить шаг</span>
      </KitBtn>
    </div>

    <div v-if="loading" class="skeletons">
      <KitSkeleton
        v-for="i in stepEvents.length"
        :key="i"
        height="44px"
        border-radius="6px"
      />
    </div>

    <div v-else-if="results.length" class="steps">
      <div v-for="step in results" :key="`${step.stepIndex}-${step.event}`" class="step">
        <div class="step-head">
          <div class="step-left">
            <span class="step-badge">{{ step.stepIndex }}</span>
            <span class="step-label">{{ step.label }}</span>
            <span class="step-code">{{ step.event }}</span>
          </div>

          <div class="step-right">
            <span
              v-if="step.medianMinutesFromPrev !== null"
              class="step-time"
              title="Медианное время от предыдущего шага"
            >
              <Icon icon="mdi:timer-sand" />
              {{ formatTransitionMinutes(step.medianMinutesFromPrev) }}
            </span>
            <span v-if="step.stepIndex > 1" class="step-conv" title="Конверсия с предыдущего шага">
              <Icon icon="mdi:arrow-right-thin" />
              {{ step.conversionFromPrev }}%
            </span>
            <span class="step-users">{{ step.usersCount }} чел.</span>
            <span class="step-pct">{{ step.percentOfFirst }}%</span>
          </div>
        </div>

        <div class="track">
          <div
            class="fill"
            :style="{ width: `${Math.max(step.percentOfFirst, step.usersCount > 0 ? 3 : 0)}%` }"
          />
        </div>
      </div>
    </div>
  </KitPanel>
</template>

<style scoped>
.toolbar {
  margin-bottom: 14px;
}

.builder {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 12px;
  margin-bottom: 16px;
  border-radius: 8px;
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
}

.builder-step {
  display: flex;
  align-items: center;
  gap: 6px;
}

.builder-num {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--bg-secondary-color, #e8e2d9);
  color: var(--fg-secondary-color, #8e867b);
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.builder-select {
  width: 230px;
}

.skeletons {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.steps {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.step {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.step-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.step-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.step-badge {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-primary-color, #c7c0b6);
  color: var(--fg-secondary-color, #8e867b);
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.step-label {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--fg-primary-color, #4a443c);
}

.step-code {
  font-size: 11px;
  font-family: monospace;
  color: var(--fg-secondary-color, #8e867b);
  background: var(--bg-primary-color, #f3efe9);
  padding: 1px 6px;
  border-radius: 4px;
}

.step-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.step-time {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11.5px;
  color: var(--fg-warning-color, #b38f2b);
  background: var(--bg-warning-color, #fcf4dd);
  padding: 2px 7px;
  border-radius: 999px;
  font-weight: 500;
}

.step-conv {
  display: inline-flex;
  align-items: center;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--fg-secondary-color, #8e867b);
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  padding: 2px 8px 2px 4px;
  border-radius: 999px;
}

.step-users {
  font-size: 14px;
  font-weight: 700;
  color: var(--fg-primary-color, #4a443c);
  min-width: 52px;
  text-align: right;
}

.step-pct {
  font-size: 12px;
  font-weight: 600;
  color: var(--fg-accent-color, #4b8266);
  min-width: 38px;
  text-align: right;
}

.track {
  height: 9px;
  border-radius: 999px;
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  overflow: hidden;
}

.fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #4b8266 0%, #6ea588 100%);
  transition: width 0.3s ease;
}
</style>
