<script setup lang="ts">
import type { GrammarMasteryLevel, Rule, RuleTest } from '../../../../shared/types'
import { Icon } from '@iconify/vue'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { KitBtn, KitEmpty, KitInput, KitSelect } from '~/02.kit'
import { useRuleDetails } from '../../composables/use-rule-details'
import RuleCard from './rule-card.vue'
import RuleDetailsModal from './rule-details-modal.vue'

interface OptionItem {
  label: string
  value: string
  count?: number
  color?: string
}
interface Props {
  filteredRules: Rule[]
  categoryOptions: OptionItem[]
  levelOptions: OptionItem[]
  totalRulesCount?: number
  loading?: boolean
  getRuleMastery?: (ruleId: string) => GrammarMasteryLevel
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'addTests', tests: RuleTest[]): void
  (e: 'practiceRule', rule: Rule): void
}>()
const searchQuery = defineModel<string>('searchQuery', { required: true })
const selectedCategory = defineModel<string>('selectedCategory', { required: true })
const selectedLevel = defineModel<string>('selectedLevel', { required: true })

const { t } = useI18n()
const {
  selectedRule,
  isModalOpen,
  explanation,
  isLoading: isExplanationLoading,
  error: explanationError,
  openRuleDetails,
  regenerate: regenerateExplanation,
} = useRuleDetails()

const showFilters = ref(false)
const pageSize = 24
const visibleCount = ref(pageSize)

const isChinese = computed(() => props.levelOptions.some(option => option.value === 'hsk1'))
const visibleRules = computed(() => isChinese.value ? props.filteredRules.slice(0, visibleCount.value) : props.filteredRules)
const isAnyFilterActive = computed(() => {
  return Boolean(searchQuery.value.trim()) || selectedCategory.value !== 'all' || selectedLevel.value !== 'all'
})

watch(() => props.filteredRules, () => {
  visibleCount.value = pageSize
})

function onResetFilters() {
  searchQuery.value = ''
  selectedCategory.value = 'all'
  selectedLevel.value = 'all'
}
function onPracticeRule(rule: Rule) {
  emit('practiceRule', rule)
}
function withCount(item: OptionItem) {
  return { value: item.value, label: item.count === undefined ? item.label : `${item.label} · ${item.count}` }
}
</script>

<template>
  <div class="rules-list-tab">
    <!-- Top Filter Controls Bar -->
    <div class="filter-controls-card">
      <!-- Search Input -->
      <div class="search-row">
        <KitInput
          v-model="searchQuery"
          icon="mdi:magnify"
          clearable
          :placeholder="t('plugins.grammar-rules.searchPlaceholder')"
          class="rules-search-input"
        />
        <KitBtn
          class="filter-toggle"
          icon="mdi:filter-variant"
          size="sm"
          :variant="showFilters || selectedLevel !== 'all' || selectedCategory !== 'all' ? 'solid' : 'tonal'"
          :aria-expanded="showFilters"
          :aria-label="t('plugins.grammar-rules.filtersToggle')"
          @click="showFilters = !showFilters"
        />
      </div>
      <div class="filters" :class="{ open: showFilters }">
        <KitSelect
          v-if="levelOptions.length > 1"
          v-model="selectedLevel"
          size="sm"
          :aria-label="t('plugins.grammar-rules.levelFilter')"
          :options="levelOptions.map(withCount)"
        />
        <KitSelect
          v-if="categoryOptions.length > 1"
          v-model="selectedCategory"
          size="sm"
          :aria-label="t('plugins.grammar-rules.categoryFilter')"
          :options="categoryOptions.map(withCount)"
        />
      </div>
      <p v-if="isChinese" class="syllabus-note">
        {{ t('plugins.grammar-rules.hskNote') }}
      </p>
      <!-- Status / Summary Bar -->
      <div class="filter-status-bar">
        <span class="results-counter">
          {{ t('plugins.grammar-rules.showingRulesCount', { count: filteredRules.length, total: totalRulesCount ?? filteredRules.length }) }}
        </span>

        <button
          v-if="isAnyFilterActive"
          type="button"
          class="reset-filters-link"
          @click="onResetFilters"
        >
          <Icon icon="mdi:close" />
          <span>{{ t('plugins.grammar-rules.clearFilters') }}</span>
        </button>
      </div>
    </div>

    <!-- Loading State -->
    <div v-if="loading" class="loading-state">
      <Icon icon="mdi:loading" class="spin-icon" />
      <p>{{ t('plugins.grammar-rules.loadingRules') }}</p>
    </div>

    <!-- Empty State -->
    <div v-else-if="filteredRules.length === 0" class="empty-state">
      <KitEmpty compact icon="mdi:book-open-blank-variant" :title="t('plugins.grammar-rules.rulesNotFound')" />
      <KitBtn
        v-if="isAnyFilterActive"
        variant="tonal"
        color="accent"
        size="sm"
        icon="mdi:refresh"
        @click="onResetFilters"
      >
        {{ t('plugins.grammar-rules.clearFilters') }}
      </KitBtn>
    </div>

    <!-- Rules Grid -->
    <div v-else class="rules-grid">
      <RuleCard
        v-for="rule in visibleRules"
        :key="rule.id"
        :rule="rule"
        :mastery="getRuleMastery?.(rule.id)"
        @generate-test="(tests) => emit('addTests', tests)"
        @learn-more="(r) => openRuleDetails(r)"
        @practice-rule="onPracticeRule"
      />
    </div>

    <KitBtn
      v-if="visibleRules.length < filteredRules.length"
      variant="outlined"
      @click="visibleCount += pageSize"
    >
      {{ t('plugins.grammar-rules.loadMore', { shown: visibleRules.length, total: filteredRules.length }) }}
    </KitBtn>
    <!-- Rule Deep Dive Modal -->
    <RuleDetailsModal
      v-model:visible="isModalOpen"
      :rule="selectedRule"
      :explanation="explanation"
      :loading="isExplanationLoading"
      :error="explanationError"
      @regenerate="regenerateExplanation"
      @practice="onPracticeRule"
    />
  </div>
</template>

<style lang="scss" scoped>
.rules-list-tab {
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: 100%;
}

.filter-controls-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  background-color: var(--bg-secondary-color);
  border: 1px solid var(--border-primary-color);
  border-radius: 16px;
}

.search-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.search-row :deep(.kit-input-wrapper) {
  min-width: 0;
}
.filters {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.search-row .filter-toggle {
  display: none;
}
@media (max-width: 640px) {
  .search-row .filter-toggle {
    display: inline-flex;
  }
  .filters {
    display: none;
  }
  .filters.open {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .rules-list-tab .filter-controls-card {
    padding: 10px;
    gap: 8px;
  }
}

.syllabus-note {
  margin: 0;
  color: var(--fg-secondary-color);
  font-size: 0.82rem;
  line-height: 1.5;
}

.filter-status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 0.85rem;
  padding-top: 4px;

  .results-counter {
    color: var(--fg-secondary-color);
    font-weight: 500;
  }

  .reset-filters-link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: transparent;
    border: none;
    color: var(--fg-accent-color);
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
    padding: 2px 6px;
    border-radius: 6px;

    &:hover {
      text-decoration: underline;
    }
  }
}

.loading-state,
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 56px 24px;
  text-align: center;
  color: var(--fg-secondary-color);
  gap: 14px;
  background-color: var(--bg-secondary-color);
  border: 1px dashed var(--border-secondary-color);
  border-radius: 16px;

  .spin-icon {
    font-size: 2.2rem;
    animation: spin 1s linear infinite;
  }

  .empty-icon-wrap {
    width: 56px;
    height: 56px;
    border-radius: 50%;
    background-color: var(--bg-hover-color);
    display: flex;
    align-items: center;
    justify-content: center;

    .empty-icon {
      font-size: 1.8rem;
      color: var(--fg-secondary-color);
    }
  }

  .empty-text {
    margin: 0;
    max-width: 360px;
    font-size: 0.95rem;
  }
}

.rules-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
  gap: 16px;

  @include media-down(sm) {
    grid-template-columns: 1fr;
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
</style>
