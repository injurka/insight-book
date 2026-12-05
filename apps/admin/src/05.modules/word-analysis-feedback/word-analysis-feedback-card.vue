<script setup lang="ts">
import type { LlmAnalysisDomain } from '@injurka/insight-book-contracts'
import { KitSafeHtml } from '@injurka/insight-book-ui-kit'

interface Props {
  title: string
  analysis: LlmAnalysisDomain
}

defineProps<Props>()
</script>

<template>
  <article class="analysis-card">
    <header>
      <h2>{{ title }}</h2>
      <KitSafeHtml class="translation" :html="analysis.translation" mode="inline" />
      <p v-if="analysis.transcription" class="transcription">
        {{ analysis.transcription }}
      </p>
    </header>

    <section v-if="analysis.grammarRules.length">
      <h3>Грамматика</h3>
      <ul>
        <li v-for="(rule, index) in analysis.grammarRules" :key="index">
          <KitSafeHtml
            v-if="rule.pattern"
            class="term"
            :html="rule.pattern"
            mode="inline"
          />
          <KitSafeHtml v-if="rule.explanation" :html="rule.explanation" mode="inline" />
          <KitSafeHtml
            v-if="rule.example"
            class="context"
            :html="rule.example"
            mode="inline"
          />
        </li>
      </ul>
    </section>

    <section v-if="analysis.vocabulary.length">
      <h3>Лексика</h3>
      <ul>
        <li v-for="(entry, index) in analysis.vocabulary" :key="index">
          <div class="vocabulary-term">
            <strong>{{ entry.word }}</strong>
            <span class="transcription">{{ entry.transcription }}</span>
          </div>
          <KitSafeHtml v-if="entry.meaning" :html="entry.meaning" mode="inline" />
          <KitSafeHtml
            v-if="entry.usageInContext"
            class="context"
            :html="entry.usageInContext"
            mode="inline"
          />
        </li>
      </ul>
    </section>
  </article>
</template>

<style scoped>
.analysis-card {
  min-width: 0;
  padding: clamp(14px, 2vw, 22px);
  border: 1px solid var(--border-secondary-color);
  border-radius: 12px;
  background: var(--bg-primary-color);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

h2,
h3,
p,
ul {
  margin: 0;
}

h2 {
  margin-bottom: 6px;
  color: var(--fg-secondary-color);
  font-size: 0.875rem;
  font-weight: 600;
}

.translation {
  font-size: 1.3rem;
  font-weight: 700;
}

.transcription {
  color: var(--fg-secondary-color);
}

section {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--border-secondary-color);
}

h3 {
  margin-bottom: 8px;
  font-size: 0.9375rem;
}

ul {
  display: grid;
  gap: 12px;
  padding: 0;
  list-style: none;
}

li {
  padding-inline-start: 10px;
  border-inline-start: 2px solid var(--border-secondary-color);
}

.term,
.vocabulary-term strong {
  font-weight: 600;
  color: var(--fg-accent-color);
}

.vocabulary-term {
  display: flex;
  flex-wrap: wrap;
  gap: 0 8px;
}

.context {
  margin-top: 4px;
  font-size: 0.875rem;
}
</style>
