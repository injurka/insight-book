<script setup lang="ts">
interface Props {
  title: string
  subtitle?: string
  stableActions?: boolean
}

defineProps<Props>()
</script>

<template>
  <div class="kit-page-header" :class="{ 'has-stable-actions': stableActions }">
    <div class="kit-page-header-heading">
      <slot name="navigation" />
      <div class="kit-page-header-title">
        <h1>{{ title }}</h1>
        <p v-if="subtitle">
          {{ subtitle }}
        </p>
      </div>
    </div>
    <div v-if="$slots.actions" class="kit-page-header-actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.kit-page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;

  &-heading {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  &-title {
    min-width: 0;

    h1 {
      margin: 0 0 8px;
      font-size: 2.2rem;
      font-weight: 700;
      line-height: 1.1;
      color: var(--fg-primary-color);
      overflow-wrap: anywhere;
    }

    p {
      margin: 0;
      font-size: 1rem;
      color: var(--fg-secondary-color);
    }

    @include media-down(sm) {
      h1 {
        margin: 0;
        font-size: 1.6rem;
      }

      p {
        display: none;
      }
    }
  }

  &-actions {
    flex-shrink: 0;
  }
}

.has-stable-actions {
  align-items: flex-start;

  .kit-page-header-actions {
    margin-top: 16px;
  }

  @include media-down(sm) {
    align-items: center;
    gap: 6px;

    .kit-page-header-actions {
      margin-top: 0;
    }

    .kit-page-header-heading {
      gap: 4px;
    }

    .kit-page-header-title h1 {
      font-size: clamp(1rem, 5vw, 1.6rem);
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
  }
}
</style>
