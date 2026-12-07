<script setup lang="ts">
import { KitConfirmDialog } from '@injurka/insight-book-ui-kit'
import { onMounted } from 'vue'
import { RouterView } from 'vue-router'
import { useConfirm } from '~/01.shared/composables/use-confirm'
import { useAuthStore } from '~/01.shared/store/auth.store'
import AdminLayout from '~/06.layouts/admin-layout.vue'

const auth = useAuthStore()
const confirmDialog = useConfirm()

onMounted(() => {
  auth.checkAuth()
})
</script>

<template>
  <div class="admin-app">
    <AdminLayout v-if="auth.user">
      <RouterView />
    </AdminLayout>
    <RouterView v-else />

    <KitConfirmDialog
      :open="confirmDialog.state.open"
      :title="confirmDialog.state.title"
      :message="confirmDialog.state.message"
      :confirm-label="confirmDialog.state.confirmLabel"
      :cancel-label="confirmDialog.state.cancelLabel"
      :variant="confirmDialog.state.variant"
      @confirm="confirmDialog.accept"
      @cancel="confirmDialog.cancel"
    />
  </div>
</template>
