<script setup lang="ts">
import type { TabItem } from '@injurka/insight-book-ui-kit'
import type { AdminUserDetailedAnalytics, SubscriptionTier, UserDetail } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitBtn, KitError, KitSkeleton, KitTabs } from '@injurka/insight-book-ui-kit'
import { onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useRepos } from '~/00.plugins/di'
import { DEFAULT_SUBSCRIPTION_TIERS } from '~/03.domain/user'
import UserEventsTimeline from './components/user-events-timeline.vue'
import UserProfileHeader from './components/user-profile-header.vue'
import UserActivityPanel from './user-activity-panel.vue'
import UserEditForm from './user-edit-form.vue'

type UserDetailTab = 'activity' | 'events' | 'settings'
interface Props {
  id: string
}

const props = defineProps<Props>()

const { admin } = useRepos()
const route = useRoute()
const router = useRouter()

const user = ref<UserDetail | null>(null)
const analytics = ref<AdminUserDetailedAnalytics | null>(null)
const tiers = ref<SubscriptionTier[]>(DEFAULT_SUBSCRIPTION_TIERS)
const activeTab = ref<UserDetailTab>(parseTabQuery(route.query.tab))
const selectedEventDate = ref<string | null>(parseDateQuery(route.query.date))
const loading = ref(true)
const error = ref('')
const analyticsError = ref('')
const listQuery = { page: route.query.page, q: route.query.q, sort: route.query.sort, segment: route.query.segment }
let request = 0
const tabs: TabItem<UserDetailTab>[] = [
  { value: 'activity', label: 'Обзор и активность', icon: 'mdi:chart-timeline-variant' },
  { value: 'events', label: 'Лента событий', icon: 'mdi:timeline-text-outline' },
  { value: 'settings', label: 'Настройки аккаунта', icon: 'mdi:account-cog-outline' },
]

watch(() => props.id, () => load())
watch(() => route.query.tab, (val) => {
  activeTab.value = parseTabQuery(val)
})
watch(() => route.query.date, (val) => {
  selectedEventDate.value = parseDateQuery(val)
})

function parseTabQuery(raw: unknown): UserDetailTab {
  if (raw === 'settings' || raw === 'events')
    return raw

  return 'activity'
}
function parseDateQuery(raw: unknown): string | null {
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw))
    return raw

  return null
}
function selectTab(tab: UserDetailTab) {
  if (activeTab.value === tab)
    return

  activeTab.value = tab

  if (tab !== 'events')
    selectedEventDate.value = null

  router.replace({ query: { ...route.query, date: undefined, tab: tab === 'activity' ? undefined : tab } })
}
function handleSelectHeatmapDate(date: string) {
  selectedEventDate.value = date
  activeTab.value = 'events'
  router.replace({ query: { ...route.query, tab: 'events', date, eventPage: 1 } })
}
function handleClearEventDate() {
  selectedEventDate.value = null
  router.replace({ query: { ...route.query, tab: 'events', date: undefined, eventPage: 1 } })
}
async function load() {
  loading.value = true
  error.value = ''

  const current = ++request
  const userId = Number(props.id)
  analyticsError.value = ''

  try {
    const [userRes, analyticsRes, tiersRes] = await Promise.allSettled([
      admin.getUser(userId),
      admin.getUserAnalytics(userId),
      admin.getSubscriptionTiers(),
    ])

    if (request !== current)
      return

    if (tiersRes.status === 'fulfilled' && tiersRes.value.length)
      tiers.value = tiersRes.value

    if (analyticsRes.status === 'fulfilled') {
      analytics.value = analyticsRes.value
    }
    else {
      analytics.value = null
      analyticsError.value = 'Не удалось загрузить активность. Повторите запрос кнопкой обновления.'
    }

    if (userRes.status === 'fulfilled') {
      user.value = userRes.value
    }
    else {
      throw userRes.reason
    }
  }
  catch (e: unknown) {
    error.value = (e as Error).message || 'Не удалось загрузить профиль пользователя'
  }
  finally {
    if (request === current)
      loading.value = false
  }
}
function handleDeleted() {
  router.push({ name: 'users', query: listQuery })
}

onMounted(() => load())
</script>

<template>
  <div class="user-page">
    <div class="topbar">
      <RouterLink :to="{ name: 'users', query: listQuery }" class="back-link">
        <KitBtn variant="ghost" size="sm">
          <Icon icon="mdi:arrow-left" />
          <span>Пользователи</span>
        </KitBtn>
      </RouterLink>

      <KitBtn
        variant="outline"
        icon
        :loading="loading"
        title="Обновить"
        aria-label="Обновить"
        @click="load"
      >
        <Icon icon="mdi:refresh" />
      </KitBtn>
    </div>

    <KitError v-if="error" :message="error" />

    <div v-if="loading && !user" class="skeletons">
      <KitSkeleton height="190px" border-radius="12px" />
      <KitSkeleton height="320px" border-radius="10px" />
    </div>

    <template v-else-if="user">
      <UserProfileHeader
        :user="user"
        :analytics="analytics"
        :tiers="tiers"
      />

      <div class="tabs-row">
        <KitTabs
          :model-value="activeTab"
          :items="tabs"
          aria-label="Разделы профиля пользователя"
          @update:model-value="selectTab"
        />
      </div>

      <div v-if="activeTab === 'activity'" class="panel">
        <UserActivityPanel
          v-if="analytics"
          :analytics="analytics"
          @select-date="handleSelectHeatmapDate"
        />
        <KitError v-else-if="analyticsError" :message="analyticsError" />
        <KitSkeleton v-else height="260px" border-radius="10px" />
      </div>

      <div v-else-if="activeTab === 'events'" class="panel">
        <UserEventsTimeline
          :user-id="user.id"
          :selected-date="selectedEventDate"
          @clear-date="handleClearEventDate"
        />
      </div>

      <div v-else class="settings">
        <UserEditForm
          :user="user"
          :tiers="tiers"
          @saved="load"
          @deleted="handleDeleted"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
.user-page {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 1320px;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.back-link {
  text-decoration: none;
  margin-left: -10px;
}

.skeletons {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.tabs-row {
  display: flex;
  align-items: center;
}

.panel {
  min-width: 0;
}

.settings {
  max-width: 680px;
}
</style>
