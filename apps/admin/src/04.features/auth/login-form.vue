<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { KitBtn, KitFormGroup, KitInput } from '@injurka/insight-book-ui-kit'
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '~/01.shared/store/auth.store'

const auth = useAuthStore()
const router = useRouter()
const login = ref('')
const password = ref('')
const error = ref('')
const loading = ref(false)

async function handleSubmit() {
  if (!login.value || !password.value)
    return

  error.value = ''
  loading.value = true

  try {
    await auth.login(login.value, password.value)
    await router.push({ name: 'dashboard' })
  }
  catch (e: unknown) {
    error.value = (e as Error).message || 'Ошибка входа'
  }
  finally {
    loading.value = false
  }
}
</script>

<template>
  <form class="login-form" @submit.prevent="handleSubmit">
    <h1 class="login-form__title">
      <Icon icon="mdi:bookshelf" class="login-form__icon" />
      <span>InsightBook Admin</span>
    </h1>
    <p class="login-form__subtitle">
      Вход для администраторов
    </p>

    <KitFormGroup>
      <template #label>
        Логин или email
      </template>
      <KitInput
        v-model="login"
        placeholder="admin"
        autocomplete="username"
      />
    </KitFormGroup>
    <KitFormGroup>
      <template #label>
        Пароль
      </template>
      <KitInput
        v-model="password"
        type="password"
        placeholder="••••••"
        autocomplete="current-password"
      />
    </KitFormGroup>

    <KitBtn
      type="submit"
      variant="primary"
      :disabled="loading"
      style="width:100%; padding:12px"
    >
      <Icon v-if="!loading" icon="mdi:login" />
      <span>{{ loading ? 'Вход...' : 'Войти' }}</span>
    </KitBtn>

    <div v-if="error" class="login-form__error">
      {{ error }}
    </div>
  </form>
</template>

<style scoped>
.login-form {
  background: var(--bg-secondary-color, #e8e2d9);
  border: 1px solid var(--border-primary-color, #c7c0b6);
  border-radius: 12px;
  padding: 40px;
  width: 400px;
  max-width: 90vw;
}
.login-form__title {
  font-size: 24px;
  font-weight: 700;
  text-align: center;
  color: var(--fg-primary-color, #4a443c);
  margin: 0 0 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
}
.login-form__icon {
  font-size: 32px;
  color: var(--fg-accent-color, #4b8266);
}
.login-form__subtitle {
  text-align: center;
  color: var(--fg-secondary-color, #8e867b);
  font-size: 14px;
  margin: 0 0 24px;
}
.login-form__error {
  color: var(--fg-error-color, #c46d6d);
  font-size: 14px;
  margin-top: 12px;
  text-align: center;
}
</style>
