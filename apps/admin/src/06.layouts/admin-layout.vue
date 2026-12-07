<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { KitBtn } from '@injurka/insight-book-ui-kit'
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '~/01.shared/store/auth.store'

const auth = useAuthStore()
const router = useRouter()

const isCollapsed = ref(localStorage.getItem('admin_sidebar_collapsed') === 'true')
const navLinks = [
  { to: '/', label: 'Дашборд', icon: 'mdi:view-dashboard' },
  { to: '/analytics', label: 'Аналитика', icon: 'mdi:chart-areaspline' },
  { to: '/word-analysis-feedback', label: 'Оценки разборов', icon: 'mdi:thumbs-up-down-outline' },
  { to: '/users', label: 'Пользователи', icon: 'mdi:account-group' },
  { to: '/subscriptions', label: 'Подписки', icon: 'mdi:card-account-details' },
  { to: '/books/pending', label: 'Книги на модерацию', icon: 'mdi:book-open-variant' },
  { to: '/books/public', label: 'Публичные книги', icon: 'mdi:book-multiple' },
  { to: '/plugins/pending', label: 'Плагины на модерацию', icon: 'mdi:puzzle' },
  { to: '/plugins', label: 'Каталог плагинов', icon: 'mdi:puzzle-outline' },
]

function toggleCollapse() {
  isCollapsed.value = !isCollapsed.value
  localStorage.setItem('admin_sidebar_collapsed', String(isCollapsed.value))
}
async function handleLogout() {
  await auth.logout()

  if (router.currentRoute.value.name !== 'login')
    await router.push({ name: 'login' })
}
</script>

<template>
  <div class="layout">
    <aside class="sidebar" :class="{ collapsed: isCollapsed }">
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
          :title="isCollapsed ? 'Развернуть меню' : 'Свернуть меню'"
          :aria-label="isCollapsed ? 'Развернуть меню' : 'Свернуть меню'"
          @click.stop="toggleCollapse"
        >
          <Icon :icon="isCollapsed ? 'mdi:chevron-right' : 'mdi:chevron-left'" />
        </KitBtn>
      </div>

      <nav class="nav">
        <RouterLink
          v-for="link in navLinks"
          :key="link.to"
          :to="link.to"
          class="nav-link"
          :class="{ collapsed: isCollapsed }"
          :title="isCollapsed ? link.label : undefined"
        >
          <Icon :icon="link.icon" class="nav-icon" />
          <span v-if="!isCollapsed">{{ link.label }}</span>
        </RouterLink>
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

    <main class="content">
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
  padding: 10px 16px;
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
  overflow-y: auto;
}
</style>
