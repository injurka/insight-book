<script setup lang="ts">
interface Props { title: string }
defineProps<Props>()
</script>

<template>
  <header><slot name="back" /><h1>{{ title }}</h1><slot /></header>
</template>

<style scoped>
header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}
h1 {
  margin: 0;
  flex: 1;
  min-width: 0;
  font-size: clamp(1.05rem, 3vw, 1.55rem);
  line-height: 1.25;
  overflow-wrap: anywhere;
}
@media (max-width: 480px) {
  header {
    gap: 6px;
  }
}
</style>
