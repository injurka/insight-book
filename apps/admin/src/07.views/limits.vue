<script setup lang="ts">
import { KitEmpty, KitTable } from '@injurka/insight-book-ui-kit'
import { useRepos } from '~/00.plugins/di'
import { useReport } from '~/01.shared/composables/use-report'
import ReportShell from '~/05.modules/reports/report-shell.vue'

const { reports } = useRepos()
const { data, loading, error, load } = useReport(reports.attention)
</script>

<template>
  <ReportShell
    title="Лимиты"
    subtitle="Аккаунты, исчерпавшие дневную квоту токенов или загрузок книг"
    :loading="loading"
    :error="error"
    @refresh="load"
  >
    <KitTable v-if="data?.limitCount" aria-label="Исчерпанные лимиты">
      <thead><tr><th>Пользователь</th><th>Токены</th><th>Загрузки книг</th></tr></thead>
      <tbody>
        <tr v-for="row in data.limits" :key="row.id">
          <td><RouterLink :to="`/users/${row.id}?tab=settings`">{{ row.username }}</RouterLink></td>
          <td :class="{ reached: row.tokenLimit !== null && row.tokens >= row.tokenLimit }">
            {{ row.tokens }} / {{ row.tokenLimit ?? '∞' }}
          </td>
          <td :class="{ reached: row.bookLimit !== null && row.books >= row.bookLimit }">
            {{ row.books }} / {{ row.bookLimit ?? '∞' }}
          </td>
        </tr>
      </tbody>
    </KitTable>
    <KitEmpty v-else title="Никто не исчерпал дневной лимит" icon="mdi:gauge" />
  </ReportShell>
</template>

<style scoped>
.reached {
  font-weight: 700;
  color: var(--fg-danger-color);
}
</style>
