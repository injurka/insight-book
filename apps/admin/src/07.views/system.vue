<script setup lang="ts">
import { KitPanel, KitStatCard, KitTable } from '@injurka/insight-book-ui-kit'
import { useRepos } from '~/00.plugins/di'
import { useReport } from '~/01.shared/composables/use-report'
import { bytes } from '~/01.shared/lib/report-format'
import ProviderTable from '~/05.modules/reports/provider-table.vue'
import ReportShell from '~/05.modules/reports/report-shell.vue'

const { reports } = useRepos()
const { data, loading, error, load } = useReport(reports.system)
const version = import.meta.env.VITE_APP_VERSION || 'dev'
</script>

<template>
  <ReportShell
    title="Система"
    subtitle="Состояние текущего экземпляра сервера"
    :loading="loading"
    :error="error"
    @refresh="load"
  >
    <template v-if="data">
      <div class="report-kpis">
        <KitStatCard
          label="Основная БД"
          align="left"
          :value="bytes(data.dbBytes)"
          hint="Страницы SQLite"
        />
        <KitStatCard
          label="Файлы"
          align="left"
          :value="bytes(data.storageBytes)"
          :hint="`${data.storage} · обновление раз в 5 мин`"
        />
        <KitStatCard
          label="Сервер"
          align="left"
          :value="data.server"
          :hint="`Админка · ${version}`"
        />
        <KitStatCard
          label="Клиент"
          align="left"
          :value="data.client"
          hint="Версия из конфигурации сервера"
        />
      </div>
      <KitPanel title="Фоновые задачи" subtitle="Последний запуск с момента старта процесса · расписание cron сервера">
        <template #actions>
          <a
            v-if="data.sentry"
            :href="data.sentry"
            target="_blank"
            rel="noopener noreferrer"
          >Ошибки в Sentry ↗</a>
        </template>
        <KitTable v-if="data.jobs.length" aria-label="Фоновые задачи" flush>
          <thead><tr><th>Задача</th><th>Расписание</th><th>Статус</th><th>Завершение</th></tr></thead>
          <tbody>
            <tr v-for="job in data.jobs" :key="job.name">
              <td>{{ job.name }}</td><td><code>{{ job.schedule }}</code></td><td>{{ job.state }}</td><td>{{ job.updated ? new Date(job.updated).toLocaleString('ru-RU') : '—' }}</td>
            </tr>
          </tbody>
        </KitTable>
        <p v-else>
          Планировщик не запущен.
        </p>
        <p v-if="!data.sentry">
          Ссылка на проект Sentry не настроена. На сервере задайте ADMIN_SENTRY_ISSUES_URL.
        </p>
      </KitPanel>
      <KitPanel title="Доступность AI" subtitle="По фактическим запросам за последние 7 дней. Время последней попытки помогает оценить актуальность статуса.">
        <ProviderTable :rows="data.providers" />
      </KitPanel>
      <KitPanel title="Кэш" subtitle="Количество записей в базе">
        <template #actions>
          <RouterLink to="/ai">Эффективность кэша →</RouterLink>
        </template>
        <div class="report-kpis">
          <KitStatCard
            v-for="c in data.caches"
            :key="c.name"
            :label="c.name"
            :value="c.count"
            tone="accent"
          />
        </div>
      </KitPanel>
    </template>
  </ReportShell>
</template>
