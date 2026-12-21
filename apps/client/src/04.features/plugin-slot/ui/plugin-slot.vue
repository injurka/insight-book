<script setup lang="ts">
import type { UIPosition } from '@injurka/insight-book-plugin-api'
import { KitErrorBoundary } from '@injurka/insight-book-ui-kit'
import { computed } from 'vue'
import { pluginManager } from '~/00.plugins/plugin-manager'
import { useAuthStore } from '~/01.shared/store/auth.store'

interface Props {
  position: UIPosition
}

defineOptions({ inheritAttrs: false })
const props = defineProps<Props>()

const auth = useAuthStore()

const widgets = computed(() => auth.user || auth.isSingleMode ? pluginManager.getWidgets(props.position) : [])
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
