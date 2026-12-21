<script setup lang="ts">
import { useToday } from '../model/runtime'
import SummaryCard from './summary-card.vue'

const { settings } = useToday()
</script>

<template>
  <SummaryCard v-if="settings.showOnHome" />
</template>
