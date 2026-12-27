import type { Component } from 'vue'
import type { LearningApi } from './learning'

export type UIPosition
  = | 'dictionary:training-modes'
    | 'library:summary'
    | 'book-info:statistics'
    | 'book-info:toc-item'
    | 'reader:toc-item'
    | 'reader:chapter-start'
    | 'reader:header-actions'
    | 'reader:sentence-analysis-actions'
    | 'settings:custom-tab'
    | 'srs-card:toolbar-actions'
    | 'srs-card:below-toolbar'
    | 'word-popover:actions'
    | (string & {})

export interface WordPopoverActionProps {
  word: string
  transcription: string
  translation: string
  pos: string
  language: string
  contextSentence?: string
  isSaved: boolean
  closeMenu: () => void
  closePopover: () => void
}

export interface PluginUIWidget {
  id: string
  position: UIPosition
  component: Component
  props?: Record<string, unknown>
}

export interface InsightBookPluginEventBus {
  on: (event: string, callback: (data: unknown) => void) => void
  off: (event: string, callback: (data: unknown) => void) => void
  emit: (event: string, data?: unknown) => void
}

export interface PluginHttpRequestOptions {
  method?: string
  body?: BodyInit | Record<string, unknown> | null
  headers?: Record<string, string>
  params?: Record<string, unknown>
  query?: Record<string, unknown>
  withLlm?: boolean
  silentErrors?: boolean
  signal?: AbortSignal
}

export interface PluginLlmMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface PluginLlmGeneratePayload {
  action?: string
  prompt?: string
  systemPrompt?: string
  messages?: PluginLlmMessage[]
  json?: boolean
  temperature?: number
}

export interface PluginLlmGenerateResult<T = unknown> {
  success: boolean
  data?: T
  text?: string
  usage?: unknown
}

export type ReviewGrade = 1 | 2 | 3 | 4

export function assertReviewGrade(grade: number): asserts grade is ReviewGrade {
  if (!Number.isInteger(grade) || grade < 1 || grade > 4)
    throw new RangeError('Review grade must be 1–4')
}

export interface InsightBookPluginApiFacade {
  /** Универсальный метод выполнения HTTP-запросов к API бэкенда через клиент приложения */
  request: <T = unknown>(endpoint: string, options?: PluginHttpRequestOptions) => Promise<T>

  /** Методы генерации через LLM (AI) */
  llm: {
    generate: <T = unknown>(payload: PluginLlmGeneratePayload, options?: Pick<PluginHttpRequestOptions, 'signal'>) => Promise<PluginLlmGenerateResult<T>>
  }

  /** Методы словаря пользователя */
  dictionary: {
    getWords: () => Promise<unknown[]>
    getCharacterCandidates: (language: string, characters: string) => Promise<{ id: number, word: string }[]>
    /** Получить карточки, которые SRS назначил к повторению для языка. */
    getDueWords: (language: string) => Promise<unknown[]>
    updateWordStats: (id: number, score: ReviewGrade) => Promise<void>
    submitGrade: (wordId: number, grade: ReviewGrade) => Promise<void>
  }

  /** Методы читалки */
  reader: {
    getCurrentBook: () => Promise<unknown | null> | (unknown | null)
  }

  /** Методы пользователя */
  user: {
    /** Stable server and account identity. No persistent user data without a scope. */
    getStorageScope?: () => string | null
    getProfile: () => Promise<unknown | null> | (unknown | null)
  }

  /** Прямой доступ к клиенту API приложения (все зарегистрированные контроллеры и ручки) */
  client?: Record<string, unknown>
}

/** Host-owned interactions for tokenized text outside a book. */
export interface PluginTextAnalysis {
  overlay: Component
  useSelection: (language: () => string) => {
    onPointerDown: (event: MouseEvent | TouchEvent, fallbackText?: string) => void
    onPointerUp: () => void
    onWordClick: (event: MouseEvent) => void
    isActiveToken: (sentence: number, token: number) => boolean
  }
}

export interface InsightBookPluginContext {
  textAnalysis?: PluginTextAnalysis
  learning?: LearningApi
  /** Уникальный идентификатор плагина, которому выдан этот контекст */
  pluginId?: string
  /** Показать уведомление пользователю */
  notify: (message: string, type?: 'info' | 'success' | 'warning' | 'error') => void
  /** Добавляет элемент в главное навигационное меню приложения */
  addNavigationItem: (item: { title: string, titleKey?: string, icon?: string, routeName: string }) => void
  /** Регистрация UI виджета в точке расширения */
  registerUIWidget: (position: UIPosition, id: string, component: Component, props?: Record<string, unknown>) => void
  /** Отмена регистрации UI виджета */
  unregisterUIWidget: (id: string) => void
  /** Канал связи между плагинами и основной системой */
  events: InsightBookPluginEventBus
  /** Текущая локаль приложения (например, 'ru', 'en') */
  locale: string
  /** Зарегистрировать локализацию для плагина */
  registerTranslations: (messages: Record<string, unknown>) => void
  /** Стабильный контракт API приложения (Facade) */
  api: InsightBookPluginApiFacade
}

export interface InsightBookPluginManifest {
  id: string
  name: string
  version: string
  description?: string
  icon?: string
  source?: string
  styleUrl?: string
  entryUrl: string
}

export interface InsightBookPlugin {
  /** Уникальный идентификатор плагина (kebab-case) */
  id: string
  /** Отображаемое название плагина */
  name: string
  /** Версия плагина */
  version: string
  /** Краткое описание плагина */
  description?: string
  /** Иконка плагина (например, mdi:book) */
  icon?: string

  /**
   * Страницы, предоставляемые плагином.
   * Ключ: путь маршрута относительно `/plugin/:pluginId/` (используйте 'index' для корня плагина)
   * Значение: Vue-компонент
   */
  pages?: Record<string, Component>

  /**
   * Полноэкранные страницы: хост рендерит их без основного layout
   * (без заголовка приложения и safe-area отступов, edge-to-edge),
   * а на мобильных (Android) скрывает системные панели на время просмотра.
   */
  immersive?: boolean

  /**
   * Ориентация экрана на мобильных (Android) во время просмотра страниц плагина:
   * 'landscape' — только горизонтальная, 'portrait' — только вертикальная.
   * При уходе со страницы ориентация возвращается к системной.
   * Применяется только для страниц с `immersive: true`.
   */
  orientation?: 'landscape' | 'portrait'

  /** Хук жизненного цикла: вызывается при активации плагина */
  activate?: (ctx: InsightBookPluginContext) => void | Promise<void>

  /** Хук жизненного цикла: вызывается при деактивации плагина */
  deactivate?: (ctx: InsightBookPluginContext) => void | Promise<void>
}
