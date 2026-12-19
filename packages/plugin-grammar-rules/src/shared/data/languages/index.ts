import type { LanguageConfig, Rule, RuleTest, SupportedLanguage } from '../../types'
import { enConfig } from './en/config'
import enRulesData from './en/rules.json'
import enTestsData from './en/tests.json'
import { zhConfig } from './zh/config'
import contextTests from './zh/context-tests.json'
import hsk1Rules from './zh/hsk1-rules.json'
import hsk1Tests from './zh/hsk1-tests.json'
import hsk2Rules from './zh/hsk2-rules.json'
import hsk2Tests from './zh/hsk2-tests.json'
import hsk3Rules from './zh/hsk3-rules.json'
import hsk3Tests from './zh/hsk3-tests.json'
import hsk4Rules from './zh/hsk4-rules.json'
import hsk5Rules from './zh/hsk5-rules.json'
import hsk6Rules from './zh/hsk6-rules.json'
import hsk7Rules from './zh/hsk7-rules.json'
import hsk8Rules from './zh/hsk8-rules.json'
import hsk9Rules from './zh/hsk9-rules.json'

const zhSource = [
  ...hsk1Rules,
  ...hsk2Rules,
  ...hsk3Rules,
  ...hsk4Rules,
  ...hsk5Rules,
  ...hsk6Rules,
  ...hsk7Rules,
  ...hsk8Rules,
  ...hsk9Rules,
]
const zhRulesNormalized: Rule[] = zhSource.map(rule => ({
  ...rule,
  lang: 'zh',
  level: rule.hskLevel,
  hskLevel: rule.hskLevel as Rule['hskLevel'],
  examples: rule.examples.map(example => ({ ...example, phonetic: example.pinyin })),
}))

const enRulesNormalized: Rule[] = enRulesData.map(rule => ({ ...rule, lang: 'en' }))

function practiceExamples(rules: Rule[]): RuleTest[] {
  const tests: RuleTest[] = []

  for (const rule of rules) {
    for (const [index, example] of rule.examples.entries()) {
      const {
        focus,
        distractors,
        sentence,
        translation,
        contextNotes,
      } = example

      if (!focus || !distractors?.length)
        continue

      const offset = example.focusOffset ?? sentence.indexOf(focus)
      tests.push({
        id: `practice_${rule.id}_${index}`,
        ruleId: rule.id,
        type: 'cloze_choice',
        prompt: translation,
        sentenceWithBlank: `${sentence.slice(0, offset)}___${sentence.slice(offset + focus.length)}`,
        options: [focus, ...distractors],
        correctAnswer: focus,
        explanation: contextNotes,
      })
    }
  }

  return tests
}

const assemblyTests: RuleTest[] = zhSource.flatMap<RuleTest>((rule) => {
  const tokens = rule.breakdown.map(part => part.text)

  if (tokens.length < 3 || new Set(tokens).size < 3)
    return []

  return [{
    id: `assemble_${rule.id}`,
    ruleId: rule.id,
    type: 'sentence_scramble',
    prompt: `Соберите пример по схеме «${rule.breakdown.map(part => part.role).join(' → ')}».`,
    tokens,
    correctOrder: tokens,
    translation: rule.examples[0].translation,
    explanation: `${rule.examples[0].sentence} · ${rule.examples[0].pinyin} — ${rule.description}`,
  }]
})

const zhTestsNormalized: RuleTest[] = [
  ...[...hsk1Tests, ...hsk2Tests, ...hsk3Tests, ...contextTests].map(test => ({ ...test, type: 'multiple_choice' as const })),
  ...practiceExamples(zhRulesNormalized),
  ...assemblyTests,
]
const enTestsNormalized: RuleTest[] = [
  ...enTestsData as RuleTest[],
  ...practiceExamples(enRulesNormalized),
]

export const LANGUAGE_CONFIGS: Record<SupportedLanguage, LanguageConfig> = {
  zh: zhConfig,
  en: enConfig,
  ja: {
    code: 'ja',
    name: 'Japanese (日本語)',
    phoneticType: 'furigana',
    levels: [
      { id: 'all', label: 'Все уровни', system: 'jlpt', order: 0 },
      { id: 'n5', label: 'JLPT N5', system: 'jlpt', order: 1 },
      { id: 'n4', label: 'JLPT N4', system: 'jlpt', order: 2 },
      { id: 'n3', label: 'JLPT N3', system: 'jlpt', order: 3 },
    ],
    categories: [
      { id: 'all', titleKey: 'plugins.grammar-rules.catAll' },
      { id: 'particles', titleKey: 'plugins.grammar-rules.catParticles' },
      { id: 'grammar', titleKey: 'plugins.grammar-rules.catGrammar' },
    ],
  },
  es: {
    code: 'es',
    name: 'Spanish (Español)',
    levels: [
      { id: 'all', label: 'Все уровни', system: 'cefr', order: 0 },
      { id: 'a1', label: 'A1', system: 'cefr', order: 1 },
      { id: 'a2', label: 'A2', system: 'cefr', order: 2 },
    ],
    categories: [{ id: 'all', titleKey: 'plugins.grammar-rules.catAll' }],
  },
  de: {
    code: 'de',
    name: 'German (Deutsch)',
    levels: [
      { id: 'all', label: 'Все уровни', system: 'cefr', order: 0 },
      { id: 'a1', label: 'A1', system: 'cefr', order: 1 },
      { id: 'a2', label: 'A2', system: 'cefr', order: 2 },
    ],
    categories: [{ id: 'all', titleKey: 'plugins.grammar-rules.catAll' }],
  },
  fr: {
    code: 'fr',
    name: 'French (Français)',
    levels: [
      { id: 'all', label: 'Все уровни', system: 'cefr', order: 0 },
      { id: 'a1', label: 'A1', system: 'cefr', order: 1 },
    ],
    categories: [{ id: 'all', titleKey: 'plugins.grammar-rules.catAll' }],
  },
  ru: {
    code: 'ru',
    name: 'Russian (Русский)',
    levels: [{ id: 'all', label: 'Все уровни', system: 'cefr', order: 0 }],
    categories: [{ id: 'all', titleKey: 'plugins.grammar-rules.catAll' }],
  },
}

export function getAvailableLanguages(): Array<{ code: SupportedLanguage, name: string }> {
  return [
    { code: 'en', name: 'Английский (English)' },
    { code: 'zh', name: 'Китайский (中文)' },
  ]
}

export function getLanguageConfig(lang: SupportedLanguage): LanguageConfig {
  return LANGUAGE_CONFIGS[lang] || enConfig
}

export function loadLanguageRules(lang: SupportedLanguage): Rule[] {
  if (lang === 'zh')
    return zhRulesNormalized

  if (lang === 'en')
    return enRulesNormalized

  return []
}

export function loadLanguageTests(lang: SupportedLanguage): RuleTest[] {
  if (lang === 'zh')
    return zhTestsNormalized

  if (lang === 'en')
    return enTestsNormalized

  return []
}
