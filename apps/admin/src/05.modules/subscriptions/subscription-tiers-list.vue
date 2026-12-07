<script setup lang="ts">
import type { SubscriptionTier } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import {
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
import { useConfirm } from '~/01.shared/composables/use-confirm'

const { admin } = useRepos()
const { confirm } = useConfirm()

const tiers = ref<SubscriptionTier[]>([])
const loading = ref(true)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''

  try {
    tiers.value = await admin.getSubscriptionTiers()
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
  finally { loading.value = false }
}

async function handleDelete(tier: SubscriptionTier) {
  const accepted = await confirm({
    title: 'Удаление тарифа',
    message: `Удалить тариф «${tier.nameRu || tier.id}»?`,
    confirmLabel: 'Удалить',
    variant: 'danger',
  })

  if (!accepted)
    return

  try {
    await admin.deleteSubscriptionTier(tier.id)
    await load()
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
}

function formatTokens(n: number | null) {
  return n === null ? '∞' : n.toLocaleString('ru-RU')
}

onMounted(() => load())
</script>

<template>
  <div class="subscription-tiers-list">
    <KitPageHeader
      title="Подписки"
      icon="mdi:card-account-details"
      :count="loading ? undefined : tiers.length"
    >
      <template #actions>
        <RouterLink to="/subscriptions/create" class="create-link">
          <KitBtn variant="primary">
            <Icon icon="mdi:plus" />
            <span>Создать тариф</span>
          </KitBtn>
        </RouterLink>
      </template>
    </KitPageHeader>

    <KitError v-if="error" :message="error" />

    <KitTable v-if="loading || tiers.length" aria-label="Тарифы подписок" :busy="loading">
      <thead>
        <tr>
          <th>#</th>
          <th>Тариф</th>
          <th>Цена</th>
          <th>Лимиты (день)</th>
          <th>Популярный</th>
          <th class="th-actions">
            Действия
          </th>
        </tr>
      </thead>
      <tbody v-if="loading">
        <tr v-for="i in 4" :key="i">
          <td><KitSkeleton width="24px" height="16px" /></td>
          <td><KitSkeleton width="200px" height="16px" /></td>
          <td><KitSkeleton width="60px" height="16px" /></td>
          <td><KitSkeleton width="160px" height="16px" /></td>
          <td><KitSkeleton width="56px" height="20px" border-radius="6px" /></td>
          <td>
            <div class="actions">
              <KitSkeleton width="30px" height="30px" border-radius="6px" />
              <KitSkeleton width="30px" height="30px" border-radius="6px" />
            </div>
          </td>
        </tr>
      </tbody>
      <tbody v-else>
        <tr v-for="tier in tiers" :key="tier.id">
          <td class="muted">
            {{ tier.sortOrder }}
          </td>
          <td>
            <RouterLink :to="`/subscriptions/${tier.id}`" class="name-link">
              <span class="tier-badge">{{ tier.badgeRu || tier.id }}</span>
              {{ tier.nameRu || tier.nameEn || tier.id }}
            </RouterLink>
          </td>
          <td>
            {{ tier.price === 0 ? 'Бесплатно' : `${tier.price} ₽/мес` }}
          </td>
          <td class="muted small">
            {{ formatTokens(tier.dailyTokenLimit) }} токенов, {{ formatTokens(tier.dailyBookLimit) }} книг
          </td>
          <td>
            <KitBadge v-if="tier.isPopular" variant="pro">
              Popular
            </KitBadge>
            <span v-else class="muted">—</span>
          </td>
          <td>
            <div class="actions">
              <RouterLink :to="`/subscriptions/${tier.id}`" class="action-link">
                <KitBtn
                  variant="ghost"
                  size="sm"
                  icon
                  title="Редактировать"
                  aria-label="Редактировать"
                >
                  <Icon icon="mdi:pencil" />
                </KitBtn>
              </RouterLink>
              <KitBtn
                variant="ghost-danger"
                size="sm"
                icon
                title="Удалить"
                aria-label="Удалить"
                @click="handleDelete(tier)"
              >
                <Icon icon="mdi:delete" />
              </KitBtn>
            </div>
          </td>
        </tr>
      </tbody>
    </KitTable>

    <KitEmpty
      v-if="!loading && !tiers.length && !error"
      icon="mdi:card-account-details"
      title="Тарифы не найдены"
    />
  </div>
</template>

<style scoped>
.subscription-tiers-list {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.create-link {
  text-decoration: none;
}

.th-actions {
  width: 100px;
  text-align: right;
}

.name-link {
  color: var(--fg-accent-color, #4b8266);
  text-decoration: none;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.name-link:hover {
  text-decoration: underline;
}

.tier-badge {
  font-size: 13px;
}

.muted {
  color: var(--fg-secondary-color, #8e867b);
}

.small {
  font-size: 13px;
}

.actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}

.action-link {
  text-decoration: none;
  display: inline-flex;
}
</style>
