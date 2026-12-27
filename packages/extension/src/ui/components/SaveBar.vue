<script setup lang="ts">
import { t } from '../i18n.ts';

/** Keep Save and its result in view on long settings pages. Use the slot for the next step after saving. */
defineProps<{ dirty: boolean; saved: boolean; busy?: boolean; testid: string }>();
const emit = defineEmits<{ save: [] }>();
</script>

<template>
  <div class="bar">
    <span class="ph-small ph-muted" role="status" :data-testid="`${testid}-state`">{{
      dirty ? t('common.unsaved') : saved ? t('settings.saved') : ''
    }}</span>
    <slot v-if="saved && !dirty" />
    <button
      type="button"
      class="ph-btn primary"
      :disabled="busy || !dirty"
      :data-testid="testid"
      @click="emit('save')"
    >
      {{ t('common.save') }}
    </button>
  </div>
</template>

<style scoped>
.bar {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  margin: -8px 0 14px;
  padding: 10px 4px;
  background: var(--ph-bg);
}
</style>
