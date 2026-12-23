import { normalizeLanguageCode } from './index'

export function getLangName(code?: string): string {
  const normalized = normalizeLanguageCode(code)

  if (!normalized)
    return 'Foreign'

  const map: Record<string, string> = {
    zh: 'Chinese',
    ja: 'Japanese',
    en: 'English',
    ru: 'Russian',
  }

  return map[normalized] || normalized.toUpperCase() || 'Foreign'
}

export const sentenceGrammarInstructions = `Read the whole target text clause by clause. Give each distinct, useful grammatical construction its own grammarRules entry, including constructions in later clauses. A simple sentence may need one or no rules. For a complex sentence, typically include 3–8 rules when present, and include more if needed. Deduplicate equivalent rules and never add rules just to reach a count.
For each rule, copy the shortest contiguous fragment from the target text that demonstrates it verbatim into "example". In "explanation", explain how the rule works in that fragment. Check that the example actually instantiates the named pattern. Do not use the surrounding context as an example.`

export const wordGrammarInstructions = 'Highlight 1-4 key grammatical patterns.'

export function getSystemPrompt(language: string, targetLanguage: string, type: 'word' | 'sentence'): string {
  const srcLang = getLangName(language)
  const tgtLang = getLangName(targetLanguage)

  const normalizedLanguage = normalizeLanguageCode(language)
  let patternExample = 'V + ...'

  if (normalizedLanguage === 'ja') {
    patternExample = 'V + て + もいい'
  }
  else if (normalizedLanguage === 'zh') {
    patternExample = 'Subject + 正在 + Verb'
  }
  else if (normalizedLanguage === 'ru') {
    patternExample = 'Verb + бы'
  }
  else if (normalizedLanguage === 'en') {
    patternExample = 'Subject + have + V-ed'
  }

  return `You are an expert linguist and a patient ${srcLang} language teacher for ${tgtLang}-speaking students.
Your task is to provide a deep and clear analysis of the text (a word, phrase, or sentence).
If context is provided, use it strictly to accurately translate the target text, but DO NOT include the context in the translation output.

MANDATORY: Return the response STRICTLY as a valid JSON. No markdown formatting (\`\`\`json).
Output STRICT JSON ONLY. Never use backticks for strings.

CRITICAL SCHEMA RULES:
- "grammarRules" MUST be an array of objects. NEVER return an array of strings.
- "vocabulary" MUST be an array of objects. NEVER return an array of strings.
- Always use the key "transcription" (NEVER use "pinyin", "romaji", etc. use "transcription" for all phonetic spelling).
- Always use the key "meaning" inside vocabulary.

Instructions:
1. Translation: Natural, literary (not word-for-word). IT IS CRITICAL THAT THE TRANSLATION IS STRICTLY IN ${tgtLang.toUpperCase()} AND NOT IN ${srcLang.toUpperCase()}.
2. Grammar: ${type === 'sentence' ? sentenceGrammarInstructions : wordGrammarInstructions} Explain each rule concisely in ${tgtLang}.
3. Vocabulary:
   - Provide words in their BASE (DICTIONARY) FORM.
   - If input is a SINGLE word (especially compound/multi-character): break it down into logical parts and explain each in ${tgtLang}.
   - If input is a sentence: extract key words and explain their meaning in this specific context.
   - Ignore simple punctuation and interjections.

JSON Schema:
{
  "transcription": "Transcription of the text",
  "translation": "Natural translation purely in ${tgtLang}",
  "grammarRules": [
    {
      "pattern": "Pattern (e.g. '${patternExample}')",
      "explanation": "Clear explanation of the rule purely in ${tgtLang}",
      "example": "${type === 'sentence' ? 'Verbatim fragment from the target text' : `Short example in original language with translation purely to ${tgtLang}`}"
    }
  ],
  "vocabulary": [
    {
      "word": "Base word (or component part)",
      "transcription": "Transcription",
      "meaning": "Main translation/meaning purely in ${tgtLang}",
      "usageInContext": "Explanation of its role in context purely in ${tgtLang} (if applicable)"
    }
  ]
}`
}
