<script setup lang="ts">
import { KitPanel, KitStatCard, KitTable } from '@injurka/insight-book-ui-kit'
import { useRepos } from '~/00.plugins/di'
import { useReport } from '~/01.shared/composables/use-report'
import { bytes } from '~/01.shared/lib/report-format'
import { duration } from '~/05.modules/reports/import-format'
import ProviderTable from '~/05.modules/reports/provider-table.vue'
import ReportShell from '~/05.modules/reports/report-shell.vue'

const { reports } = useRepos()
const { data, loading, error, load } = useReport(reports.system)
const targets: Record<string, string> = { 'media': 'Медиа', 'dump': 'Копии', 'dump-source': 'Источник копии' }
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
          <RouterLink to="/imports">Журнал импорта →</RouterLink>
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
      <KitPanel title="Запросы к S3" subtitle="Последние 25 событий за 7 дней · ошибки, повторы и запросы от 2 с. Для чтения указано время до ответа без скачивания файла.">
        <KitTable v-if="data.s3Events.length" aria-label="Запросы к S3" flush>
          <thead>
            <tr><th>Время</th><th>Операция</th><th>Размер</th><th>Время запроса</th><th>Попытки</th><th>Паузы SDK</th><th>HTTP</th><th>Импорт</th></tr>
          </thead>
          <tbody>
            <tr v-for="event in data.s3Events" :key="event.id">
              <td>{{ new Date(event.created).toLocaleString('ru-RU') }}</td>
              <td>{{ targets[event.target] ?? event.target }} · {{ event.operation }}</td>
              <td>{{ event.bytes === null ? '—' : bytes(event.bytes) }}</td>
              <td>{{ duration(event.durationMs) }}</td>
              <td>{{ event.attempts ?? '—' }}</td>
              <td>{{ duration(event.retryDelayMs) }}</td>
              <td>{{ event.status ?? '—' }} {{ event.error }}</td>
              <td>
                <RouterLink v-if="event.jobId" :to="{ path: '/imports', query: { id: event.jobId } }">
                  {{ event.jobId.slice(0, 8) }}{{ event.page ? ` · стр. ${event.page}` : '' }}
                </RouterLink>
                <span v-else>—</span>
              </td>
            </tr>
          </tbody>
        </KitTable>
        <p v-else>
          За последние 7 дней таких запросов не зарегистрировано.
        </p>
      </KitPanel>
      <KitPanel title="Доступность AI" subtitle="По фактическим запросам за последние 7 дней. Время последней попытки помогает оценить актуальность статуса.">
        <ProviderTable :rows="data.providers" />
      </KitPanel>
      <KitPanel class="cache-panel" title="Кэш" subtitle="Количество записей в базе">
        <template #actions>
          <RouterLink to="/ai#cache">Эффективность кэша →</RouterLink>
        </template>
        <dl class="cache-stats">
          <div v-for="cache in data.caches" :key="cache.name">
            <dt>{{ cache.name }}</dt>
            <dd>{{ cache.count.toLocaleString('ru-RU') }}</dd>
          </div>
        </dl>
      </KitPanel>
    </template>
  </ReportShell>
</template>

<style scoped>
.cache-panel {
  container-type: inline-size;
}

.cache-stats {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  border-top: 1px solid var(--border-secondary-color);
  padding-top: 16px;
}

.cache-stats > div {
  display: grid;
  justify-items: center;
  gap: 4px;
}

.cache-stats > div + div {
  border-left: 1px solid var(--border-primary-color);
}

.cache-stats dt {
  font-size: 13px;
  color: var(--fg-secondary-color);
}

.cache-stats dd {
  font-size: 26px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--fg-accent-color);
}

@container (max-width: 480px) {
  .cache-stats {
    grid-auto-flow: row;
    gap: 12px;
    padding-top: 12px;
  }

  .cache-stats > div {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .cache-stats > div + div {
    border-left: 0;
  }

  .cache-stats dd {
    font-size: 18px;
  }
}
</style>
