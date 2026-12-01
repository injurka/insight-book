<script lang="ts" setup>
import { KitScrollArea } from '~/02.kit/atoms/kit-scroll-area/ui'
import { KitAppTitlebar } from '~/02.kit/molecules/kit-app-titlebar/ui'
</script>

<template>
  <div class="layout-root">
    <KitAppTitlebar />
    <main class="main-content">
      <KitScrollArea class="main-scroll-area" viewport-class="main-scroll-viewport">
        <slot />
      </KitScrollArea>
    </main>
  </div>
</template>

<style scoped lang="scss">
.layout-root {
  display: flex;
  flex-direction: column;
  height: 100dvh;
  width: 100vw;
  overflow: hidden;
  padding-left: env(safe-area-inset-left, 0px);
  padding-right: env(safe-area-inset-right, 0px);
}

.main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  position: relative;
  overflow: hidden;
}

.main-scroll-area {
  flex: 1;
  min-height: 0;
  height: 100%;

  :deep(.main-scroll-viewport) {
    display: flex;
    flex-direction: column;

    > * {
      min-height: min-content;
    }
  }
}
</style>
