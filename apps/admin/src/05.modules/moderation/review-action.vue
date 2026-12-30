<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { KitBtn, KitError, KitSkeleton, KitTable } from '@injurka/insight-book-ui-kit'
import { computed, ref, useTemplateRef } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { resolveMediaUrl } from '~/01.shared/lib/api'
import { bytes } from '~/01.shared/lib/report-format'
import { useQueues } from '~/01.shared/store/queues.store'

interface Props { bookId?: number, pluginId?: string, version?: string, title: string, status?: string }
const props = defineProps<Props>()
const emit = defineEmits<{ done: [message: string] }>()
const { admin, reports } = useRepos()
const queues = useQueues()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const book = ref<Awaited<ReturnType<typeof reports.book>>>()
const plugin = ref<Awaited<ReturnType<typeof reports.plugin>>>()
const history = ref<Awaited<ReturnType<typeof reports.audit>>>()
const reason = ref('')
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const entity = props.bookId ? 'book' : 'plugin'
const target = props.bookId ? String(props.bookId) : `${props.pluginId}@${props.version}`
const decisions: Record<string, string> = { approved: 'Одобрено', rejected: 'Отклонено', delete: 'Удалено' }
const reviewTitle = computed(() => book.value?.title ?? props.title)
const published = computed(() => book.value ? book.value.publicStatus === 'public' : props.status === 'approved')

async function open() {
  dialog.value?.showModal()
  loading.value = true
  error.value = ''
  reason.value = ''
  plugin.value = undefined
  book.value = undefined
  history.value = undefined

  try {
    history.value = await reports.audit(1, entity, target)

    if (props.bookId)
      book.value = await reports.book(props.bookId)
    else if (props.pluginId && props.version)
      plugin.value = await reports.plugin(props.pluginId, props.version)
  }
  catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Не удалось получить данные'
  }
  finally { loading.value = false }
}
function submitDecision(status: 'approved' | 'rejected', note?: string) {
  if (props.bookId && book.value)
    return admin.setBookStatus(props.bookId, { status, revision: book.value.revision, reason: note })

  if (props.pluginId && props.version) {
    return admin.setPluginStatus(
      props.pluginId,
      props.version,
      status,
      note,
    )
  }

  throw new Error('Откройте проверку заново.')
}
async function decide(status: 'approved' | 'rejected') {
  if (saving.value)
    return

  const note = status === 'rejected' ? reason.value.trim() : undefined

  if (status === 'rejected' && !note) {
    error.value = 'Укажите причину отклонения'

    return
  }

  saving.value = true

  try {
    await submitDecision(status, note)
    dialog.value!.close()
    void queues.refresh()
    emit('done', `${reviewTitle.value} · ${decisions[status]}`)
  }
  catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Не удалось сохранить решение'
  }
  finally { saving.value = false }
}
</script>

<template>
  <KitBtn
    size="sm"
    variant="outline"
    :disabled="loading"
    @click="open"
  >
    <Icon icon="mdi:eye-outline" />Проверить
  </KitBtn>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="review"
      :aria-label="reviewTitle"
      @cancel="saving && $event.preventDefault()"
    >
      <header>
        <h2>{{ reviewTitle }} {{ version ? `v${version}` : '' }}</h2><KitBtn
          variant="ghost"
          icon
          :disabled="saving"
          aria-label="Закрыть"
          @click="dialog?.close()"
        >
          <Icon icon="mdi:close" />
        </KitBtn>
      </header>
      <KitSkeleton v-if="loading" height="180px" />
      <template v-else>
        <section v-if="book">
          <div class="summary">
            <img
              v-if="book.coverUrl"
              :src="resolveMediaUrl(book.coverUrl) ?? undefined"
              alt="Обложка"
              class="cover"
            >
            <div>
              <b>{{ book.type.toUpperCase() }} · {{ book.language }} · {{ book.totalPages }} стр.</b>
              <p v-if="book.author">
                Автор · {{ book.author }}
              </p>
              <p v-if="book.series">
                Серия · {{ book.series }} <span v-if="book.seriesNumber != null">№ {{ book.seriesNumber }}</span>
              </p>
              <p>Текст и файлы книги · {{ bytes(book.bytes) }}</p>
            </div>
          </div>
          <p v-if="book.difficulty">
            Уровень · {{ book.difficulty }}
          </p>
          <p v-if="book.tags.length">
            Теги · {{ book.tags.join(', ') }}
          </p>
          <template v-for="(text, lang) in book.description" :key="lang">
            <p v-if="text">
              <b>Аннотация ({{ lang }})</b> {{ text }}
            </p>
          </template>
          <details v-for="(page, index) in book.pages" :key="page.number" :open="index === 0">
            <summary>Страница {{ page.number }}</summary>
            <img v-if="page.image" :src="page.image" alt="Предпросмотр страницы">
            <p>{{ page.text || (!page.image ? 'Нет текста для предпросмотра' : '') }}</p>
          </details>
          <p v-if="!book.pages.length">
            Нет страниц для предпросмотра.
          </p>
        </section>
        <section v-if="plugin">
          <b>{{ plugin.previous ? `Сравнение с опубликованной версией ${plugin.previous}` : 'Манифест версии' }}</b>
          <p>Заявленные разрешения · {{ plugin.permissions.join(', ') || 'не указаны' }}</p>
          <p v-if="plugin.previous">
            Ранее · {{ plugin.previousPermissions.join(', ') || 'не указаны' }}
          </p>
          <KitTable aria-label="Изменения manifest.json">
            <thead>
              <tr>
                <th>Поле</th><th v-if="plugin.previous">
                  Было
                </th><th>Сейчас</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="field in plugin.fields" :key="field.key">
                <td>{{ field.key }}</td><td v-if="plugin.previous">
                  {{ field.before ?? '—' }}
                </td><td>{{ field.after ?? '—' }}</td>
              </tr>
            </tbody>
          </KitTable>
        </section>
        <section v-if="history">
          <h3>История решений</h3>
          <p v-if="!history.total">
            Решений пока нет.
          </p>
          <p v-for="row in history.data.slice(0, 4)" :key="row.id">
            {{ row.createdAt }} UTC · {{ row.actor }} · {{ decisions[row.action] ?? row.action }} {{ row.reason ? `— ${row.reason}` : '' }}
          </p>
          <RouterLink v-if="history.total > 4" :to="{ name: 'audit', query: { entity, target } }">Все решения</RouterLink>
        </section>
        <label v-if="status !== 'rejected'" class="report-controls">Причина отклонения или снятия с публикации
          <textarea
            v-model="reason"
            maxlength="500"
            rows="2"
            placeholder="Сохранится в журнале модерации"
          />
        </label>
        <KitError v-if="error" :message="error" />
        <footer>
          <KitBtn
            v-if="status !== 'rejected'"
            variant="ghost-danger"
            :disabled="saving || (!!bookId && !book)"
            @click="decide('rejected')"
          >
            {{ published ? 'Снять с публикации' : 'Отклонить' }}
          </KitBtn>
          <KitBtn
            v-if="!published"
            variant="success"
            :disabled="saving || (!book && !plugin)"
            @click="decide('approved')"
          >
            Одобрить
          </KitBtn>
        </footer>
      </template>
    </dialog>
  </Teleport>
</template>

<style scoped>
.review {
  width: min(720px, 94vw);
  max-height: 90dvh;
  margin: auto;
  border: 1px solid var(--border-primary-color);
  border-radius: 16px;
  background: var(--bg-primary-color);
  color: var(--fg-primary-color);
  padding: 20px;
  overscroll-behavior: contain;
  overflow-wrap: anywhere;
  font-size: 14px;
}
.review::backdrop {
  background: #29221776;
}
header,
footer,
.summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
h2 {
  font-size: 20px;
}
footer {
  justify-content: flex-end;
  flex-wrap: wrap;
  margin-top: 12px;
}
.summary {
  justify-content: start;
}
section,
label {
  padding: 16px 0;
  border-top: 1px solid var(--border-secondary-color);
  margin-top: 12px;
}
p {
  margin: 8px 0;
  white-space: pre-wrap;
  line-height: 1.55;
}
summary {
  cursor: pointer;
  font-weight: 600;
  padding: 12px 0;
}
img {
  max-width: 100%;
  max-height: 52vh;
}
.cover {
  max-width: 100px;
  max-height: 130px;
}
textarea {
  width: 100%;
  resize: vertical;
}
td {
  max-width: 280px;
  min-width: 120px;
  white-space: pre-wrap;
}
</style>
