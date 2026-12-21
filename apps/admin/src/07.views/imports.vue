<script setup lang="ts">
import { KitBtn, KitEmpty, KitInput, KitPagination, KitSelect } from '@injurka/insight-book-ui-kit'
import { ref } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { useListQuery } from '~/01.shared/composables/use-list-query'
import { useReport } from '~/01.shared/composables/use-report'
import { kinds } from '~/05.modules/reports/import-format'
import ImportTable from '~/05.modules/reports/import-table.vue'
import ReportShell from '~/05.modules/reports/report-shell.vue'

const { reports } = useRepos()
const query = useListQuery()
const kindOptions = [{ value: '', label: 'Все типы' }, ...Object.entries(kinds).map(([value, label]) => ({ value, label }))]
const statuses = [
  { value: '', label: 'Все загрузки' },
  { value: 'active', label: 'В процессе' },
  { value: 'errors', label: 'Были ошибки' },
  { value: 'done', label: 'Завершены' },
]
const kind = ref(kindOptions.find(option => option.value === query.read('kind'))?.value ?? '')
const status = ref(statuses.find(option => option.value === query.read('status'))?.value ?? '')
const id = ref(query.read('id'))
const page = ref(query.pageNumber())
const filters = ref({ kind: kind.value, status: status.value, id: id.value.trim() })
const { data, error, loading, load } = useReport(() => {
  const applied = filters.value

  return reports.imports(
    page.value,
    applied.kind || undefined,
    applied.status || undefined,
    applied.id || undefined,
  )
})

function apply(next: number) {
  page.value = next
  const applied = filters.value
  query.replace({ page: next, kind: applied.kind || undefined, status: applied.status || undefined, id: applied.id || undefined })
  void load()
}

function search() {
  filters.value = { kind: kind.value, status: status.value, id: id.value.trim() }
  apply(1)
}
</script>

<template>
  <ReportShell
    class="import-page"
    title="Журнал импорта"
    subtitle="За последние 30 дней. Раскройте загрузку, чтобы сравнить время этапов."
    :loading="loading && !data"
    :refreshing="loading && !!data"
    :error="error"
    @refresh="load"
  >
    <template #controls>
      <form
        id="import-filters"
        class="filters"
        role="search"
        @submit.prevent="search"
      >
        <KitSelect v-model="kind" :options="kindOptions" aria-label="Тип импорта" />
        <KitSelect v-model="status" :options="statuses" aria-label="Статус импорта" />
        <KitInput
          v-model="id"
          placeholder="ID загрузки"
          aria-label="ID загрузки"
          clearable
        />
      </form>
      <KitBtn
        form="import-filters"
        type="submit"
        :disabled="loading"
        size="sm"
      >
        Найти
      </KitBtn>
    </template>
    <ImportTable v-if="data?.data.length" :rows="data.data" />
    <KitEmpty v-else icon="mdi:tray-arrow-down" title="Загрузок не найдено" />
    <KitPagination
      v-if="data && data.total > 25"
      :page="page"
      :total-pages="Math.ceil(data.total / 25)"
      @update:page="apply"
    />
  </ReportShell>
</template>

<style scoped>
.import-page {
  container-type: inline-size;
}

.import-page :deep(.actions) {
  display: grid;
  width: 100%;
  grid-template-columns: minmax(0, 1fr) auto auto;
}

.import-page :deep(.actions .kit-btn) {
  min-height: 38px;
}

.filters {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.4fr);
  gap: 8px;
}

@container (max-width: 720px) {
  .filters {
    grid-column: 1 / -1;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .filters > :last-child {
    grid-column: 1 / -1;
  }
  .import-page :deep(.actions) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
