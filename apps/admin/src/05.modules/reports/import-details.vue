<script setup lang="ts">
import type { ImportDiagnostic } from '@injurka/insight-book-contracts'
import { KitBtn } from '@injurka/insight-book-ui-kit'
import { computed, ref } from 'vue'
import { duration, stageLabel, timings } from './import-format'

interface Props { row: ImportDiagnostic }

const props = defineProps<Props>()

const copyStatus = ref('')

const stages = computed(() => timings(props.row))

async function copyId() {
  try {
    await navigator.clipboard.writeText(props.row.id)
    copyStatus.value = 'Скопировано'
  }
  catch {
    copyStatus.value = 'Выделите ID и скопируйте вручную'
  }
}
</script>

<template>
  <div class="detail-body">
    <p v-if="row.error" class="error">
      Последняя ошибка · {{ row.errorStage ? stageLabel(row.errorStage, row.kind) : 'Обработка' }} · {{ row.error }}
    </p>
    <div class="metrics">
      <section v-if="stages.length">
        <h3>Время по этапам</h3>
        <dl>
          <div v-for="stage in stages" :key="stage.label" class="stage">
            <dt>{{ stage.label }}</dt>
            <dd>
              <span class="track" aria-hidden="true"><span :style="{ width: `${stage.width}%` }" /></span>
              {{ duration(stage.ms) }}
            </dd>
          </div>
        </dl>
      </section>
      <section v-if="row.writes !== null || row.writeErrors !== null || row.decodeMaxMs !== null">
        <h3>Хранилище · {{ row.storage.toUpperCase() }}</h3>
        <dl>
          <div><dt>Успешных записей</dt><dd>{{ row.writes ?? 0 }}</dd></div>
          <div>
            <dt>Ошибок записи</dt><dd :class="{ error: row.writeErrors }">
              {{ row.writeErrors ?? 0 }}
            </dd>
          </div>
          <div v-if="row.writeMeanMs !== null">
            <dt>Средняя запись</dt><dd>{{ duration(row.writeMeanMs) }}</dd>
          </div>
          <div v-if="row.writeMaxMs !== null">
            <dt>
              Самая долгая запись <template v-if="row.slowPage">
                · стр. {{ row.slowPage }}
              </template>
            </dt>
            <dd>{{ duration(row.writeMaxMs) }}</dd>
          </div>
          <div v-if="row.decodeMaxMs !== null">
            <dt>Проверка страницы · макс.</dt><dd>{{ duration(row.decodeMaxMs) }}</dd>
          </div>
        </dl>
      </section>
    </div>
    <p v-if="row.overlapsDump">
      Импорт совпал по времени с резервным копированием.
    </p>
    <footer>
      <span>ID для Portainer</span>
      <code>{{ row.id }}</code>
      <KitBtn size="sm" variant="outline" @click="copyId">
        Копировать ID
      </KitBtn>
      <span role="status">{{ copyStatus }}</span>
    </footer>
  </div>
</template>

<style scoped>
.detail-body {
  display: grid;
  gap: 14px;
  padding: 6px 4px;
  color: var(--fg-secondary-color);
  overflow-wrap: anywhere;
}
.metrics {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  gap: clamp(24px, 5cqi, 80px);
}
.metrics:empty {
  display: none;
}
h3,
p,
dl,
dd {
  margin: 0;
}
h3,
dd {
  font-size: 14px;
  font-weight: 600;
  color: var(--fg-primary-color);
}
dl {
  margin-top: 10px;
  display: grid;
  gap: 8px;
}
dl > div,
footer {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
}
.stage {
  display: grid;
  grid-template-columns: minmax(135px, 35%) 1fr;
}
dd {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.stage dd {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0, 1fr) 84px;
  gap: 8px;
  text-align: right;
}
.track {
  background: var(--border-secondary-color);
  border-radius: 4px;
}
.track span {
  display: block;
  background: var(--fg-accent-color);
  height: 6px;
  border-radius: inherit;
}
.error {
  color: var(--fg-error-color);
}
footer {
  justify-content: flex-start;
  flex-wrap: wrap;
  border-top: 1px solid var(--border-primary-color);
  padding-top: 12px;
  font-size: 12px;
}
code {
  user-select: all;
}
@container (max-width: 760px) {
  .metrics {
    grid-template-columns: 1fr;
    gap: 18px;
  }
  .stage {
    grid-template-columns: 1fr;
    gap: 2px;
  }
  footer {
    gap: 6px;
  }
}
</style>
