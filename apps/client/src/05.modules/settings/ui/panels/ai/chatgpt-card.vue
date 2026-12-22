<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRepos } from '~/00.plugins/di'
import { KitBtn, KitSelect } from '~/02.kit'
import ChatgptUsage from './chatgpt-usage.vue'

const { t } = useI18n()

const { chatgpt } = useRepos().analysis
const { selection, status } = chatgpt

const options = computed(() => [
  { label: t('chatgpt.default'), value: '' },
  ...status.models.map(value => ({ label: value, value })),
])

const ocrOptions = computed(() => [
  { label: t('chatgpt.server'), value: '' },
  ...options.value.slice(1),
])

async function manageUsage() {
  const { openUrl } = await import('@tauri-apps/plugin-opener')
  await openUrl('https://chatgpt.com/settings/usage')
}
</script>

<template>
  <section class="settings-card chatgpt">
    <h3 class="card-title">
      ChatGPT · Beta
    </h3>
    <p class="card-subtitle">
      {{ t('chatgpt.description') }}
    </p>
    <template v-if="status.connected">
      <label>
        {{ t('chatgpt.model') }}
        <KitSelect v-model="selection.model" :options="options" />
      </label>
      <label>
        {{ t('chatgpt.features.ocr') }}
        <KitSelect v-model="selection.ocr" :options="ocrOptions" />
      </label>
      <label>
        {{ t('chatgpt.features.enhanced') }}
        <KitSelect v-model="selection.enhanced" :options="ocrOptions" />
      </label>
      <p class="card-subtitle">
        {{ t('chatgpt.ocrHelp') }}
      </p>
      <p v-if="selection.model || selection.ocr || selection.enhanced">
        {{ t('chatgpt.usage') }}
      </p>
      <KitBtn :variant="status.error === 'limit' ? 'solid' : 'outlined'" @click="manageUsage">
        {{ t('chatgpt.manage') }}
      </KitBtn>
      <KitBtn variant="outlined" @click="chatgpt.disconnect()">
        {{ t('chatgpt.disconnect') }}
      </KitBtn>
    </template>
    <KitBtn v-else :loading="status.pending" @click="chatgpt.connect()">
      {{ t('chatgpt.connect') }}
    </KitBtn>
    <ChatgptUsage />
    <p v-if="status.error" role="alert">
      {{ t(`chatgpt.${status.error}`) }}
    </p>
  </section>
</template>

<style scoped lang="scss">
.chatgpt,
label {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.chatgpt {
  grid-template-columns: minmax(0, 1fr);
  p {
    margin: 0;
    line-height: 1.5;
  }
}
</style>
