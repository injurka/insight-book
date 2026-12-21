<script setup lang="ts">
import type { ImportDiagnostic } from '@injurka/insight-book-contracts'
import { Icon } from '@iconify/vue'
import { KitBadge, KitBtn, KitTable } from '@injurka/insight-book-ui-kit'
import { computed, ref } from 'vue'
import { bytes } from '~/01.shared/lib/report-format'
import ImportDetails from './import-details.vue'
import { duration, importProgress, kinds, stageLabel, stageVariant } from './import-format'

interface Props { rows: ImportDiagnostic[] }
const props = defineProps<Props>()
const expanded = ref('')
const entries = computed(() => props.rows.map(row => ({ row, progress: importProgress(row) })))
</script>

<template>
  <KitTable class="imports" aria-label="Журнал импорта">
    <thead>
      <tr><th>Загрузка</th><th>Этап</th><th>Прогресс</th><th>Длительность</th><th>Обновлено</th></tr>
    </thead>
    <tbody>
      <template v-for="{ row, progress } in entries" :key="row.id">
        <tr class="summary" :class="{ expanded: expanded === row.id }">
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
            <small v-if="row.size !== null || row.bookId">
              {{ row.size === null ? '' : bytes(row.size) }}
              <template v-if="row.bookId">{{ row.size === null ? '' : ' · ' }}Книга №{{ row.bookId }}</template>
            </small>
          </td>
          <td>
            <KitBadge :variant="stageVariant(row.stage)" pill>
              {{ stageLabel(row.stage, row.kind) }}
            </KitBadge>
            <small v-if="row.attempt && row.attempt > 1">Попытка {{ row.attempt }}</small>
            <small v-if="row.error">{{ row.error }}</small>
            <small v-else-if="row.writeErrors">Ошибок записи · {{ row.writeErrors }}</small>
          </td>
          <td class="progress">
            <div>
              {{ progress.label }}
              <strong v-if="progress.percent !== null">{{ progress.percent }}%</strong>
            </div>
            <progress
              v-if="progress.percent !== null"
              :aria-label="stageLabel(row.stage, row.kind)"
              :value="progress.percent"
              max="100"
            />
          </td>
          <td><span class="mobile-label">Длительность</span>{{ duration(row.started === null ? null : row.updated - row.started) }}</td>
          <td>{{ new Date(row.updated).toLocaleTimeString('ru-RU') }}<small>{{ new Date(row.updated).toLocaleDateString('ru-RU') }}</small></td>
        </tr>
        <tr v-if="expanded === row.id">
          <td colspan="5" class="details">
            <ImportDetails :row="row" />
          </td>
        </tr>
      </template>
    </tbody>
  </KitTable>
</template>

<style scoped>
.imports {
  container-type: inline-size;
  font-variant-numeric: tabular-nums;
}
small {
  display: block;
  margin-top: 4px;
  color: var(--fg-secondary-color);
  overflow-wrap: anywhere;
}
.imports tr > .details {
  max-width: none;
}
.imports .expanded,
.imports tr > .details {
  background: var(--bg-secondary-color);
}
.imports .summary .kit-btn,
.imports .summary .badge {
  white-space: normal;
}
.progress {
  width: 25%;
}
.progress div {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
progress {
  display: block;
  margin-top: 5px;
  width: 100%;
  height: 9px;
  accent-color: var(--fg-accent-color);
}
.mobile-label {
  display: none;
}
@container (max-width: 760px) {
  .imports :deep(table),
  tbody,
  tr,
  td {
    display: block;
  }
  .details {
    width: 100%;
    box-sizing: border-box;
  }
  thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .summary {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    padding: 14px;
    border-bottom: 1px solid var(--border-secondary-color);
  }
  .imports .summary > td {
    padding: 0;
    border: 0;
    overflow-wrap: anywhere;
  }
  .summary > :nth-child(2),
  .summary > :last-child {
    text-align: right;
  }
  .progress {
    grid-column: 1 / -1;
    width: 100%;
  }
  .mobile-label {
    display: block;
    color: var(--fg-secondary-color);
    font-size: 12px;
  }
}
</style>
