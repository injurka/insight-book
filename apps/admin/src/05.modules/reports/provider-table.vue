<script setup lang="ts">
import type { AiReport } from '@injurka/insight-book-contracts'
import { KitTable } from '@injurka/insight-book-ui-kit'

interface Props { rows: AiReport['performance'] }
defineProps<Props>()
function state(row: Props['rows'][number]) {
  if (!row.calls)
    return 'Нет вызовов'

  if ((row.lastError ?? '') > (row.lastOk ?? ''))
    return 'Ошибка'

  return 'Успешно'
}
</script>

<template>
  <KitTable v-if="rows.length" flush aria-label="Ответы провайдеров AI">
    <thead><tr><th>Провайдер</th><th>Модель</th><th>Вызовы</th><th>Ошибки</th><th>Среднее время</th><th>Последняя попытка</th></tr></thead>
    <tbody>
      <tr v-for="row in rows" :key="row.name + row.kind + row.model">
        <td>{{ row.name }}<small>{{ row.kind.toUpperCase() }}</small></td>
        <td>{{ row.model }}</td><td>{{ row.calls }}</td><td>{{ row.errors }}</td><td>{{ row.calls ? `${Math.round(row.latencyMs / row.calls)} мс` : '—' }}</td>
        <td>
          <strong :class="{ bad: state(row) === 'Ошибка' }">{{ state(row) }}</strong>
          <small v-if="row.calls">{{ new Date([row.lastError ?? '', row.lastOk ?? ''].sort()[1]).toLocaleString('ru-RU') }}</small>
        </td>
      </tr>
    </tbody>
  </KitTable>
  <p v-else>
    За период пока нет измерений.
  </p>
</template>

<style scoped>
.bad {
  color: var(--fg-danger-color);
}
</style>
