<script setup lang="ts">
import type { ChipItem } from '@injurka/insight-book-ui-kit'
import type { CatalogPlugin } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import {
  KitAlert,
  KitBadge,
  KitBtn,
  KitChipGroup,
  KitEmpty,
  KitError,
  KitInput,
  KitPageHeader,
  KitSkeleton,
  KitTable,
} from '@injurka/insight-book-ui-kit'
import { computed, onMounted, ref } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { useConfirm } from '~/01.shared/composables/use-confirm'

type PluginStatusFilter = 'all' | 'approved' | 'rejected' | 'pending'

const { admin } = useRepos()
const { confirm } = useConfirm()

const plugins = ref<CatalogPlugin[]>([])
const loading = ref(true)
const error = ref('')
const actionMsg = ref('')
const search = ref('')
const selectedStatus = ref<PluginStatusFilter>('all')

const statusCounts = computed(() => {
  const counts = { all: plugins.value.length, approved: 0, rejected: 0, pending: 0 }

  for (const p of plugins.value) {
    if (p.status in counts) {
      counts[p.status as 'approved' | 'rejected' | 'pending']++
    }
  }

  return counts
})

const statusChips = computed<ChipItem<PluginStatusFilter>[]>(() => [
  { value: 'all', label: 'Все', count: statusCounts.value.all },
  { value: 'approved', label: 'Одобренные', count: statusCounts.value.approved },
  { value: 'rejected', label: 'Отозванные / Отклонённые', count: statusCounts.value.rejected },
  { value: 'pending', label: 'На модерации', count: statusCounts.value.pending },
])

const filteredPlugins = computed(() => {
  return plugins.value.filter((p) => {
    if (selectedStatus.value !== 'all' && p.status !== selectedStatus.value) {
      return false
    }

    if (search.value.trim()) {
      const q = search.value.trim().toLowerCase()
      const matchId = p.id.toLowerCase().includes(q)
      const matchName = p.name.toLowerCase().includes(q)
      const matchAuthor = p.author ? p.author.toLowerCase().includes(q) : false
      const matchDesc = p.description ? p.description.toLowerCase().includes(q) : false

      return matchId || matchName || matchAuthor || matchDesc
    }

    return true
  })
})

async function load() {
  loading.value = true
  error.value = ''

  try {
    plugins.value = await admin.listPlugins()
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
  finally {
    loading.value = false
  }
}

async function handleStatusChange(pluginId: string, version: string, status: 'approved' | 'rejected') {
  actionMsg.value = ''

  try {
    await admin.setPluginStatus(pluginId, version, status)
    actionMsg.value = `Статус плагина «${pluginId}» изменён на «${status === 'approved' ? 'одобрен' : 'отклонён / отозван'}»`
    await load()
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
}

async function handleDelete(p: CatalogPlugin) {
  const accepted = await confirm({
    title: 'Удаление плагина',
    message: `Вы действительно хотите удалить плагин «${p.name}» (${p.id}) из каталога? Все файлы плагина будут удалены.`,
    confirmLabel: 'Удалить',
    variant: 'danger',
  })

  if (!accepted)
    return

  actionMsg.value = ''

  try {
    await admin.deletePlugin(p.id)
    actionMsg.value = `Плагин «${p.name}» успешно удалён из каталога`
    await load()
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
}

async function handleDownload(p: CatalogPlugin) {
  try {
    const blob = await admin.downloadPlugin(p.id, p.version)
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${p.id}-v${p.version}.zip`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
}

function statusBadgeVariant(status: CatalogPlugin['status']): 'approved' | 'rejected' | 'pending' {
  if (status === 'approved')
    return 'approved'

  if (status === 'rejected')
    return 'rejected'

  return 'pending'
}

function statusLabel(status: CatalogPlugin['status']): string {
  if (status === 'approved')
    return 'Одобрен'

  if (status === 'rejected')
    return 'Отозван / Отклонён'

  return 'На модерации'
}

onMounted(() => load())
</script>

<template>
  <div class="plugins-catalog">
    <KitPageHeader
      title="Каталог плагинов"
      icon="mdi:puzzle-outline"
      :count="loading ? undefined : filteredPlugins.length"
    >
      <template #actions>
        <RouterLink to="/plugins/pending" class="nav-link">
          <KitBtn variant="subtle" size="sm">
            <Icon icon="mdi:clock-outline" />
            <span>На модерации ({{ statusCounts.pending }})</span>
          </KitBtn>
        </RouterLink>
      </template>
    </KitPageHeader>

    <div class="toolbar">
      <KitInput
        v-model="search"
        icon="mdi:magnify"
        clearable
        placeholder="Поиск по названию, ID или автору..."
        class="search"
      />

      <KitChipGroup
        v-model="selectedStatus"
        :items="statusChips"
        aria-label="Статус плагина"
      />
    </div>

    <KitError v-if="error" :message="error" />
    <KitAlert
      v-if="actionMsg"
      variant="success"
      :message="actionMsg"
      closable
      @close="actionMsg = ''"
    />

    <KitTable v-if="loading || filteredPlugins.length" aria-label="Каталог плагинов" :busy="loading">
      <thead>
        <tr>
          <th>ID</th>
          <th>Название</th>
          <th>Версия</th>
          <th>Статус</th>
          <th>Автор</th>
          <th>Описание</th>
          <th>Дата</th>
          <th class="th-actions">
            Действия
          </th>
        </tr>
      </thead>
      <tbody v-if="loading">
        <tr v-for="i in 5" :key="i">
          <td><KitSkeleton width="80px" height="16px" /></td>
          <td><KitSkeleton width="140px" height="16px" /></td>
          <td><KitSkeleton width="45px" height="16px" /></td>
          <td><KitSkeleton width="70px" height="20px" border-radius="4px" /></td>
          <td><KitSkeleton width="90px" height="16px" /></td>
          <td><KitSkeleton width="160px" height="16px" /></td>
          <td><KitSkeleton width="75px" height="16px" /></td>
          <td>
            <div class="actions">
              <KitSkeleton width="30px" height="30px" border-radius="6px" />
              <KitSkeleton width="30px" height="30px" border-radius="6px" />
              <KitSkeleton width="30px" height="30px" border-radius="6px" />
            </div>
          </td>
        </tr>
      </tbody>
      <tbody v-else>
        <tr v-for="p in filteredPlugins" :key="`${p.id}:${p.version}`">
          <td class="mono">
            {{ p.id }}
          </td>
          <td class="bold">
            <div class="name-cell">
              <Icon v-if="p.icon" :icon="p.icon" class="plugin-icon" />
              <span>{{ p.name }}</span>
            </div>
          </td>
          <td>
            <KitBadge variant="mono" size="sm">
              v{{ p.version }}
            </KitBadge>
          </td>
          <td>
            <KitBadge :variant="statusBadgeVariant(p.status)">
              {{ statusLabel(p.status) }}
            </KitBadge>
          </td>
          <td class="muted">
            {{ p.author || '—' }}
          </td>
          <td class="muted desc" :title="p.description || ''">
            {{ p.description || '—' }}
          </td>
          <td class="muted small">
            {{ new Date(p.updatedAt || p.createdAt).toLocaleDateString('ru-RU') }}
          </td>
          <td>
            <div class="actions">
              <KitBtn
                v-if="p.sourceUrl"
                variant="ghost"
                size="sm"
                icon
                :href="p.sourceUrl"
                target="_blank"
                rel="noopener noreferrer"
                title="Исходный код плагина"
                aria-label="Исходный код плагина"
              >
                <Icon icon="mdi:code-tags" />
              </KitBtn>

              <KitBtn
                variant="ghost"
                size="sm"
                icon
                title="Скачать плагин (zip)"
                aria-label="Скачать плагин (zip)"
                @click="handleDownload(p)"
              >
                <Icon icon="mdi:download" />
              </KitBtn>

              <KitBtn
                v-if="p.status === 'approved'"
                variant="ghost-danger"
                size="sm"
                icon
                title="Отозвать плагин (отклонить)"
                aria-label="Отозвать плагин"
                @click="handleStatusChange(p.id, p.version, 'rejected')"
              >
                <Icon icon="mdi:cancel" />
              </KitBtn>

              <KitBtn
                v-if="p.status === 'rejected'"
                variant="ghost-success"
                size="sm"
                icon
                title="Одобрить плагин"
                aria-label="Одобрить плагин"
                @click="handleStatusChange(p.id, p.version, 'approved')"
              >
                <Icon icon="mdi:thumb-up" />
              </KitBtn>

              <template v-if="p.status === 'pending'">
                <KitBtn
                  variant="ghost-success"
                  size="sm"
                  icon
                  title="Одобрить"
                  aria-label="Одобрить"
                  @click="handleStatusChange(p.id, p.version, 'approved')"
                >
                  <Icon icon="mdi:thumb-up" />
                </KitBtn>
                <KitBtn
                  variant="ghost-danger"
                  size="sm"
                  icon
                  title="Отклонить"
                  aria-label="Отклонить"
                  @click="handleStatusChange(p.id, p.version, 'rejected')"
                >
                  <Icon icon="mdi:thumb-down" />
                </KitBtn>
              </template>

              <KitBtn
                variant="ghost-danger"
                size="sm"
                icon
                title="Удалить из каталога"
                aria-label="Удалить из каталога"
                @click="handleDelete(p)"
              >
                <Icon icon="mdi:delete-outline" />
              </KitBtn>
            </div>
          </td>
        </tr>
      </tbody>
    </KitTable>

    <KitEmpty
      v-if="!loading && !filteredPlugins.length && !error"
      icon="mdi:puzzle-outline"
      :title="search || selectedStatus !== 'all' ? 'Ничего не найдено по выбранным фильтрам' : 'В каталоге пока нет плагинов'"
    />
  </div>
</template>

<style scoped>
.plugins-catalog {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.nav-link {
  text-decoration: none;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  flex-wrap: wrap;
}

.search {
  max-width: 360px;
}

.th-actions {
  width: 170px;
  text-align: right;
}

.mono {
  font-family: monospace;
  font-size: 13px;
}

.bold {
  font-weight: 500;
}

.name-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.plugin-icon {
  font-size: 18px;
  color: var(--fg-accent-color, #4b8266);
  flex-shrink: 0;
}

.muted {
  color: var(--fg-secondary-color, #8e867b);
}

.small {
  font-size: 13px;
}

.desc {
  font-size: 13px;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}
</style>
