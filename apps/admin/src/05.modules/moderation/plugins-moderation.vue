<script setup lang="ts">
import type { PendingPlugin } from '~/03.domain/plugin'
import { Icon } from '@iconify/vue'
import {
  KitAlert,
  KitBadge,
  KitBtn,
  KitEmpty,
  KitError,
  KitPageHeader,
  KitSkeleton,
  KitTable,
} from '@injurka/insight-book-ui-kit'
import { onMounted, ref } from 'vue'
import { useRepos } from '~/00.plugins/di'

const { admin } = useRepos()

const plugins = ref<PendingPlugin[]>([])
const loading = ref(true)
const error = ref('')
const actionMsg = ref('')

async function load() {
  loading.value = true

  try {
    plugins.value = await admin.pendingPlugins()
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
  finally {
    loading.value = false
  }
}

async function handleAction(pluginId: string, version: string, status: 'approved' | 'rejected') {
  actionMsg.value = ''

  try {
    await admin.setPluginStatus(pluginId, version, status)
    actionMsg.value = `Плагин ${status === 'approved' ? 'одобрен' : 'отклонён'}`
    await load()
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
}

async function handleDownload(p: PendingPlugin) {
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

onMounted(() => load())
</script>

<template>
  <div class="moderation">
    <KitPageHeader
      title="Плагины на модерацию"
      icon="mdi:puzzle"
      :count="loading ? undefined : plugins.length"
    >
      <template #actions>
        <RouterLink to="/plugins" class="nav-link">
          <KitBtn variant="subtle" size="sm">
            <Icon icon="mdi:puzzle-outline" />
            <span>Каталог плагинов</span>
          </KitBtn>
        </RouterLink>
      </template>
    </KitPageHeader>

    <KitError v-if="error" :message="error" />
    <KitAlert
      v-if="actionMsg"
      variant="success"
      :message="actionMsg"
      closable
      @close="actionMsg = ''"
    />

    <KitTable v-if="loading || plugins.length" aria-label="Плагины на модерации" :busy="loading">
      <thead>
        <tr>
          <th>ID</th>
          <th>Название</th>
          <th>Версия</th>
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
        <tr v-for="p in plugins" :key="`${p.id}:${p.version}`">
          <td class="mono">
            {{ p.id }}
          </td>
          <td class="bold">
            {{ p.name }}
          </td>
          <td>
            <KitBadge variant="mono" size="sm">
              v{{ p.version }}
            </KitBadge>
          </td>
          <td class="muted">
            {{ p.author || '—' }}
          </td>
          <td class="muted desc">
            {{ p.description || '—' }}
          </td>
          <td class="muted small">
            {{ new Date(p.createdAt).toLocaleDateString('ru-RU') }}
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
                variant="ghost-success"
                size="sm"
                icon
                title="Одобрить"
                aria-label="Одобрить"
                @click="handleAction(p.id, p.version, 'approved')"
              >
                <Icon icon="mdi:thumb-up" />
              </KitBtn>
              <KitBtn
                variant="ghost-danger"
                size="sm"
                icon
                title="Отклонить"
                aria-label="Отклонить"
                @click="handleAction(p.id, p.version, 'rejected')"
              >
                <Icon icon="mdi:thumb-down" />
              </KitBtn>
            </div>
          </td>
        </tr>
      </tbody>
    </KitTable>

    <KitEmpty
      v-if="!loading && !plugins.length && !error"
      icon="mdi:puzzle-outline"
      title="Нет плагинов на модерации"
    >
      <RouterLink to="/plugins" class="nav-link">
        <KitBtn variant="outline" size="sm">
          Перейти в каталог плагинов
        </KitBtn>
      </RouterLink>
    </KitEmpty>
  </div>
</template>

<style scoped>
.moderation {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.nav-link {
  text-decoration: none;
}

.th-actions {
  width: 150px;
  text-align: right;
}

.bold {
  font-weight: 500;
}

.muted {
  color: var(--fg-secondary-color, #8e867b);
}

.small {
  font-size: 13px;
}

.mono {
  font-family: monospace;
  font-size: 13px;
}

.desc {
  font-size: 13px;
  max-width: 200px;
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
