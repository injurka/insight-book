import { describe, expect, test } from 'bun:test'
import { ref } from 'vue'
import { useTestEngine } from '../src/modules/grammar-rules/composables/use-test-engine'
import { getAvailableLanguages, getLanguageConfig, loadLanguageRules, loadLanguageTests } from '../src/shared/data/languages'

for (const { code } of getAvailableLanguages()) {
  const rules = loadLanguageRules(code)
  const tests = loadLanguageTests(code)
  const config = getLanguageConfig(code)

  describe(code, () => {
    test('every lesson has examples, a guided gap and practice', () => {
      expect(new Set(rules.map(rule => rule.id)).size).toBe(rules.length)

      for (const rule of rules) {
        expect(config.categories.some(c => c.id === rule.category)).toBeTrue()
        expect(config.levels.some(l => l.id === rule.level)).toBeTrue()
        expect(rule.examples.length).toBeGreaterThanOrEqual(2)
        expect(rule.examples.filter(ex => ex.focus)).toHaveLength(1)
        expect(tests.filter(t => t.ruleId === rule.id).length).toBeGreaterThanOrEqual(2)

        for (const example of rule.examples) {
          expect(example.translation.trim()).toBeTruthy()
          expect(example.sentence.trim()).toBeTruthy()

          if (code === 'zh')
            expect(example.phonetic?.trim()).toBeTruthy()

          if (example.focus) {
            expect(example.sentence).toContain(example.focus)
            expect(example.contextNotes?.trim()).toBeTruthy()
          }
        }
      }
    })

    test('all built-in questions can be solved in the engine', () => {
      expect(new Set(tests.map(t => t.id)).size).toBe(tests.length)
      const engine = useTestEngine(ref(tests), ref(rules))

      for (const question of engine.sessionTests.value) {
        expect(engine.currentRule.value?.id).toBe(question.ruleId)
        expect(question.explanation?.trim()).toBeTruthy()

        if ('options' in question) {
          const answers = question.options.map(o => typeof o === 'string' ? o : o.text)
          expect(new Set(answers).size).toBe(answers.length)
          expect(answers).toContain(question.correctAnswer)
          engine.selectChoice(question.correctAnswer)
        }
        else if (question.type === 'cloze_input') {
          engine.typedInput.value = question.validAnswers[0]
        }
        else if (question.type === 'sentence_scramble') {
          for (const token of question.correctOrder)
            engine.selectScrambleToken(engine.scrambleAvailableTokens.value.indexOf(token))
        }

        engine.submitAnswer()
        expect(engine.currentFeedback.value?.isCorrect).toBeTrue()
        engine.nextQuestion()
      }

      expect(engine.score.value).toBe(tests.length)
      expect(engine.isRoundComplete.value).toBeTrue()
    })
  })
}
