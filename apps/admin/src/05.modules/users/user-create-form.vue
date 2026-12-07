<script setup lang="ts">
import type { SubscriptionTier } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import {
  KitAlert,
  KitBtn,
  KitCollapsible,
  KitError,
  KitFormGroup,
  KitInput,
  KitPageHeader,
  KitPanel,
  KitSelect,
} from '@injurka/insight-book-ui-kit'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useRepos } from '~/00.plugins/di'
import { DEFAULT_SUBSCRIPTION_TIERS, formatTierOptions, formatTokens, getTierDefaults } from '~/03.domain/user'

const { admin } = useRepos()
const router = useRouter()

const tiers = ref<SubscriptionTier[]>(DEFAULT_SUBSCRIPTION_TIERS)
const form = reactive({
  username: '',
  password: '',
  role: 'user',
  email: '',
  subscriptionTier: 'free',
  tokenLimit: 100000,
  bookLimit: 3,
})
const showCustomLimits = ref(false)
const loading = ref(false)
const error = ref('')
const success = ref(false)
const roleOptions = [
  { value: 'user', label: 'User' },
  { value: 'admin', label: 'Admin' },
]

const tierOptions = computed(() => formatTierOptions(tiers.value))

watch(() => form.subscriptionTier, (newTier) => {
  const defaults = getTierDefaults(newTier, tiers.value)
  form.tokenLimit = defaults.tokenLimit
  form.bookLimit = defaults.bookLimit
})

async function loadTiers() {
  try {
    const data = await admin.getSubscriptionTiers()

    if (data && data.length) {
      tiers.value = data
    }
  }
  catch {
    // Fallback to static default tiers on network error
  }
}
async function handleSubmit() {
  if (!form.username || !form.password)
    return

  error.value = ''
  loading.value = true

  try {
    await admin.createUser({ ...form, email: form.email || null })
    success.value = true
    setTimeout(() => router.push({ name: 'users' }), 1000)
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
  finally { loading.value = false }
}

onMounted(() => loadTiers())
</script>

<template>
  <div class="create-page">
    <KitPageHeader
      title="Создать пользователя"
      icon="mdi:account-plus-outline"
      back-label="Пользователи"
      @back="router.push({ name: 'users' })"
    />

    <div class="body">
      <KitPanel title="Данные аккаунта" icon="mdi:account-outline">
        <form @submit.prevent="handleSubmit">
          <KitFormGroup>
            <template #label>
              Имя пользователя *
            </template>
            <KitInput v-model="form.username" placeholder="username" autocomplete="username" />
          </KitFormGroup>

          <KitFormGroup>
            <template #label>
              Пароль *
            </template>
            <KitInput
              v-model="form.password"
              type="password"
              placeholder="Минимум 6 символов"
              autocomplete="new-password"
            />
          </KitFormGroup>

          <KitFormGroup>
            <template #label>
              Email
            </template>
            <KitInput
              v-model="form.email"
              type="email"
              placeholder="user@example.com"
              autocomplete="email"
            />
          </KitFormGroup>

          <div class="row">
            <KitFormGroup>
              <template #label>
                Роль
              </template>
              <KitSelect v-model="form.role" :options="roleOptions" />
            </KitFormGroup>

            <KitFormGroup>
              <template #label>
                Подписка
              </template>
              <KitSelect v-model="form.subscriptionTier" :options="tierOptions" />
            </KitFormGroup>
          </div>

          <KitCollapsible
            v-model="showCustomLimits"
            title="Настроить кастомные лимиты"
            :hint="`${formatTokens(form.tokenLimit)} токенов · ${form.bookLimit} книг`"
          >
            <div class="row">
              <KitFormGroup>
                <template #label>
                  Кастомный лимит токенов
                </template>
                <KitInput v-model.number="form.tokenLimit" type="number" />
              </KitFormGroup>
              <KitFormGroup>
                <template #label>
                  Кастомный лимит книг
                </template>
                <KitInput v-model.number="form.bookLimit" type="number" />
              </KitFormGroup>
            </div>
          </KitCollapsible>

          <KitError v-if="error" :message="error" class="alert" />
          <KitAlert
            v-if="success"
            variant="success"
            message="Пользователь создан! Перенаправление..."
            class="alert"
          />

          <KitBtn type="submit" variant="success" :loading="loading">
            <Icon v-if="!loading" icon="mdi:check" />
            <span>{{ loading ? 'Создание...' : 'Создать' }}</span>
          </KitBtn>
        </form>
      </KitPanel>
    </div>
  </div>
</template>

<style scoped>
.create-page {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.body {
  max-width: 560px;
}

.row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.alert {
  margin-bottom: 14px;
}
</style>
