<script setup lang="ts">
import { KitPanel, KitStatCard, KitTable } from '@injurka/insight-book-ui-kit'
import { useRepos } from '~/00.plugins/di'
import { useReport } from '~/01.shared/composables/use-report'
import ReportShell from '~/05.modules/reports/report-shell.vue'

const { reports } = useRepos()
const { data, loading, error, load } = useReport(reports.retention)
function pct(n: number, total: number) {
  return total ? `${(100 * n / total).toFixed(1)}%` : '—'
}
function duration(minutes: number | null) {
  if (minutes === null)
    return '—'

  if (minutes < 1)
    return '< 1 мин'

  if (minutes < 60)
    return `${Math.round(minutes)} мин`

  return `${(minutes / 60).toFixed(1)} ч`
}
</script>

<template>
  <ReportShell
    title="Удержание"
    subtitle="Возврат в конкретный день после регистрации по событиям продукта · завершённые дни UTC"
    :loading="loading"
    :error="error"
    @refresh="load"
  >
    <template v-if="data">
      <div class="report-kpis">
        <KitStatCard
          align="left"
          label="Регистрации"
          :value="data.overall.size"
          :hint="`${data.since} — ${data.until}`"
        />
        <KitStatCard
          v-for="d in data.overall.days"
          :key="d.day"
          tone="accent"
          align="left"
          :label="`Возврат D${d.day}`"
          :value="pct(d.returned, d.eligible)"
          :hint="d.eligible ? `${d.returned} из ${d.eligible}` : 'Нет завершённых периодов'"
        />
      </div>
      <p>В знаменателе только пользователи, у которых соответствующий день завершён. Окно ограничено сроком хранения событий. Ранняя очистка и неполная история могут занизить показатели.</p>
      <div class="report-pair">
        <KitPanel title="От регистрации до первого действия" subtitle="Медиана среди пользователей с зафиксированным событием">
          <div v-for="a in data.activation" :key="a.label" class="line">
            <span>{{ a.label }} · {{ a.count }} чел.</span><b>{{ duration(a.medianMinutes) }}</b>
          </div>
        </KitPanel>
        <KitPanel title="Где прерывается путь" subtitle="Доля не перешедших к следующему шагу за первые 7 дней, по порядку событий">
          <div v-for="a in data.losses" :key="a.label" class="line">
            <span>{{ a.label }}</span><b>{{ a.lost }} из {{ a.entered }} · {{ pct(a.lost, a.entered) }}</b>
          </div>
        </KitPanel>
      </div>
      <KitPanel
        v-for="part in [{ title: 'Когорты по неделям', subtitle: 'Начало недели — понедельник. Первая и последняя недели могут быть неполными.', rows: data.weeks }, { title: 'Использование функций в день регистрации', subtitle: 'Сравнение с пользователями без события в тот же день. Разница показывает связь и не доказывает причинность.', rows: data.features }]"
        :key="part.title"
        :title="part.title"
        :subtitle="part.subtitle"
      >
        <KitTable v-if="part.rows.length" :aria-label="part.title" flush>
          <thead><tr><th>Группа</th><th>Человек</th><th>D1</th><th>D7</th><th>D30</th></tr></thead>
          <tbody>
            <tr v-for="row in part.rows" :key="row.label">
              <td>{{ row.label }}</td><td>{{ row.size }}</td>
              <td v-for="d in row.days" :key="d.day" :style="{ background: d.eligible ? `rgb(62 133 98 / ${0.06 + 0.29 * d.returned / d.eligible})` : '' }">
                <b>{{ pct(d.returned, d.eligible) }}</b><small v-if="d.eligible">{{ d.returned }} из {{ d.eligible }}</small>
              </td>
            </tr>
          </tbody>
        </KitTable>
        <p v-else>
          За период нет регистраций.
        </p>
      </KitPanel>
    </template>
  </ReportShell>
</template>

<style scoped>
.line {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 14px;
  padding: 10px 0;
}
</style>
