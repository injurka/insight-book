<script setup lang="ts">
import type { Ref } from 'vue'
import { computed, inject, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitInput } from '~/02.kit/atoms/kit-input/ui'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'

interface Props {
  title?: string
  description?: string
  inputType?: string
  placeholder?: string
  defaultValue?: string | number
  confirmText?: string
  cancelText?: string
  hideInput?: boolean
  zIndex?: number | string
  loading?: boolean
  closeOnSubmit?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  inputType: 'text',
  hideInput: false,
  closeOnSubmit: true,
})
const emit = defineEmits<{
  (e: 'submit', value: string): void
  (e: 'cancel'): void
}>()
const visible = defineModel<boolean>('visible', { required: true })

const { t } = useI18n()
const inputRef = useTemplateRef<InstanceType<typeof KitInput>>('inputRef')

const inputValue = ref<string>('')
const parentDialogZIndex = inject<Ref<number> | undefined>('kit-dialog-z-index', undefined)

const effectiveZIndex = computed(() => {
  if (props.zIndex !== undefined && props.zIndex !== null && props.zIndex !== '')
    return props.zIndex

  if (parentDialogZIndex?.value)
    return parentDialogZIndex.value + 100

  return 1600
})

watch(visible, async (isOpen) => {
  if (isOpen) {
    inputValue.value = props.defaultValue !== undefined ? String(props.defaultValue) : ''
    await nextTick()

    if (inputRef.value) {
      const el = (inputRef.value as unknown as { $el?: HTMLElement }).$el || inputRef.value
      const target = (el as HTMLElement).querySelector<HTMLInputElement>('input') || (el as HTMLElement)
      target?.focus()
    }
  }
})

function onSubmit() {
  if (props.loading)
    return

  emit('submit', inputValue.value)

  if (props.closeOnSubmit)
    visible.value = false
}
function onCancel() {
  if (props.loading)
    return

  emit('cancel')
  visible.value = false
}
</script>

<template>
  <KitDialog
    v-model:visible="visible"
    :title="title || t('kit.prompt.title')"
    :max-width="360"
    :resizable="false"
    :minimizable="false"
    :z-index="effectiveZIndex"
    :persistent="loading"
    :closable="!loading"
  >
    <div class="kit-prompt-body">
      <p v-if="description" class="prompt-desc">
        {{ description }}
      </p>

      <KitInput
        v-if="!hideInput"
        ref="inputRef"
        v-model="inputValue"
        :type="inputType"
        :placeholder="placeholder"
        :disabled="loading"
        @keyup.enter="onSubmit"
      />

      <slot :set-value="(val: string) => { inputValue = val }" />
    </div>

    <template #footer>
      <div class="prompt-actions">
        <KitBtn variant="tonal" :disabled="loading" @click="onCancel">
          {{ cancelText || t('kit.prompt.cancel') }}
        </KitBtn>
        <KitBtn color="primary" :loading="loading" @click="onSubmit">
          {{ confirmText || t('kit.prompt.confirm') }}
        </KitBtn>
      </div>
    </template>
  </KitDialog>
</template>

<style lang="scss" scoped>
.kit-prompt-body {
  display: flex;
  flex-direction: column;
  gap: 12px;

  .prompt-desc {
    margin: 0;
    font-size: 0.9rem;
    color: var(--fg-secondary-color);
  }
}

.prompt-actions {
  display: flex;
  gap: 8px;
  width: 100%;
  justify-content: flex-end;
}
</style>
