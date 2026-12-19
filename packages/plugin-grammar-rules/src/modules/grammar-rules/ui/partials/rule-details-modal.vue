<script setup lang="ts">
import type { Rule } from '../../../../shared/types'
import { Icon } from '@iconify/vue'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatMarkdown } from '~/01.shared/lib/markdown'
import { KitBtn, KitDialog, KitSafeHtml } from '~/02.kit'

interface Props {
  rule: Rule | null
  explanation: string
  loading: boolean
  error?: string | null
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'regenerate'): void
  (e: 'practice', rule: Rule): void
}>()
const visible = defineModel<boolean>('visible', { required: true })

const { t, te } = useI18n()

const revealed = ref(false)
const categoryFallbackKeys: Record<string, string> = {
  grammar: 'plugins.grammar-rules.catGrammar',
  tenses: 'plugins.grammar-rules.catTenses',
  modals: 'plugins.grammar-rules.catModals',
  conditionals: 'plugins.grammar-rules.catConditionals',
  passive: 'plugins.grammar-rules.catPassive',
  articles: 'plugins.grammar-rules.catArticles',
  lexical: 'plugins.grammar-rules.catLexical',
  collocation: 'plugins.grammar-rules.catCollocation',
  measure_words: 'plugins.grammar-rules.catMeasureWords',
}

const lessonExamples = computed(() => props.rule?.examples.slice(props.rule.breakdown ? 1 : 0).map((example) => {
  const offset = example.focusOffset ?? (example.focus ? example.sentence.indexOf(example.focus) : -1)

  return {
    ...example,
    before: example.sentence.slice(0, offset),
    after: example.sentence.slice(offset + (example.focus?.length ?? 0)),
  }
}))

const formattedExplanation = computed(() => {
  return formatMarkdown(props.explanation || '')
})
const levelLabel = computed(() => {
  const raw = (props.rule?.level || props.rule?.hskLevel || '').trim()

  return raw.toUpperCase().replace(/^HSK/, 'HSK ')
})

watch(() => [props.rule, visible.value], () => {
  revealed.value = false
})

function onPractice() {
  if (props.rule) {
    visible.value = false
    emit('practice', props.rule)
  }
}
function categoryLabel(cat?: string) {
  if (!cat)
    return ''

  const i18nKey = `plugins.grammar-rules.cat_${cat}`

  if (te(i18nKey))
    return t(i18nKey)

  const fallbackKey = categoryFallbackKeys[cat]

  return fallbackKey ? t(fallbackKey) : cat
}
</script>

<template>
  <KitDialog
    v-model:visible="visible"
    :title="rule?.title || t('plugins.grammar-rules.ruleDetailsModalTitle')"
    icon="mdi:book-open-page-variant-outline"
    :max-width="760"
  >
    <div v-if="rule" class="rule-details-container">
      <!-- Rule Meta Header -->
      <div class="rule-quick-info">
        <div class="meta-badges">
          <span class="category-badge" :class="rule.category">
            {{ categoryLabel(rule.category) }}
          </span>
          <span class="level-badge">
            {{ levelLabel }}
          </span>
        </div>

        <div v-if="rule.pattern && !rule.breakdown" class="pattern-box">
          <span class="pattern-label">{{ t('plugins.grammar-rules.patternLabel') }}:</span>
          <template v-for="(part, index) in rule.pattern.split(' + ')" :key="index">
            <span v-if="index" aria-hidden="true">+</span>
            <code class="pattern-code">{{ part }}</code>
          </template>
        </div>
      </div>

      <figure v-if="rule.breakdown" class="parse">
        <figcaption>{{ t('plugins.grammar-rules.parseLabel') }}</figcaption>
        <ol>
          <li v-for="(part, index) in rule.breakdown" :key="index">
            <strong lang="zh">{{ part.text }}</strong>
            <span>{{ part.role }}</span>
          </li>
        </ol>
        <p>{{ rule.examples[0].phonetic }}</p>
        <p>{{ rule.examples[0].translation }}</p>
      </figure>
      <p class="lesson-description">
        {{ rule.description }}
      </p>
      <ol v-if="rule.timeline" class="timeline">
        <li v-for="step in rule.timeline" :key="step">
          {{ step }}
        </li>
      </ol>
      <h3>{{ t('plugins.grammar-rules.lessonExamples') }}</h3>
      <article v-for="example in lessonExamples" :key="example.sentence" class="lesson-example">
        <template v-if="example.focus">
          <small>{{ t('plugins.grammar-rules.fillGap') }}</small>
          <strong :lang="rule.lang">{{ example.before }}<mark>{{ revealed ? example.focus : '___' }}</mark>{{ example.after }}</strong>
        </template>
        <strong v-else :lang="rule.lang">{{ example.sentence }}</strong>
        <span v-if="example.phonetic && (!example.focus || revealed)" class="phonetic">{{ example.phonetic }}</span>
        <span>{{ example.translation }}</span>
        <button
          v-if="example.focus"
          type="button"
          class="reveal"
          :aria-expanded="revealed"
          @click="revealed = !revealed"
        >
          {{ revealed ? t('plugins.grammar-rules.hideAnswer') : t('plugins.grammar-rules.showAnswer') }}
        </button>
        <p v-if="example.contextNotes && (!example.focus || revealed)" class="lesson-note">
          {{ example.contextNotes }}
        </p>
      </article>

      <!-- Loading State -->
      <div v-if="loading" class="explanation-loading">
        <div class="loading-spinner">
          <Icon icon="mdi:loading" class="spin-icon" />
        </div>
        <p class="loading-title">
          {{ t('plugins.grammar-rules.generatingExplanation') }}
        </p>
        <p class="loading-subtitle">
          {{ t('plugins.grammar-rules.generatingExplanationHint') }}
        </p>
      </div>

      <!-- Error State -->
      <div v-else-if="error" class="explanation-error">
        <Icon icon="mdi:alert-circle-outline" class="error-icon" />
        <p class="error-text">
          {{ error }}
        </p>
        <KitBtn
          size="sm"
          color="accent"
          variant="tonal"
          icon="mdi:refresh"
          @click="emit('regenerate')"
        >
          {{ explanation ? t('plugins.grammar-rules.regenerateExplanation') : t('plugins.grammar-rules.askAi') }}
        </KitBtn>
      </div>

      <!-- Content Area -->
      <div v-else-if="explanation" class="explanation-content">
        <KitSafeHtml class="markdown-body" mode="markdown" :html="formattedExplanation" />
      </div>
    </div>

    <template #footer>
      <div class="modal-footer-actions">
        <KitBtn
          size="sm"
          variant="outlined"
          color="secondary"
          :loading="loading"
          icon="mdi:refresh"
          @click="emit('regenerate')"
        >
          {{ explanation ? t('plugins.grammar-rules.regenerateExplanation') : t('plugins.grammar-rules.askAi') }}
        </KitBtn>
        <div class="footer-spacer" />
        <KitBtn
          v-if="rule"
          size="sm"
          color="accent"
          icon="mdi:lightning-bolt"
          @click="onPractice"
        >
          {{ t('plugins.grammar-rules.practiceRule') }}
        </KitBtn>
        <KitBtn
          size="sm"
          variant="tonal"
          color="secondary"
          @click="visible = false"
        >
          {{ t('plugins.grammar-rules.closeModal') }}
        </KitBtn>
      </div>
    </template>
  </KitDialog>
</template>

<style lang="scss" scoped>
.parse {
  margin: 0;
  line-height: 1.55;

  figcaption {
    font-weight: 600;
  }
  ol {
    display: flex;
    flex-wrap: wrap;
    padding: 0;
    gap: 8px;
    margin: 10px 0;
    list-style: none;
  }
  li {
    flex: 1 1 auto;
    padding: 8px 10px;
    text-align: center;
    border-radius: 10px;
    background: var(--bg-tertiary-color);
    border-top: 3px solid var(--fg-accent-color);
    overflow-wrap: anywhere;
    &:nth-child(2n) {
      border-color: var(--fg-info-color, currentColor);
    }
    &:nth-child(3n) {
      border-color: var(--fg-success-color, currentColor);
    }
  }
  strong {
    display: block;
    font-size: 1.2rem;
  }
  span {
    font-size: 0.82rem;
  }
  span,
  p:first-of-type {
    color: var(--fg-secondary-color);
  }
  p {
    margin: 0;
  }
}

.timeline {
  display: flex;
  padding: 0;
  margin: 0;
  list-style: none;
  li {
    position: relative;
    flex: 1;
    padding: 24px 4px 0;
    font-size: 0.85rem;
    text-align: center;
    overflow-wrap: anywhere;
    &::before,
    &::after {
      content: '';
      position: absolute;
      background: var(--fg-accent-color);
    }
    &::before {
      top: 4px;
      left: calc(50% - 6px);
      width: 12px;
      height: 12px;
      border-radius: 50%;
    }
    &:not(:last-child)::after {
      top: 9px;
      left: 50%;
      width: 100%;
      height: 2px;
    }
  }
}

.lesson-example {
  display: grid;
  gap: 6px;
  padding: 14px;
  border: 1px solid var(--border-primary-color);
  border-radius: 12px;
  background: var(--bg-tertiary-color);
  overflow-wrap: anywhere;
  line-height: 1.55;

  strong {
    font-size: 1.15rem;
  }
  small,
  .phonetic {
    color: var(--fg-secondary-color);
  }
  mark,
  .reveal {
    color: var(--fg-accent-color);
    background: color-mix(in srgb, currentColor 12%, transparent);
    border-radius: 6px;
    padding: 2px 4px;
  }
  .reveal {
    justify-self: start;
    cursor: pointer;
    padding: 9px 14px;
    border: 0;
    font: inherit;
  }
}

.lesson-description,
.lesson-note {
  margin: 0;
  line-height: 1.6;
}

.lesson-note {
  padding-inline-start: 12px;
  border-inline-start: 3px solid var(--fg-accent-color);
}

.rule-details-container {
  > * {
    flex: 0 0 auto;
  }
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 4px 0 12px 0;
  max-height: 72vh;
  overflow-y: auto;
}

.rule-quick-info {
  display: flex;
  flex-direction: column;
  gap: 10px;
  background-color: var(--bg-tertiary-color);
  padding: 14px 16px;
  border-radius: 12px;
  border: 1px solid var(--border-primary-color);
}

.meta-badges {
  display: flex;
  align-items: center;
  gap: 8px;
}

.category-badge {
  font-size: 0.75rem;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 6px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  background-color: rgba(100, 100, 255, 0.15);
  color: var(--fg-accent-color);
}

.level-badge {
  font-size: 0.75rem;
  font-weight: 700;
  padding: 4px 8px;
  border-radius: 6px;
  background-color: var(--bg-primary-color);
  color: var(--fg-primary-color);
  border: 1px solid var(--border-secondary-color);
}

.pattern-box {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;

  .pattern-label {
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--fg-secondary-color);
  }

  .pattern-code {
    background-color: var(--bg-primary-color);
    padding: 4px 8px;
    border-radius: 6px;
    font-size: 0.9rem;
    font-weight: 600;
    color: var(--fg-accent-color);
    font-family: monospace;
    border: 1px solid var(--border-primary-color);
  }
}

.explanation-loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px 24px;
  text-align: center;
  gap: 12px;

  .spin-icon {
    font-size: 2.5rem;
    color: var(--fg-accent-color);
    animation: spin 1s linear infinite;
  }

  .loading-title {
    font-size: 1.1rem;
    font-weight: 600;
    color: var(--fg-primary-color);
    margin: 0;
  }

  .loading-subtitle {
    font-size: 0.9rem;
    color: var(--fg-secondary-color);
    margin: 0;
    max-width: 400px;
  }
}

.explanation-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 20px;
  text-align: center;
  gap: 12px;

  .error-icon {
    font-size: 2.5rem;
    color: var(--fg-error-color);
  }

  .error-text {
    font-size: 0.95rem;
    color: var(--fg-secondary-color);
    margin: 0;
  }
}

.explanation-content {
  line-height: 1.65;
  color: var(--fg-primary-color);
  font-size: 0.95rem;

  :deep(.markdown-body) {
    h1,
    h2,
    h3,
    h4 {
      color: var(--fg-primary-color);
      font-weight: 700;
      line-height: 1.35;
    }

    h1 {
      font-size: 1.3rem;
      border-bottom: 1px solid var(--border-secondary-color);
      padding-bottom: 6px;
      margin-top: 22px;
      margin-bottom: 12px;
    }

    h2 {
      font-size: 1.15rem;
      border-bottom: 1px solid var(--border-secondary-color);
      padding-bottom: 4px;
      margin-top: 20px;
      margin-bottom: 10px;
    }

    h3 {
      font-size: 1.02rem;
      margin-top: 16px;
      margin-bottom: 8px;
    }

    h4 {
      font-size: 0.95rem;
      margin-top: 14px;
      margin-bottom: 6px;
    }

    hr {
      border: none;
      border-top: 1px solid var(--border-primary-color);
      margin: 20px 0;
      opacity: 0.6;
    }

    p {
      margin: 8px 0;
    }

    ul {
      list-style-type: disc;
      padding-left: 20px;
      margin: 8px 0;
    }

    ol {
      list-style-type: decimal;
      padding-left: 20px;
      margin: 8px 0;
    }

    li {
      margin: 4px 0;
    }

    strong {
      font-weight: 600;
      color: var(--fg-primary-color);
    }

    em {
      font-style: italic;
    }

    blockquote {
      margin: 12px 0;
      padding: 8px 14px;
      border-left: 3px solid var(--fg-accent-color);
      background-color: var(--bg-tertiary-color);
      border-radius: 0 6px 6px 0;
      color: var(--fg-secondary-color);
    }

    table,
    .markdown-table {
      width: 100%;
      border-collapse: collapse;
      margin: 16px 0;
      font-size: 0.9rem;
      background-color: var(--bg-tertiary-color);
      border-radius: 8px;
      overflow: hidden;
      border: 1px solid var(--border-primary-color);

      th,
      td {
        padding: 8px 12px;
        text-align: left;
        border: 1px solid var(--border-primary-color);
        vertical-align: top;
      }

      th {
        background-color: var(--bg-primary-color);
        font-weight: 600;
        color: var(--fg-primary-color);
      }

      tr:nth-child(even) {
        background-color: rgba(255, 255, 255, 0.02);
      }
    }

    code {
      background-color: var(--bg-tertiary-color);
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 0.88em;
      color: var(--fg-accent-color);
      font-family: monospace;
    }

    pre {
      background-color: var(--bg-tertiary-color);
      padding: 12px 14px;
      border-radius: 8px;
      overflow-x: auto;
      border: 1px solid var(--border-primary-color);

      code {
        background: transparent;
        padding: 0;
      }
    }
  }
}

.modal-footer-actions {
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  width: 100%;
  gap: 12px;
}

.footer-spacer {
  flex-grow: 1;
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
