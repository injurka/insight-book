import type { TokenAction } from '@injurka/insight-book-contracts'

export const LLM_ACTION_LABELS: Record<TokenAction, string> = {
  analyze_sentence: 'Перевод предложения',
  regenerate_word_analysis: 'Повторный разбор слова',
  chinese_sentence_deep_analyze: 'Разбор китайского предложения',
  russian_sentence_deep_analyze: 'Разбор русского предложения',
  dialogue_trainer_chat: 'Диалог в разговорном тренажёре',
  dialogue_stt_transcribe: 'Распознавание речи в тренажёре',
  detective_case_generate: 'Создание детективного дела',
  detective_answer_grade: 'Проверка ответа в детективной игре',
  grammar_generate: 'Генерация материалов по грамматике',
  generate_grammar_test: 'Создание теста по грамматике',
  explain_grammar_rule: 'Объяснение правила грамматики',
  llm_generate: 'Генерация ответа ИИ',
  analyze_batch: 'Пакетный разбор предложений',
  analyze_book: 'Анализ книги (жанры, теги)',
  analyze_manga: 'Анализ манги (жанры, теги)',
  book_metadata: 'Автозаполнение данных книги',
  dict_examples: 'Примеры употребления слова',
  dict_autofill: 'Заполнение словарной карточки',
  tts_generation: 'Озвучивание текста',
  ocr_layout: 'Распознавание текста на странице',
  ocr_refine: 'Уточнение распознанного текста',
  deep_dive_collocations: 'Разбор словосочетаний',
  deep_dive_radicals: 'Разбор ключей иероглифа',
  check_pronunciation_stt: 'Распознавание речи для проверки произношения',
  check_pronunciation_llm: 'Оценка произношения',
  chat_ai: 'Вопрос в чате с ИИ',
  generate_quiz: 'Генерация квиза',
  push_word: 'Уведомление для повторения слова',
  push_general: 'Напоминание о занятии',
}

export function getLlmActionLabel(action: string): string {
  return Object.hasOwn(LLM_ACTION_LABELS, action) ? LLM_ACTION_LABELS[action as TokenAction] : 'Другая операция ИИ'
}
