import type { LanguageConfig, Rule, RuleTest, SupportedLanguage } from '../../types'
import { enConfig } from './en/config'
import enRulesData from './en/rules.json'
import enTestsData from './en/tests.json'
import { zhConfig } from './zh/config'
import hsk1Rules from './zh/hsk1-rules.json'
import hsk1Tests from './zh/hsk1-tests.json'
import hsk2Rules from './zh/hsk2-rules.json'
import hsk2Tests from './zh/hsk2-tests.json'
import hsk3Rules from './zh/hsk3-rules.json'
import hsk3Tests from './zh/hsk3-tests.json'

const zhRulesNormalized: Rule[] = [...hsk1Rules, ...hsk2Rules, ...hsk3Rules].map(rule => ({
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

      tests.push({
        id: `practice_${rule.id}_${index}`,
        ruleId: rule.id,
        type: 'cloze_choice',
        prompt: translation,
        sentenceWithBlank: sentence.replace(focus, '___'),
        options: [focus, ...distractors],
        correctAnswer: focus,
        explanation: contextNotes,
      })
    }
  }

  return tests
}

const zhTestsNormalized: RuleTest[] = [
  ...[...hsk1Tests, ...hsk2Tests, ...hsk3Tests].map(test => ({ ...test, type: 'multiple_choice' as const })),
  ...practiceExamples(zhRulesNormalized),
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
