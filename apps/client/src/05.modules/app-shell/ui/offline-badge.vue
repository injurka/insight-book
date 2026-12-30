<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { storeToRefs } from 'pinia'
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from '~/01.shared/composables/use-toast'
import { captureQueryScope, currentQueryScope } from '~/01.shared/lib/query-keys'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'
import { useNetworkStore } from '~/03.domain/network'
import { useGlobalSettingsStore } from '~/03.domain/settings'

const toast = useToast()
const networkStore = useNetworkStore()
const { t } = useI18n()
const settings = useGlobalSettingsStore()

const { isForcedOffline, effectiveOffline } = storeToRefs(networkStore)
const showSyncDetails = ref(false)
const isDialogOpen = ref(false)

watch(currentQueryScope, () => {
  showSyncDetails.value = false
}, { flush: 'sync' })

function formatDraft(draft: typeof networkStore.quoteDrafts[number]) {
  return [
    draft.chapter && t('notebook.chapter', { chapter: draft.chapter }),
    t('notebook.page', { page: draft.pageNum }),
    draft.text,
    draft.translation && `${t('notebook.translation')}: ${draft.translation}`,
    draft.note && `${t('notebook.note')}: ${draft.note}`,
    `${t('notebook.color')}: ${draft.color}`,
    draft.mangaAnchor,
    draft.analysisData && JSON.stringify(draft.analysisData, null, 2),
  ].filter(Boolean).join('\n')
}

async function copyDraft(text: string) {
  const isCurrent = captureQueryScope()

  try {
    await navigator.clipboard.writeText(text)

    if (isCurrent())
      toast.success(t('network.draftCopied'))
  }
  catch {
    if (isCurrent())
      toast.error(t('network.copyManually'))
  }
}

async function retryChanges() {
  if (networkStore.quoteDrafts.length && !showSyncDetails.value) {
    showSyncDetails.value = true

    return
  }

  const language = settings.appLanguage
  // eslint-disable-next-line no-alert -- Confirm assignment before replaying legacy changes.
  const assign = networkStore.unassignedChanges && window.confirm(t('network.assignLanguage', { count: networkStore.unassignedChanges, language }))
  // eslint-disable-next-line no-alert -- Confirm deletion of conflicted changes.
  const discard = networkStore.conflictedChanges > 0 && window.confirm(t('network.conflictedChanges', { count: networkStore.conflictedChanges }))
  await networkStore.retryChanges(assign ? language : undefined, discard)
}
function handleBadgeClick() {
  if (isForcedOffline.value) {
    isDialogOpen.value = true
  }
}
function handleReconnect() {
  networkStore.exitOfflineMode()
  isDialogOpen.value = false
}
</script>

<template>
  <Teleport to="body">
    <Transition name="badge-fade">
      <component
        :is="isForcedOffline ? 'button' : 'span'"
        v-if="effectiveOffline"
        :type="isForcedOffline ? 'button' : undefined"
        :aria-label="t('network.offlineModeActive')"
        class="offline-badge"
        :class="{ 'is-forced': isForcedOffline }"
        :role="isForcedOffline ? undefined : 'status'"
        :title="t('network.offlineModeActive')"
        @click="handleBadgeClick"
      >
        <Icon
          icon="mdi:wifi-off"
          class="badge-icon"
        />
      </component>
    </Transition>

    <div v-if="networkStore.failedChanges && !effectiveOffline" class="offline-badge sync-error" role="status">
      <span>{{ t('network.progressFailed', { count: networkStore.failedChanges }) }}</span>
      <KitBtn
        icon="mdi:information-outline"
        variant="text"
        :aria-label="t('network.syncDetails')"
        :title="t('network.syncDetails')"
        aria-haspopup="dialog"
        @click="showSyncDetails = true"
      />
      <KitBtn
        icon="mdi:refresh"
        :aria-label="t('network.retryBtn')"
        :title="t('network.retryBtn')"
        :loading="networkStore.isSyncing"
        @click="retryChanges"
      />
    </div>

    <KitDialog
      v-model:visible="showSyncDetails"
      :title="t('network.syncDetails')"
      icon="mdi:information-outline"
      :max-width="420"
      :resizable="false"
      :minimizable="false"
      :z-index="2000"
    >
      <div v-if="networkStore.failedChanges" class="dialog-content">
        <p class="dialog-description">
          {{ t('network.syncExplanation') }}
        </p>
        <ul class="sync-list">
          <li v-for="item in networkStore.failedChangeCounts" :key="item.type">
            <span>{{ t(`network.changes.${item.type}`) }}</span>
            <strong>{{ item.count }}</strong>
          </li>
        </ul>
        <p v-if="networkStore.unassignedChanges" class="dialog-description">
          {{ t('network.syncLanguage', { count: networkStore.unassignedChanges }) }}
        </p>
        <p v-if="networkStore.conflictedChanges" class="dialog-description">
          {{ t('network.syncConflict', { count: networkStore.conflictedChanges }) }}
        </p>
        <p v-if="networkStore.quoteDrafts.length" class="dialog-description">
          {{ t('network.keepDraft') }}
        </p>
        <section v-for="draft in networkStore.quoteDrafts" :key="draft.id" class="quote-draft">
          <strong>{{ t('network.quoteDraft', { id: draft.bookId }) }}</strong>
          <p>{{ formatDraft(draft) }}</p>
          <KitBtn icon="mdi:content-copy" variant="text" @click="copyDraft(formatDraft(draft))">
            {{ t('network.copyDraft') }}
          </KitBtn>
        </section>
      </div>
      <p v-else class="dialog-description">
        {{ t('network.noFailures') }}
      </p>
      <template #footer>
        <KitBtn
          v-if="networkStore.failedChanges && !effectiveOffline"
          icon="mdi:refresh"
          :loading="networkStore.isSyncing"
          @click="retryChanges"
        >
          {{ t('network.retryBtn') }}
        </KitBtn>
      </template>
    </KitDialog>

    <KitDialog
      v-model:visible="isDialogOpen"
      :title="t('network.offlineDialogTitle')"
      icon="mdi:wifi-off"
      :max-width="400"
      :resizable="false"
      :minimizable="false"
      :z-index="2000"
    >
      <div class="dialog-content">
        <p class="dialog-description">
          {{ t('network.offlineDialogDesc') }}
        </p>
      </div>

      <template #footer>
        <KitBtn
          color="primary"
          size="md"
          icon="mdi:refresh"
          class="reconnect-btn"
          @click="handleReconnect"
        >
          {{ t('network.goOnline') }}
        </KitBtn>
      </template>
    </KitDialog>
  </Teleport>
</template>

<style lang="scss" scoped>
.offline-badge {
  position: fixed;
  z-index: var(--z-toast, 1500);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  backdrop-filter: blur(12px);
  transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);

  bottom: calc(env(safe-area-inset-bottom, 20px) + 20px);
  left: 20px;
  padding: 8px 14px;
  border-radius: 20px;
  font-size: 0.82rem;
  font-weight: 600;
  background-color: var(--bg-secondary-color);
  color: var(--fg-secondary-color);
  border: 1px solid var(--border-primary-color);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);

  &.sync-error {
    max-width: min(420px, calc(100vw - 40px));
    box-sizing: border-box;
    overflow-wrap: anywhere;
    transition: none;
    border-radius: 12px;
  }

  &.is-forced {
    padding: 12px;
    border-radius: 50%;
    background-color: rgba(234, 179, 8, 0.16);
    color: #eab308;
    border: 1px solid rgba(234, 179, 8, 0.4);
    cursor: pointer;
    box-shadow: 0 4px 20px rgba(234, 179, 8, 0.25);

    &:hover {
      background-color: rgba(234, 179, 8, 0.28);
    }
  }
}

.badge-icon {
  font-size: 1.2rem;
  flex-shrink: 0;
}

.badge-text {
  white-space: nowrap;
}

.dialog-content {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dialog-description {
  font-size: 0.95rem;
  color: var(--fg-secondary-color);
  margin: 0;
  line-height: 1.5;
}

.quote-draft p {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}

.sync-list {
  margin: 4px 0;
  padding: 0;

  li {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 0;
    border-bottom: 1px solid var(--border-primary-color);
  }
}

.reconnect-btn {
  width: 100%;
}

.badge-fade-enter-active,
.badge-fade-leave-active {
  transition:
    opacity 0.3s ease,
    transform 0.3s ease;
}

.badge-fade-enter-from,
.badge-fade-leave-to {
  opacity: 0;
  transform: scale(0.85);
}
</style>
