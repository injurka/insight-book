<script setup lang="ts">
import type { ImportDiagnostic } from '@injurka/insight-book-contracts'
import { Icon } from '@iconify/vue'
import { KitBadge, KitBtn, KitTable } from '@injurka/insight-book-ui-kit'
import { ref } from 'vue'
import { bytes } from '~/01.shared/lib/report-format'
import { duration, kinds, stageLabel, timings } from './import-format'

interface Props { rows: ImportDiagnostic[] }
defineProps<Props>()
const expanded = ref('')

function progress(row: ImportDiagnostic) {
  if (row.total === null)
    return '—'

  const unit = row.kind === 'dictionary' ? 'строк' : row.kind === 'plugin' ? 'файлов' : 'стр.'
  const count = row.saved === null ? row.total : `${row.saved} / ${row.total}`

  return `${count} ${unit}`
}
</script>

<template>
  <KitTable class="imports" aria-label="Журнал импорта">
    <thead>
      <tr><th>Загрузка</th><th>Обновлено</th><th>Этап</th><th>Объём</th><th>Длительность</th></tr>
    </thead>
    <tbody>
      <template v-for="row in rows" :key="row.id">
        <tr class="summary">
          <td>
            <KitBtn
              size="sm"
              variant="outline"
              :aria-expanded="expanded === row.id"
              @click="expanded = expanded === row.id ? '' : row.id"
            >
              <Icon :icon="expanded === row.id ? 'mdi:chevron-down' : 'mdi:chevron-right'" />
              {{ kinds[row.kind] }} {{ row.format?.toUpperCase() }}
            </KitBtn>
            <small v-if="row.bookId">Книга №{{ row.bookId }}</small>
          </td>
          <td>{{ new Date(row.updated).toLocaleString('ru-RU') }}</td>
          <td>
            <KitBadge :variant="row.stage === 'done' ? 'success' : row.stage === 'failed' ? 'danger' : 'accent'" pill>
              {{ stageLabel(row.stage, row.kind) }}
            </KitBadge>
            <small v-if="row.attempt && row.attempt > 1">Попытка {{ row.attempt }}</small>
            <small v-if="row.error">{{ row.error }}</small>
            <small v-else-if="row.writeErrors">Ошибок записи · {{ row.writeErrors }}</small>
          </td>
          <td>
            <template v-if="row.size !== null">
              <span v-if="row.received !== null && row.received < row.size">{{ bytes(row.received) }} / </span>{{ bytes(row.size) }}
            </template>
            <small v-if="row.total !== null">{{ progress(row) }}</small>
          </td>
          <td><span class="mobile-label">Длительность · </span>{{ duration(row.started === null ? null : row.updated - row.started) }}</td>
        </tr>
        <tr v-if="expanded === row.id">
          <td colspan="5" class="details">
            <p>ID для поиска в Portainer · <code>{{ row.id }}</code></p>
            <p v-if="row.error">
              Последняя ошибка · {{ row.errorStage ? stageLabel(row.errorStage, row.kind) : 'Обработка' }} · {{ row.error }}
            </p>
            <p v-if="row.overlapsDump">
              Во время импорта выполнялось резервное копирование.
            </p>
            <p v-if="row.writes || row.writeErrors || row.kind === 'manga'">
              Хранилище · {{ row.storage }} · Успешных записей {{ row.writes ?? 0 }} · Ошибок {{ row.writeErrors ?? 0 }}
            </p>
            <dl>
              <div v-for="[label, ms] in timings(row)" :key="label">
                <dt>{{ label }}</dt>
                <dd>{{ duration(ms) }}</dd>
              </div>
            </dl>
          </td>
        </tr>
      </template>
    </tbody>
  </KitTable>
</template>

<style scoped>
small {
  display: block;
  margin-top: 4px;
  color: var(--fg-secondary-color);
}
.details {
  white-space: normal;
  background: var(--bg-secondary-color);
}
code {
  user-select: all;
  overflow-wrap: anywhere;
}
p {
  margin: 4px 0;
}
dl {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 12px;
  margin: 16px 0 4px;
}
dt {
  font-size: 0.875rem;
  color: var(--fg-secondary-color);
}
dd {
  margin: 4px 0 0;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.mobile-label {
  display: none;
}
.imports {
  container-type: inline-size;
}

@container (max-width: 720px) {
  .imports :deep(table),
  tbody,
  tr,
  td {
    display: block;
  }
  thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .details {
    width: 100%;
    box-sizing: border-box;
  }
  .summary {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 8px;
    padding: 14px;
    border-bottom: 1px solid var(--border-secondary-color);
  }
  .imports .summary > td {
    border: 0;
    padding: 0;
    overflow-wrap: anywhere;
  }
  .summary > :nth-child(3) {
    grid-area: 1 / 2;
    text-align: right;
  }
  .summary > :nth-child(4) {
    text-align: right;
  }
  .summary > :last-child {
    grid-column: 1 / -1;
  }
  .mobile-label {
    display: inline;
  }
  dl {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
