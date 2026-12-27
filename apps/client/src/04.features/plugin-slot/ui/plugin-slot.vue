<script setup lang="ts">
import type { UIPosition } from '@injurka/insight-book-plugin-api'
import { KitErrorBoundary } from '@injurka/insight-book-ui-kit'
import { computed } from 'vue'
import { pluginRegistry } from '~/03.domain/plugin'
import { useAuthStore } from '~/03.domain/session'

interface Props {
  position: UIPosition
}

defineOptions({ inheritAttrs: false })
const props = defineProps<Props>()

const auth = useAuthStore()

const widgets = computed(() => auth.user || auth.isSingleMode ? pluginRegistry.getWidgets(props.position) : [])
</script>

<template>
  <KitErrorBoundary
    v-for="widget in widgets"
    :key="widget.pluginId + widget.id"
    :label="widget.pluginId"
    compact
  >
    <component :is="widget.component" v-bind="{ ...widget.props, ...$attrs }" />
  </KitErrorBoundary>
</template>
