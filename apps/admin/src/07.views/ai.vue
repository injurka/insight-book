<script setup lang="ts">
import { KitPanel, KitStatCard, KitTable, KitTabs } from '@injurka/insight-book-ui-kit'
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useRepos } from '~/00.plugins/di'
import { useListQuery } from '~/01.shared/composables/use-list-query'
import { useReport } from '~/01.shared/composables/use-report'
import { formatCost, formatTokens, getLlmActionLabel } from '~/03.domain/user'
import ProviderTable from '~/05.modules/reports/provider-table.vue'
import ReportShell from '~/05.modules/reports/report-shell.vue'
import ReportTrend from '~/05.modules/reports/report-trend.vue'

const { reports } = useRepos()
const query = useListQuery()
const route = useRoute()
const periods = [7, 30, 90].map(value => ({ value, label: `${value} дн.` }))
const days = ref(periods.find(p => p.value === Number(query.read('days')))?.value ?? 30)
const { data, error, loading, load } = useReport(() => reports.ai(days.value))
const totals = computed(() => data.value?.performance.reduce((acc, p) => ({ calls: acc.calls + p.calls, errors: acc.errors + p.errors, ms: acc.ms + p.latencyMs }), { calls: 0, errors: 0, ms: 0 }))
const sections = computed(() => [
  { title: 'По операциям', actions: true, rows: data.value?.actions },
  { title: 'Пользователи с наибольшими расходами · топ-20', rows: data.value?.users },
  { title: 'По моделям', rows: data.value?.models },
  { title: 'По провайдерам', rows: data.value?.providers },
])
watch(days, () => {
  query.replace({ days: days.value })
  void load()
})
watch(data, async () => {
  if (route.hash === '#providers' || route.hash === '#cache') {
    await nextTick()
    document.getElementById(route.hash.slice(1))?.scrollIntoView()
  }
})
</script>

<template>
  <ReportShell
    title="Расходы на AI"
    subtitle="Оценка в USD по текущим ценам моделей и учтённым токенам · UTC"
    :error="error"
    :loading="loading"
    @refresh="load"
  >
    <template #controls>
      <KitTabs
        v-model="days"
        :items="periods"
        aria-label="Период расходов"
        variant="segmented"
        size="sm"
      />
    </template>
    <template v-if="data">
      <div class="report-kpis">
        <KitStatCard
          align="left"
          label="Расходы за период"
          :value="formatCost(data.cost)"
          :hint="`${data.since} — ${data.today}`"
          tone="accent"
        />
        <KitStatCard
          align="left"
          label="На активного пользователя"
          :value="data.activeUsers ? formatCost(data.cost / data.activeUsers) : '—'"
          :hint="`Активных за период · ${data.activeUsers}`"
        />
        <KitStatCard
          align="left"
          label="С начала месяца"
          :value="formatCost(data.monthCost)"
          hint="Включая текущий день"
        />
        <KitStatCard
          align="left"
          label="Прогноз на месяц"
          :value="formatCost(data.forecast)"
          hint="По среднему расходу в день"
          tone="warning"
        />
      </div>
      <p v-if="data.unpriced.length" class="warning">
        Оценка неполная. Нет цены для моделей {{ data.unpriced.join(', ') }}.
      </p>
      <ReportTrend metric="cost" :points="data.trend" />
      <div class="report-pair">
        <KitPanel v-for="section in sections" :key="section.title" :title="section.title">
          <KitTable v-if="section.rows?.length" flush :aria-label="section.title">
            <thead><tr><th>Название</th><th>Токены</th><th>Стоимость</th></tr></thead>
            <tbody>
              <tr v-for="row in section.rows" :key="row.key">
                <td>
                  <RouterLink v-if="row.userId" :to="`/users/${row.userId}`">{{ row.key }}</RouterLink>
                  <span v-else-if="section.actions" :title="row.key">{{ getLlmActionLabel(row.key) }}</span>
                  <span v-else>{{ row.key === 'custom' ? 'Свой провайдер' : row.key === 'unknown' ? 'Неизвестно' : row.key }}</span>
                </td>
                <td>{{ formatTokens(row.tokens) }}</td><td>{{ formatCost(row.cost) }}</td>
              </tr>
            </tbody>
          </KitTable>
          <p v-else>
            Нет расходов за период.
          </p>
        </KitPanel>
      </div>
      <p>Для старых записей провайдер неизвестен. Пользовательские подключения показаны отдельно. Итоговая стоимость может отличаться от счёта провайдера.</p>
      <KitPanel id="providers" title="Ответы провайдеров" :subtitle="totals?.calls ? `${totals.calls} попыток · ошибок ${totals.errors} · в среднем ${Math.round(totals.ms / totals.calls)} мс` : 'Учитываются в том числе повторные попытки'">
        <ProviderTable :rows="data.performance" />
      </KitPanel>
      <KitPanel id="cache" title="Кэш разборов и озвучки" subtitle="Экономия оценена по средней цене вызова той же операции. Для пакетных разборов учитываются отдельные фразы без оценки стоимости.">
        <KitTable v-if="data.cache.length" flush aria-label="Эффективность кэша">
          <thead><tr><th>Операция</th><th>Попадания</th><th>Промахи</th><th>Доля попаданий</th><th>Экономия</th></tr></thead>
          <tbody>
            <tr v-for="row in data.cache" :key="row.action">
              <td>{{ getLlmActionLabel(row.action) }}</td><td>{{ row.hits }}</td><td>{{ row.misses }}</td><td>{{ (100 * row.hits / (row.hits + row.misses)).toFixed(1) }}%</td><td>{{ row.saved === null ? '—' : formatCost(row.saved) }}</td>
            </tr>
          </tbody>
        </KitTable>
        <p v-else>
          Пока нет обращений к кэшу.
        </p>
      </KitPanel>
      <p>Первые измерения ответов и кэша за период · {{ data.measuredSince ?? 'нет данных' }}. До установки обновления эти показатели не собирались.</p>
    </template>
  </ReportShell>
</template>

<style scoped>
.warning {
  background: #f6e5c7;
  color: #714710;
  padding: 12px;
  border-radius: 8px;
}
#providers {
  scroll-margin-top: 70px;
}
</style>
