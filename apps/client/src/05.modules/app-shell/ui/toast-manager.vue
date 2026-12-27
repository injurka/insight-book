<script lang="ts" setup>
import { storeToRefs } from 'pinia'
import { useToastStore } from '~/01.shared/notifications/toast.store'
import { KitToast } from '~/02.kit/molecules/kit-toast/ui'

const toastStore = useToastStore()

const { allMessages } = storeToRefs(toastStore)

const { remove } = toastStore
</script>

<template>
  <TransitionGroup
    tag="div"
    class="kit-toast-container"
    name="kit-toast-fade"
  >
    <KitToast
      v-for="msg in allMessages"
      :key="msg.id"
      :message="msg"
      @remove="remove(msg.id)"
    />
  </TransitionGroup>
</template>

<style lang="scss">
.kit-toast-container {
  position: fixed;
  bottom: 16px;
  right: 16px;
  z-index: var(--z-toast, 1500);
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  pointer-events: none;
  width: 350px;
  max-width: calc(100vw - 32px);

  @include media-down(sm) {
    left: 16px;
    right: 16px;
    width: auto;
  }
}

.kit-toast-fade-move,
.kit-toast-fade-enter-active,
.kit-toast-fade-leave-active {
  transition: all 0.26s cubic-bezier(0.22, 1, 0.36, 1);
}

.kit-toast-fade-enter-from,
.kit-toast-fade-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.96);
}

.kit-toast-fade-leave-active {
  position: absolute;
  right: 0;
}
</style>
