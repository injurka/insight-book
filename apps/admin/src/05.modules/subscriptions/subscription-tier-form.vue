<script setup lang="ts">
import type { SubscriptionTier } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import {
  KitAlert,
  KitBtn,
  KitError,
  KitFormGroup,
  KitInput,
  KitPageHeader,
  KitPanel,
  KitTextarea,
  KitToggle,
} from '@injurka/insight-book-ui-kit'
import { computed, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useRepos } from '~/00.plugins/di'
import { useConfirm } from '~/01.shared/composables/use-confirm'

interface Props {
  tier?: SubscriptionTier | null
}

const props = withDefaults(defineProps<Props>(), {
  tier: null,
})

const { admin } = useRepos()
const { confirm } = useConfirm()
const router = useRouter()

const form = reactive({
  id: '',
  sortOrder: 0,
  icon: 'mdi:star',
  price: 0,
  dailyTokenLimit: '100000',
  dailyBookLimit: '3',
  isPopular: false,
  gradient: '',
  accentColor: '#94a3b8',
})
const en = reactive({ badge: '', name: '', description: '', features: '' })
const ru = reactive({ badge: '', name: '', description: '', features: '' })
const zh = reactive({ badge: '', name: '', description: '', features: '' })
const langSections = [
  { code: 'En', label: 'English', model: en },
  { code: 'Ru', label: 'Русский', model: ru },
  { code: 'Zh', label: '中文', model: zh },
]
const saving = ref(false)
const error = ref('')
const success = ref('')

const isEdit = computed(() => !!props.tier)

function featuresToText(list: string[]): string {
  return (list || []).join('\n')
}
function populate(tier: SubscriptionTier) {
  form.id = tier.id
  form.sortOrder = tier.sortOrder
  form.icon = tier.icon
  form.price = tier.price
  form.dailyTokenLimit = String(tier.dailyTokenLimit ?? '')
  form.dailyBookLimit = String(tier.dailyBookLimit ?? '')
  form.isPopular = tier.isPopular
  form.gradient = tier.gradient
  form.accentColor = tier.accentColor
  en.badge = tier.badgeEn
  en.name = tier.nameEn
  en.description = tier.descriptionEn
  en.features = featuresToText(tier.featuresEn)
  ru.badge = tier.badgeRu
  ru.name = tier.nameRu
  ru.description = tier.descriptionRu
  ru.features = featuresToText(tier.featuresRu)
  zh.badge = tier.badgeZh
  zh.name = tier.nameZh
  zh.description = tier.descriptionZh
  zh.features = featuresToText(tier.featuresZh)
}
function toFeatures(text: string): string[] {
  return text.split('\n').map(s => s.trim()).filter(Boolean)
}
function parseLimit(value: string) {
  if (!value.trim())
    return null

  const limit = Number(value)

  if (!Number.isSafeInteger(limit) || limit < 0)
    throw new Error('Укажите целый неотрицательный лимит или оставьте поле пустым.')

  return limit
}
function buildPayload() {
  const payload: Record<string, unknown> = {
    sortOrder: Number(form.sortOrder) || 0,
    icon: form.icon.trim(),
    price: Number(form.price) || 0,
    dailyTokenLimit: parseLimit(form.dailyTokenLimit),
    dailyBookLimit: parseLimit(form.dailyBookLimit),
    isPopular: form.isPopular,
    gradient: form.gradient.trim(),
    accentColor: form.accentColor.trim(),
    badgeEn: en.badge.trim(),
    badgeRu: ru.badge.trim(),
    badgeZh: zh.badge.trim(),
    nameEn: en.name.trim(),
    nameRu: ru.name.trim(),
    nameZh: zh.name.trim(),
    descriptionEn: en.description.trim(),
    descriptionRu: ru.description.trim(),
    descriptionZh: zh.description.trim(),
    featuresEn: toFeatures(en.features),
    featuresRu: toFeatures(ru.features),
    featuresZh: toFeatures(zh.features),
  }

  if (!isEdit.value)
    payload.id = form.id.trim()

  return payload
}
async function handleSave() {
  saving.value = true
  error.value = ''
  success.value = ''

  try {
    const payload = buildPayload()

    if (isEdit.value) {
      await admin.updateSubscriptionTier(props.tier!.id, payload)
      success.value = 'Тариф сохранён!'

      setTimeout(() => {
        success.value = ''
      }, 2500)
    }
    else {
      await admin.createSubscriptionTier(payload)
      router.push({ name: 'subscriptions' })
    }
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
  finally { saving.value = false }
}
async function handleDelete() {
  const accepted = await confirm({
    title: 'Удаление тарифа',
    message: `Удалить тариф «${ru.name || form.id}»?`,
    confirmLabel: 'Удалить',
    variant: 'danger',
  })

  if (!accepted)
    return

  try {
    await admin.deleteSubscriptionTier(props.tier!.id)
    router.push({ name: 'subscriptions' })
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
}

if (props.tier)
  populate(props.tier)
</script>

<template>
  <div class="subscription-tier-form">
    <KitPageHeader
      :title="isEdit ? `Тариф: ${ru.name || form.id}` : 'Новый тариф'"
      icon="mdi:card-account-details"
      back-label="Подписки"
      @back="router.push({ name: 'subscriptions' })"
    />

    <KitError v-if="error" :message="error" />
    <KitAlert v-if="success" variant="success" :message="success" />

    <form class="body" @submit.prevent="handleSave">
      <KitPanel title="Основные параметры" icon="mdi:tune-variant">
        <div class="grid">
          <KitFormGroup>
            <template #label>
              ID (slug)
            </template>
            <KitInput
              v-model="form.id"
              :disabled="isEdit"
              placeholder="base"
            />
            <div v-if="isEdit" class="hint">
              ID менять нельзя — на него ссылаются пользователи
            </div>
          </KitFormGroup>

          <KitFormGroup>
            <template #label>
              Порядок сортировки
            </template>
            <KitInput v-model.number="form.sortOrder" type="number" />
          </KitFormGroup>

          <KitFormGroup>
            <template #label>
              Иконка (mdi:)
            </template>
            <KitInput v-model="form.icon" placeholder="mdi:star" />
          </KitFormGroup>

          <KitFormGroup>
            <template #label>
              Цена (₽/мес)
            </template>
            <KitInput v-model.number="form.price" type="number" />
          </KitFormGroup>

          <KitFormGroup>
            <template #label>
              Лимит токенов в день
            </template>
            <KitInput
              v-model="form.dailyTokenLimit"
              name="dailyTokenLimit"
              type="number"
              min="0"
              step="1"
              placeholder="Без ограничений"
            />
            <div class="hint">
              Оставьте пустым для безлимитного доступа. Ноль запрещает использование.
            </div>
          </KitFormGroup>

          <KitFormGroup>
            <template #label>
              Лимит книг в день
            </template>
            <KitInput
              v-model="form.dailyBookLimit"
              name="dailyBookLimit"
              type="number"
              min="0"
              step="1"
              placeholder="Без ограничений"
            />
            <div class="hint">
              Оставьте пустым для безлимитного доступа. Ноль запрещает использование.
            </div>
          </KitFormGroup>

          <KitFormGroup>
            <template #label>
              Акцентный цвет
            </template>
            <KitInput v-model="form.accentColor" placeholder="#3b82f6" />
          </KitFormGroup>

          <KitFormGroup>
            <template #label>
              Градиент (CSS)
            </template>
            <KitInput
              v-model="form.gradient"
              placeholder="linear-gradient(...)"
            />
          </KitFormGroup>
        </div>

        <div class="popular">
          <KitToggle
            v-model="form.isPopular"
            label="Популярный тариф"
          />
          <span class="popular-label">Популярный тариф (бейдж «Выбор читателей»)</span>
        </div>
      </KitPanel>

      <KitPanel title="Локализация (en / ru / zh)" icon="mdi:translate">
        <div class="langs">
          <div
            v-for="lang in langSections"
            :key="lang.code"
            class="lang"
          >
            <h3 class="lang-title">
              {{ lang.label }} ({{ lang.code }})
            </h3>

            <KitFormGroup>
              <template #label>
                Бейдж
              </template>
              <KitInput v-model="lang.model.badge" placeholder="🥉 Basic" />
            </KitFormGroup>

            <KitFormGroup>
              <template #label>
                Название
              </template>
              <KitInput v-model="lang.model.name" placeholder="Basic Subscription" />
            </KitFormGroup>

            <KitFormGroup>
              <template #label>
                Описание
              </template>
              <KitTextarea
                v-model="lang.model.description"
                :rows="2"
                auto-grow
              />
            </KitFormGroup>

            <KitFormGroup>
              <template #label>
                Возможности (по одной на строку)
              </template>
              <KitTextarea
                v-model="lang.model.features"
                :rows="6"
                auto-grow
              />
            </KitFormGroup>
          </div>
        </div>
      </KitPanel>

      <div class="actions">
        <KitBtn type="submit" variant="success" :loading="saving">
          <Icon v-if="!saving" icon="mdi:content-save" />
          <span>{{ saving ? 'Сохранение...' : 'Сохранить' }}</span>
        </KitBtn>
        <KitBtn
          v-if="isEdit"
          type="button"
          variant="danger"
          @click="handleDelete"
        >
          <Icon icon="mdi:delete" />
          <span>Удалить</span>
        </KitBtn>
      </div>
    </form>
  </div>
</template>

<style scoped>
.subscription-tier-form {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 1100px;
}

.body {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 16px;
}

@media (max-width: 720px) {
  .grid {
    grid-template-columns: 1fr;
  }
}

.popular {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 6px;
}

.popular-label {
  font-size: 14px;
  color: var(--fg-primary-color, #4a443c);
}

.hint {
  font-size: 12px;
  color: var(--fg-secondary-color, #8e867b);
  margin-top: 4px;
}

.langs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}

@media (max-width: 960px) {
  .langs {
    grid-template-columns: 1fr;
  }
}

.lang {
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 8px;
  padding: 16px;
}

.lang-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--fg-accent-color, #4b8266);
  margin: 0 0 12px;
}

.actions {
  display: flex;
  gap: 10px;
}
</style>
