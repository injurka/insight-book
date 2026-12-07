<script setup lang="ts">
import type { TopEngagedUser } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitBadge, KitEmpty, KitPanel, KitTable } from '@injurka/insight-book-ui-kit'
import { formatCost, formatDuration, formatRelativeTime, getSegmentMeta } from '~/03.domain/user'

interface Props {
  users: TopEngagedUser[]
  periodDays: number
}

defineProps<Props>()
</script>

<template>
  <KitPanel
    :title="`Самые вовлечённые пользователи (${periodDays} дн.)`"
    subtitle="Рейтинг по активному времени, чтению и работе со словарём"
    icon="mdi:trophy-outline"
    icon-color="var(--fg-highlight-color, #c2a14d)"
  >
    <template #actions>
      <RouterLink to="/users" class="all-link">
        Все пользователи
        <Icon icon="mdi:arrow-right" />
      </RouterLink>
    </template>

    <KitTable v-if="users.length" flush aria-label="Самые вовлечённые пользователи">
      <thead>
        <tr>
          <th>Пользователь</th>
          <th>Статус</th>
          <th>Время на сайте</th>
          <th>В читалке</th>
          <th>Чтение / Словарь</th>
          <th>Последний визит</th>
          <th class="text-right">
            LLM
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="u in users" :key="u.id">
          <td>
            <RouterLink :to="`/users/${u.id}`" class="user-link">
              <span class="avatar">
                {{ u.username.slice(0, 1).toUpperCase() }}
              </span>
              <div>
                <div class="name">
                  {{ u.username }}
                </div>
                <div class="sub">
                  {{ u.subscriptionTier }} · {{ u.booksCount }} кн.
                </div>
              </div>
            </RouterLink>
          </td>
          <td>
            <KitBadge :variant="getSegmentMeta(u.segment).badgeVariant">
              {{ getSegmentMeta(u.segment).shortLabel }}
            </KitBadge>
          </td>
          <td class="strong">
            {{ formatDuration(u.activeSeconds) }}
          </td>
          <td class="muted">
            {{ formatDuration(u.readingSeconds) }}
          </td>
          <td class="muted">
            {{ u.pagesRead }} стр. · +{{ u.wordsAdded }} сл. · {{ u.wordsReviewed }} повт.
          </td>
          <td class="muted">
            {{ formatRelativeTime(u.lastActiveAt) }}
          </td>
          <td class="muted text-right">
            {{ formatCost(u.llmCost) }}
          </td>
        </tr>
      </tbody>
    </KitTable>

    <KitEmpty
      v-else
      compact
      icon="mdi:account-group-outline"
      title="Пока нет данных об активности за выбранный период"
    />
  </KitPanel>
</template>

<style scoped>
.all-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--fg-accent-color, #4b8266);
  text-decoration: none;
}

.all-link:hover {
  text-decoration: underline;
}

.user-link {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  text-decoration: none;
}

.avatar {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: var(--bg-accent-color, #e3eae6);
  color: var(--fg-accent-color, #4b8266);
  font-size: 13px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.name {
  font-weight: 600;
  color: var(--fg-accent-color, #4b8266);
  line-height: 1.2;
}

.sub {
  font-size: 11.5px;
  color: var(--fg-secondary-color, #8e867b);
}

.strong {
  font-weight: 600;
  color: var(--fg-primary-color, #4a443c);
  white-space: nowrap;
}

.muted {
  color: var(--fg-secondary-color, #8e867b);
  white-space: nowrap;
}

.text-right {
  text-align: right;
}
</style>
