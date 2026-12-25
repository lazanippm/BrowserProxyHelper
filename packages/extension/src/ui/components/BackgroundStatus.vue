<script setup lang="ts">
import { computed } from 'vue';
import { useBackgroundStatus } from '../composables/useBackgroundStatus.ts';
import { t } from '../i18n.ts';

const state = useBackgroundStatus();

const text = computed(() => {
  const s = state.value;
  if (s.kind === 'ok') return t('status.ok', { version: s.version });
  if (s.kind === 'down') return t('status.down', { reason: s.reason });
  return t('status.checking');
});
</script>

<template>
  <p class="status" :data-state="state.kind" data-testid="bg-status">{{ text }}</p>
</template>

<style scoped>
.status {
  margin: 0;
  font-size: var(--ph-font-small);
  color: var(--ph-muted);
}
.status[data-state='ok'] {
  color: var(--ph-ok);
}
.status[data-state='down'] {
  color: var(--ph-danger);
}
</style>
