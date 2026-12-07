<script setup lang="ts">
import KitAlert from '../molecules/kit-alert.vue'

export interface Props {
  message?: string
}

defineProps<Props>()
</script>

<template>
  <KitAlert variant="error" :message="message || 'Произошла ошибка'" />
</template>
