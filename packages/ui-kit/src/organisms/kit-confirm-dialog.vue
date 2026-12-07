<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { onBeforeUnmount, watch } from 'vue'
import KitBtn from '../atoms/kit-btn.vue'

export interface Props {
  open: boolean
  title?: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  variant?: 'primary' | 'danger'
  loading?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  title: 'Подтвердите действие',
  confirmLabel: 'Подтвердить',
  cancelLabel: 'Отмена',
  variant: 'primary',
  loading: false,
})
const emit = defineEmits<{
  confirm: []
  cancel: []
}>()

watch(() => props.open, (isOpen) => {
  if (isOpen)
    document.addEventListener('keydown', handleKeydown)
  else
    document.removeEventListener('keydown', handleKeydown)
}, { immediate: true })

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.open && !props.loading)
    emit('cancel')
}

onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="open"
        class="backdrop"
        role="presentation"
        @click.self="!loading && emit('cancel')"
      >
        <div
          class="dialog"
          role="alertdialog"
          aria-modal="true"
          :aria-label="title"
        >
          <header class="header">
            <span class="icon-wrap" :class="variant">
              <Icon :icon="variant === 'danger' ? 'mdi:alert-outline' : 'mdi:help-circle-outline'" />
            </span>
            <h2 class="title">
              {{ title }}
            </h2>
          </header>

          <p class="message">
            {{ message }}
          </p>

          <footer class="footer">
            <KitBtn
              variant="outline"
              :disabled="loading"
              @click="emit('cancel')"
            >
              {{ cancelLabel }}
            </KitBtn>
            <KitBtn
              :variant="variant === 'danger' ? 'danger' : 'primary'"
              :loading="loading"
              @click="emit('confirm')"
            >
              {{ confirmLabel }}
            </KitBtn>
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(74, 68, 60, 0.42);
  backdrop-filter: blur(2px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.dialog {
  width: 100%;
  max-width: 440px;
  background-color: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-primary-color, #c7c0b6);
  border-radius: 12px;
  padding: 22px 24px;
  box-shadow:
    0 18px 44px rgba(74, 68, 60, 0.24),
    0 4px 12px rgba(74, 68, 60, 0.12);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.header {
  display: flex;
  align-items: center;
  gap: 12px;
}

.icon-wrap {
  width: 36px;
  height: 36px;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  flex-shrink: 0;
}

.primary {
  background-color: var(--bg-accent-color, #e3eae6);
  color: var(--fg-accent-color, #4b8266);
}

.danger {
  background-color: var(--bg-error-color, #f5e3e3);
  color: var(--fg-error-color, #c46d6d);
}

.title {
  margin: 0;
  font-size: 16.5px;
  font-weight: 600;
  color: var(--fg-primary-color, #4a443c);
}

.message {
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--fg-secondary-color, #8e867b);
}

.footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
