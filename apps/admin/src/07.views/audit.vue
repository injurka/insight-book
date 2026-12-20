<script setup lang="ts">
import { KitBtn, KitEmpty, KitPagination, KitTable } from '@injurka/insight-book-ui-kit'
import { ref } from 'vue'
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
const entity = ref(query.read('entity'))
const target = ref(query.read('target'))
const page = ref(query.pageNumber())
const { data, error, loading, load } = useReport(() => reports.audit(page.value, entity.value || undefined, target.value.trim() || undefined))
function apply(value: number) {
  page.value = value
  query.replace({ page: value, entity: entity.value || undefined, target: target.value.trim() || undefined })
  void load()
}
</script>

<template>
  <ReportShell
    title="Журнал действий"
    subtitle="Действия администраторов с момента включения журнала"
    :error="error"
    :loading="loading"
    @refresh="apply(page)"
  >
    <template #controls>
      <form class="report-controls" @submit.prevent="apply(1)">
        <select v-model="entity" aria-label="Тип объекта">
          <option value="">
            Все объекты
          </option><option v-for="(label, key) in entities" :key="key" :value="key">
            {{ label }}
          </option>
        </select>
        <input v-model="target" aria-label="Идентификатор объекта" placeholder="ID или плагин@версия">
        <KitBtn type="submit" size="sm">
          Найти
        </KitBtn>
      </form>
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
.change {
  min-width: 220px;
  max-width: 560px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
