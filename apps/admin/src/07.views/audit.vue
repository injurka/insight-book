<script setup lang="ts">
import { KitBtn, KitEmpty, KitInput, KitPagination, KitSelect, KitTable } from '@injurka/insight-book-ui-kit'
import { computed, ref } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { useListQuery } from '~/01.shared/composables/use-list-query'
import { useReport } from '~/01.shared/composables/use-report'
import ReportShell from '~/05.modules/reports/report-shell.vue'

const { reports } = useRepos()
const query = useListQuery()

const entities: Record<string, string> = {
  user: 'Пользователь',
  book: 'Книга',
  tier: 'Тариф',
  plugin: 'Плагин',
  events: 'События',
  analysis: 'Разбор AI',
}
const actions: Record<string, string> = {
  create: 'Создание',
  delete: 'Удаление',
  update: 'Изменение',
  approved: 'Одобрение',
  rejected: 'Отклонение',
  regenerate: 'Перегенерация',
  cleanup: 'Очистка',
}
const labels: Record<string, string> = {
  role: 'Роль',
  username: 'Имя',
  emailChanged: 'Email изменён',
  passwordChanged: 'Пароль изменён',
  bookLimit: 'Книги',
  tokenLimit: 'Токены',
  subscriptionTier: 'Тариф',
  dailyBookLimit: 'Книги в день',
  dailyTokenLimit: 'Токены в день',
  publicStatus: 'Публикация',
  status: 'Статус',
  price: 'Цена',
  version: 'Версия',
  retentionDays: 'Дней хранения',
  deletedCount: 'Удалено',
}
const entityOptions = [
  { value: '', label: 'Все объекты' },
  ...Object.entries(entities).map(([value, label]) => ({ value, label })),
]
const entity = ref(entityOptions.find(option => option.value === query.read('entity'))?.value ?? '')
const target = ref(query.read('target'))
const page = ref(query.pageNumber())
const filters = ref({ entity: entity.value, target: target.value.trim() })

const { data, error, loading, load } = useReport(() => reports.audit(page.value, filters.value.entity || undefined, filters.value.target || undefined))

const filtered = computed(() => Boolean(filters.value.entity || filters.value.target))

function apply(value: number) {
  page.value = value
  query.replace({ page: value, entity: filters.value.entity || undefined, target: filters.value.target || undefined })
  void load()
}
function search() {
  filters.value = { entity: entity.value, target: target.value.trim() }
  apply(1)
}
function reset() {
  entity.value = ''
  target.value = ''
  search()
}
</script>

<template>
  <ReportShell
    class="audit-page"
    title="Журнал действий"
    subtitle="Действия администраторов с момента включения журнала"
    :error="error"
    :loading="loading"
    @refresh="load"
  >
    <template #controls>
      <form
        id="audit-filters"
        class="audit-filters"
        role="search"
        @submit.prevent="search"
      >
        <KitSelect v-model="entity" :options="entityOptions" aria-label="Тип объекта" />
        <KitInput
          v-model="target"
          aria-label="Идентификатор объекта"
          placeholder="ID или плагин@версия"
          clearable
        />
      </form>
      <KitBtn form="audit-filters" type="submit" :disabled="loading">
        Найти
      </KitBtn>
    </template>
    <KitTable v-if="data?.data.length" aria-label="Журнал изменений">
      <thead><tr><th>Дата и автор</th><th>Объект</th><th>Действие</th><th>Было → стало</th></tr></thead>
      <tbody>
        <tr v-for="row in data.data" :key="row.id">
          <td>{{ row.actor }} #{{ row.actorId }}<small>{{ new Date(`${row.createdAt.replace(' ', 'T')}Z`).toLocaleString('ru-RU') }}</small></td>
          <td>{{ entities[row.entity] }}<small>{{ row.target }}</small></td>
          <td>{{ actions[row.action] ?? row.action }}<small v-if="row.reason">{{ row.reason }}</small></td>
          <td>
            <div v-for="change in row.changes" :key="change.field" class="change">
              <b>{{ labels[change.field] ?? change.field }}</b> · {{ change.before ?? '—' }} → {{ change.after ?? '—' }}
            </div>
          </td>
        </tr>
      </tbody>
    </KitTable>
    <KitEmpty v-else-if="filtered" icon="mdi:history" title="По этим фильтрам записей нет">
      <KitBtn variant="outline" size="sm" @click="reset">
        Сбросить фильтры
      </KitBtn>
    </KitEmpty>
    <KitEmpty v-else icon="mdi:history" title="Записей пока нет" />
    <KitPagination
      v-if="data && data.total > 25"
      :page="page"
      :total-pages="Math.ceil(data.total / 25)"
      @update:page="apply"
    />
  </ReportShell>
</template>

<style scoped>
.audit-page {
  container-type: inline-size;
}

.audit-page :deep(.page-header) {
  align-items: center;
}

.audit-page :deep(.page-header .actions) {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: stretch;
}

.audit-page :deep(.page-header .kit-btn) {
  min-height: 38px;
  font-size: 14px;
  border-radius: 7px;
}

.audit-filters {
  display: grid;
  grid-template-columns: 164px minmax(0, 1fr);
  gap: 8px;
  width: 398px;
}

@container (max-width: 1020px) {
  .audit-page :deep(.page-header .actions),
  .audit-filters {
    width: 100%;
  }
}

@container (max-width: 600px) {
  .audit-page :deep(.page-header .actions) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .audit-filters {
    grid-column: 1 / -1;
  }
}

@container (max-width: 390px) {
  .audit-filters {
    grid-template-columns: minmax(0, 1fr);
  }
}

.change {
  min-width: 220px;
  max-width: 560px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
