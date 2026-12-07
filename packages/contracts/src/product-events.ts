export const USER_EVENTS_RETENTION_DAYS = 90
export const MAX_EVENTS_PER_BATCH = 50
export const MAX_META_KEYS = 8
export const MAX_META_STRING_LENGTH = 80

export type ProductEventCategory = 'auth' | 'library' | 'reader' | 'ai' | 'learning'

export interface ProductEventDefinition {
  name: string
  category: ProductEventCategory
  label: string
}

export const PRODUCT_EVENT_CATALOG = [
  // Auth & App
  { name: 'register_success', category: 'auth', label: 'Регистрация аккаунта' },
  { name: 'login_success', category: 'auth', label: 'Вход в аккаунт' },
  { name: 'onboarding_completed', category: 'auth', label: 'Завершение онбординга' },
  { name: 'onboarding_skipped', category: 'auth', label: 'Пропуск онбординга' },
  { name: 'pwa_installed', category: 'auth', label: 'Установка PWA' },
  { name: 'push_subscribed', category: 'auth', label: 'Подписка на Push-уведомления' },
  { name: 'limits_page_viewed', category: 'auth', label: 'Просмотр страницы лимитов' },

  // Library & Catalog
  { name: 'book_uploaded', category: 'library', label: 'Загрузка своей книги' },
  { name: 'custom_manga_created', category: 'library', label: 'Создание манги' },
  { name: 'public_book_search', category: 'library', label: 'Поиск в публичном каталоге' },
  { name: 'public_book_downloaded', category: 'library', label: 'Скачивание публичной книги' },
  { name: 'book_sync_started', category: 'library', label: 'Оффлайн-синхронизация книги' },
  { name: 'book_deleted', category: 'library', label: 'Удаление книги' },

  // Reader
  { name: 'book_opened', category: 'reader', label: 'Открытие книги в читалке' },
  { name: 'reading_session_ended', category: 'reader', label: 'Завершение сессии чтения' },
  { name: 'parallel_view_toggled', category: 'reader', label: 'Параллельный перевод в читалке' },
  { name: 'tts_played', category: 'reader', label: 'Озвучивание текста (TTS)' },

  // AI & Lexical Analysis
  { name: 'ai_analyze', category: 'ai', label: 'AI-разбор предложения' },
  { name: 'ai_word_lookup', category: 'ai', label: 'AI-разбор слова' },
  { name: 'page_analysis_started', category: 'ai', label: 'Пакетный анализ страницы' },
  { name: 'vocabulary_analysis_started', category: 'ai', label: 'Анализ словаря книги' },
  { name: 'book_full_analysis_started', category: 'ai', label: 'Полный анализ книги' },
  { name: 'llm_chat_sent', category: 'ai', label: 'Сообщение в AI-чате' },
  { name: 'pronunciation_checked', category: 'ai', label: 'Проверка произношения' },
  { name: 'word_analysis_feedback', category: 'ai', label: 'Оценка AI-разбора слова' },
  { name: 'custom_llm_enabled', category: 'ai', label: 'Настройка своего LLM' },
  { name: 'limit_reached', category: 'ai', label: 'Достигнут дневной лимит' },

  // Dictionary, Highlights, SRS, Quizzes & Plugins
  { name: 'word_saved_to_dict', category: 'learning', label: 'Сохранение слова в словарь' },
  { name: 'deck_created', category: 'learning', label: 'Создание колоды слов' },
  { name: 'highlight_created', category: 'learning', label: 'Создание заметки/хайлайта' },
  { name: 'quote_practice_completed', category: 'learning', label: 'Практика по цитате' },
  { name: 'srs_training_started', category: 'learning', label: 'Старт SRS-тренировки' },
  { name: 'srs_training_finished', category: 'learning', label: 'Завершение SRS-тренировки' },
  { name: 'anki_export_downloaded', category: 'learning', label: 'Экспорт колоды в Anki' },
  { name: 'quiz_completed', category: 'learning', label: 'Прохождение квиза' },
  { name: 'plugin_installed', category: 'learning', label: 'Установка плагина' },
  { name: 'plugin_opened', category: 'learning', label: 'Открытие плагина' },
  { name: 'plugin_uninstalled', category: 'learning', label: 'Удаление плагина' },
] as const satisfies readonly ProductEventDefinition[]

export type ProductEventName = (typeof PRODUCT_EVENT_CATALOG)[number]['name']

export type EventMetaPrimitive = string | number | boolean | null
export type EventMetaRecord = Record<string, EventMetaPrimitive>

const ALLOWED_EVENT_SET = new Set<string>(PRODUCT_EVENT_CATALOG.map(e => e.name))

export function isAllowedProductEvent(event: string): event is ProductEventName {
  return ALLOWED_EVENT_SET.has(event)
}
