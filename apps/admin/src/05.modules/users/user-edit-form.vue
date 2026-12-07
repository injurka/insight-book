<script setup lang="ts">
import type { SubscriptionTier } from '~/01.shared/types/models'
import type { UserDetail } from '~/03.domain/user'
import { Icon } from '@iconify/vue'
import {
  KitAlert,
  KitBtn,
  KitCollapsible,
  KitError,
  KitFormGroup,
  KitInput,
  KitPanel,
  KitSelect,
} from '@injurka/insight-book-ui-kit'
import { computed, reactive, ref, watch } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { useConfirm } from '~/01.shared/composables/use-confirm'
import { formatTierOptions, formatTokens, getTierDefaults } from '~/03.domain/user'

interface Props {
  user: UserDetail
  tiers: SubscriptionTier[]
}

const props = defineProps<Props>()
const emit = defineEmits<{
  saved: []
  deleted: []
}>()

const { admin } = useRepos()
const { confirm } = useConfirm()

const saving = ref(false)
const error = ref('')
const success = ref('')
const showCustomLimits = ref(false)
const form = reactive({
  username: '',
  role: 'user',
  email: '',
  subscriptionTier: 'free',
  tokenLimit: 100000,
  bookLimit: 3,
  password: '',
})
const roleOptions = [
  { value: 'user', label: 'User' },
  { value: 'admin', label: 'Admin' },
]

const tierOptions = computed(() => formatTierOptions(props.tiers))
const hasChanges = computed(() => Object.keys(buildPatch()).length > 0)

watch(() => props.user, populateForm, { immediate: true })

function onTierSelect(newTier: string) {
  form.subscriptionTier = newTier
  const defaults = getTierDefaults(newTier, props.tiers)
  form.tokenLimit = defaults.tokenLimit
  form.bookLimit = defaults.bookLimit
}
function populateForm(data: UserDetail) {
  form.username = data.username
  form.role = data.role
  form.email = data.email || ''
  form.subscriptionTier = data.subscriptionTier
  form.tokenLimit = data.tokenLimit ?? 100000
  form.bookLimit = data.bookLimit ?? 3
  form.password = ''
}
function addIfChanged(
  patch: Record<string, unknown>,
  key: string,
  newVal: unknown,
  oldVal: unknown,
) {
  if (newVal !== oldVal)
    patch[key] = newVal
}
function buildPatch(): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  const u = props.user

  addIfChanged(
    patch,
    'username',
    form.username,
    u.username,
  )
  addIfChanged(
    patch,
    'role',
    form.role,
    u.role,
  )
  addIfChanged(
    patch,
    'email',
    form.email || null,
    u.email ?? '',
  )
  addIfChanged(
    patch,
    'subscriptionTier',
    form.subscriptionTier,
    u.subscriptionTier,
  )
  addIfChanged(
    patch,
    'tokenLimit',
    form.tokenLimit,
    u.tokenLimit,
  )
  addIfChanged(
    patch,
    'bookLimit',
    form.bookLimit,
    u.bookLimit,
  )

  if (form.password)
    patch.password = form.password

  return patch
}
async function handleSave() {
  const patch = buildPatch()

  if (Object.keys(patch).length === 0)
    return

  saving.value = true
  error.value = ''
  success.value = ''

  try {
    await admin.updateUser(props.user.id, patch)
    success.value = 'Изменения сохранены'
    emit('saved')
    setTimeout(() => {
      success.value = ''
    }, 2500)
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
  finally {
    saving.value = false
  }
}
async function handleDelete() {
  const accepted = await confirm({
    title: 'Удаление пользователя',
    message: `Удалить пользователя «${props.user.username}»? Это действие необратимо.`,
    confirmLabel: 'Удалить',
    variant: 'danger',
  })

  if (!accepted)
    return

  try {
    await admin.deleteUser(props.user.id)
    emit('deleted')
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
}
</script>

<template>
  <KitPanel title="Настройки аккаунта" icon="mdi:account-cog-outline">
    <form class="form" @submit.prevent="handleSave">
      <KitFormGroup>
        <template #label>
          Имя пользователя
        </template>
        <KitInput v-model="form.username" autocomplete="username" />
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
          <KitSelect
            :model-value="form.subscriptionTier"
            :options="tierOptions"
            @update:model-value="onTierSelect"
          />
        </KitFormGroup>
      </div>

      <KitCollapsible
        v-model="showCustomLimits"
        title="Кастомные лимиты"
        :hint="`${formatTokens(form.tokenLimit)} токенов · ${form.bookLimit} книг`"
      >
        <div class="row">
          <KitFormGroup>
            <template #label>
              Лимит токенов
            </template>
            <KitInput v-model.number="form.tokenLimit" type="number" />
          </KitFormGroup>
          <KitFormGroup>
            <template #label>
              Лимит книг
            </template>
            <KitInput v-model.number="form.bookLimit" type="number" />
          </KitFormGroup>
        </div>
      </KitCollapsible>

      <KitFormGroup>
        <template #label>
          Новый пароль
        </template>
        <KitInput
          v-model="form.password"
          type="password"
          placeholder="Оставьте пустым, чтобы не менять"
          autocomplete="new-password"
        />
      </KitFormGroup>

      <KitError v-if="error" :message="error" class="alert" />
      <KitAlert
        v-if="success"
        variant="success"
        :message="success"
        class="alert"
      />

      <div class="footer">
        <KitBtn type="button" variant="ghost-danger" @click="handleDelete">
          <Icon icon="mdi:delete-outline" />
          <span>Удалить</span>
        </KitBtn>

        <KitBtn
          type="submit"
          variant="success"
          :loading="saving"
          :disabled="!hasChanges"
        >
          <Icon v-if="!saving" icon="mdi:content-save" />
          <span>{{ saving ? 'Сохранение...' : 'Сохранить' }}</span>
        </KitBtn>
      </div>
    </form>
  </KitPanel>
</template>

<style scoped>
.row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.alert {
  margin-bottom: 14px;
}

.footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 14px;
  margin-top: 4px;
  border-top: 1px solid var(--border-secondary-color, #d9d1c7);
}
</style>
