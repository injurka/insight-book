<script setup lang="ts">
import { KitBtn, KitTooltip } from '~/02.kit'
import { useText } from '../locales'
import { useInsights } from '../model/runtime'

const { readerPracticeOpen } = useInsights()
const t = useText()
</script>

<template>
  <KitTooltip :text="t('prepareChapter')" placement="bottom-end">
    <KitBtn
      icon="mdi:book-open-page-variant-outline"
      variant="text"
      size="sm"
      aria-haspopup="dialog"
      :aria-label="t('prepareChapter')"
      @click.stop="readerPracticeOpen = true"
    />
  </KitTooltip>
</template>
