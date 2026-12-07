export const LLM_ACTION_LABELS: Record<string, string> = {
  analyze_sentence: 'Перевод предложений (ручной)',
  regenerate_word_analysis: 'Перегенерация разбора слова',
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
  analyze_batch: 'Пакетный анализ (оффлайн-синхронизация)',
  analyze_book: 'Анализ книги (жанры, теги)',
  analyze_manga: 'Анализ манги (жанры, теги)',
  dict_examples: 'Генерация примеров (словарь)',
  dict_autofill: 'Автозаполнение карточки (словарь)',
  tts_generation: 'Озвучка (TTS)',
  ocr_layout: 'OCR (распознавание блоков)',
  ocr_refine: 'OCR (улучшение текста)',
  deep_dive_collocations: 'Глубокое погружение (словосочетания)',
  deep_dive_radicals: 'Глубокое погружение (ключи)',
  check_pronunciation_stt: 'Распознавание речи (STT)',
  check_pronunciation_llm: 'Анализ произношения (LLM)',
  chat_ai: 'Свободный вопрос (ИИ-чат)',
  generate_quiz: 'Генерация квиза',
  push_word: 'Push-уведомление (слово дня)',
  push_general: 'Push-уведомление (общее)',
}

export function getLlmActionLabel(action: string): string | null {
  return LLM_ACTION_LABELS[action] ?? null
}
