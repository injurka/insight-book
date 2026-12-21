<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { KitBtn } from '@injurka/insight-book-ui-kit'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '~/01.shared/store/auth.store'
import { useQueues } from '~/01.shared/store/queues.store'

const auth = useAuthStore()
const router = useRouter()
const queues = useQueues()

const narrow = window.matchMedia('(max-width: 860px)')
const mobile = ref(narrow.matches)
const drawer = ref(false)
const compact = ref(localStorage.getItem('admin_sidebar_collapsed') === 'true')

const isCollapsed = computed(() => !mobile.value && compact.value)
const groups = computed(() => [
  {
    label: 'Продукт',
    items: [
      { to: '/', label: 'Обзор', icon: 'mdi:view-dashboard' },
      { to: '/analytics', label: 'Аналитика', icon: 'mdi:chart-areaspline' },
      { to: '/retention', label: 'Удержание', icon: 'mdi:account-clock-outline' },
      { to: '/ai', label: 'Расходы на AI', icon: 'mdi:wallet-outline' },
    ],
  },
  {
    label: 'Управление',
    items: [
      { to: '/users', label: 'Пользователи', icon: 'mdi:account-group' },
      { to: '/subscriptions', label: 'Подписки', icon: 'mdi:card-account-details' },
      { to: '/limits', label: 'Лимиты', icon: 'mdi:gauge' },
    ],
  },
  {
    label: 'Модерация',
    items: [
      { to: '/word-analysis-feedback', label: 'Оценки разборов', icon: 'mdi:thumbs-up-down-outline', count: queues.reported },
      { to: '/books/pending', label: 'Книги', icon: 'mdi:book-open-variant', count: queues.stats?.pendingBooks },
      { to: '/plugins/pending', label: 'Плагины', icon: 'mdi:puzzle', count: queues.stats?.pendingPlugins },
      { to: '/books/public', label: 'Публичные книги', icon: 'mdi:book-multiple' },
      { to: '/plugins', label: 'Каталог плагинов', icon: 'mdi:puzzle-outline' },
    ],
  },
  {
    label: 'Сервис',
    items: [
      { to: '/system', label: 'Система', icon: 'mdi:server-outline' },
      { to: '/imports', label: 'Импорт', icon: 'mdi:tray-arrow-down' },
      { to: '/audit', label: 'Журнал действий', icon: 'mdi:history' },
    ],
  },
])

watch(() => router.currentRoute.value.path, () => {
  drawer.value = false
})

function resize() {
  mobile.value = narrow.matches
  drawer.value = false
}
function toggleCollapse() {
  if (mobile.value) {
    drawer.value = !drawer.value

    return
  }

  compact.value = !compact.value
  localStorage.setItem('admin_sidebar_collapsed', String(compact.value))
}
async function handleLogout() {
  await auth.logout()

  if (router.currentRoute.value.name !== 'login')
    await router.push({ name: 'login' })
}

onMounted(() => {
  void queues.refresh()
  narrow.addEventListener('change', resize)
})
onUnmounted(() => narrow.removeEventListener('change', resize))
</script>

<template>
  <div class="layout" @keydown.esc="drawer = false">
    <div v-if="mobile" class="mobile-head">
      <KitBtn
        icon
        variant="ghost"
        aria-label="Открыть меню"
        :aria-expanded="drawer"
        @click="toggleCollapse"
      >
        <Icon icon="mdi:menu" />
      </KitBtn>
      <strong>InsightBook Admin</strong>
    </div>
    <button
      v-if="mobile && drawer"
      type="button"
      class="shade"
      aria-label="Закрыть меню"
      @click="drawer = false"
    />
    <aside v-if="!mobile || drawer" class="sidebar" :class="{ collapsed: isCollapsed }">
      <div class="sidebar-header" :class="{ collapsed: isCollapsed }">
        <div class="brand">
          <Icon icon="mdi:bookshelf" class="brand-icon" />
          <div v-if="!isCollapsed" class="brand-meta">
            <h1 class="brand-title">
              InsightBook Admin
            </h1>
            <span v-if="auth.user" class="user-badge">
              {{ auth.user.username }} (admin)
            </span>
          </div>
        </div>
        <KitBtn
          variant="secondary"
          size="sm"
          icon
          class="toggle-btn"
          :title="mobile ? 'Закрыть меню' : isCollapsed ? 'Развернуть меню' : 'Свернуть меню'"
          :aria-label="mobile ? 'Закрыть меню' : isCollapsed ? 'Развернуть меню' : 'Свернуть меню'"
          @click.stop="toggleCollapse"
        >
          <Icon :icon="mobile ? 'mdi:close' : isCollapsed ? 'mdi:chevron-right' : 'mdi:chevron-left'" />
        </KitBtn>
      </div>

      <nav class="nav">
        <section v-for="group in groups" :key="group.label">
          <h2 v-if="!isCollapsed">
            {{ group.label }}
          </h2>
          <RouterLink
            v-for="link in group.items"
            :key="link.to"
            :aria-label="link.label"
            :to="link.to"
            class="nav-link"
            :class="{ collapsed: isCollapsed }"
            :title="isCollapsed ? link.label : undefined"
            @click="drawer = false"
          >
            <Icon :icon="link.icon" class="nav-icon" />
            <span v-if="!isCollapsed">{{ link.label }}</span>
            <b v-if="'count' in link && link.count" class="count">{{ link.count }}</b>
          </RouterLink>
        </section>
      </nav>

      <div class="sidebar-footer" :class="{ collapsed: isCollapsed }">
        <KitBtn
          variant="ghost-danger"
          :block="!isCollapsed"
          :icon="isCollapsed"
          :title="isCollapsed ? 'Выйти' : undefined"
          @click="handleLogout"
        >
          <Icon icon="mdi:logout" />
          <span v-if="!isCollapsed">Выйти</span>
        </KitBtn>
      </div>
    </aside>

    <main class="content" :inert="mobile && drawer">
      <slot />
    </main>
  </div>
</template>

<style scoped>
.layout {
  display: flex;
  min-height: 100vh;
  width: 100%;
  background-color: var(--bg-primary-color, #f3efe9);
}

.sidebar {
  width: 260px;
  min-width: 260px;
  background: var(--bg-secondary-color, #e8e2d9);
  border-right: 1px solid var(--border-secondary-color, #d9d1c7);
  display: flex;
  flex-direction: column;
  padding: 20px 0;
  position: sticky;
  top: 0;
  height: 100vh;
  flex-shrink: 0;
  transition:
    width 0.25s cubic-bezier(0.4, 0, 0.2, 1),
    min-width 0.25s cubic-bezier(0.4, 0, 0.2, 1);
  overflow: hidden;
}

.sidebar.collapsed {
  width: 72px;
  min-width: 72px;
}

.sidebar-header {
  padding: 0 16px 16px;
  border-bottom: 1px solid var(--border-secondary-color, #d9d1c7);
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sidebar-header.collapsed {
  padding: 0 12px 16px;
  justify-content: center;
  flex-direction: column;
  gap: 12px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  overflow: hidden;
}

.brand-icon {
  color: var(--fg-accent-color, #4b8266);
  font-size: 26px;
  flex-shrink: 0;
}

.brand-meta {
  overflow: hidden;
  white-space: nowrap;
}

.brand-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--fg-primary-color, #4a443c);
  margin: 0;
  line-height: 1.2;
}

.user-badge {
  font-size: 11px;
  color: var(--fg-secondary-color, #8e867b);
  display: block;
  margin-top: 2px;
}

.toggle-btn {
  border-radius: 50%;
}

.nav {
  flex: 1;
  padding: 8px 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nav-link {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  margin: 0 8px;
  border-radius: 6px;
  color: var(--fg-primary-color, #4a443c);
  text-decoration: none;
  font-size: 14px;
  font-weight: 500;
  transition:
    background 0.15s,
    color 0.15s;
  white-space: nowrap;
  overflow: hidden;
}

.nav-link.collapsed {
  justify-content: center;
  padding: 10px 0;
  margin: 0 12px;
}

.nav-icon {
  font-size: 22px;
  color: var(--fg-secondary-color, #8e867b);
  flex-shrink: 0;
}

.nav-link:hover,
.nav-link.router-link-active {
  background: var(--bg-hover-color, #d9d1c7);
  color: var(--fg-primary-color, #4a443c);
}

.nav-link:hover .nav-icon,
.nav-link.router-link-active .nav-icon {
  color: var(--fg-accent-color, #4b8266);
}

.sidebar-footer {
  padding: 0 16px;
  display: flex;
  justify-content: center;
}

.sidebar-footer.collapsed {
  padding: 0 12px;
}

.content {
  flex: 1;
  min-width: 0;
  padding: 32px;
}

.nav {
  overflow-y: auto;
  min-height: 0;
  gap: 12px;
}
.nav h2 {
  margin: 8px 20px;
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 1.2px;
  text-transform: uppercase;
  color: var(--fg-secondary-color);
}
.nav-link {
  position: relative;
}
.nav-link.router-link-active {
  background: #d6e2d7;
  color: #235439;
}
.count {
  margin-left: auto;
  background: #ffedc8;
  color: #774315;
  padding: 2px 6px;
  border-radius: 8px;
  font-size: 11px;
}
.collapsed .count {
  position: absolute;
  top: 0;
  right: 0;
  font-size: 10px;
  padding: 1px 3px;
}
.sidebar-footer {
  padding-top: 12px;
}
@media (max-width: 860px) {
  .layout {
    display: block;
  }
  .mobile-head {
    position: sticky;
    z-index: 10;
    top: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    background: var(--bg-secondary-color);
    padding: 8px 14px;
  }
  .sidebar {
    position: fixed;
    left: 0;
    z-index: 31;
    height: 100dvh;
  }
  .shade {
    position: fixed;
    inset: 0;
    background: #211e186b;
    z-index: 30;
    border: none;
  }
  .content {
    padding: 20px 14px 36px;
  }
}
</style>
