<template>
  <div class="form-group">
    <label v-if="$slots.label" class="label"><slot name="label" /></label>
    <div class="content">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.form-group {
  margin-bottom: 16px;
}

.label {
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: var(--fg-secondary-color, #8e867b);
  margin-bottom: 6px;
}
</style>
