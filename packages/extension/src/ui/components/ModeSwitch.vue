<script setup lang="ts">
import type { Mode } from '@proxyhelper/core';
import { t } from '../i18n.ts';

defineProps<{ mode: Mode; disabled?: boolean }>();
const emit = defineEmits<{ change: [mode: Mode] }>();

const modes: Mode[] = ['rule', 'global', 'direct'];
</script>

<template>
  <div class="ph-segmented modes" role="radiogroup" data-testid="mode-switch">
    <button
      v-for="m in modes"
      :key="m"
      type="button"
      role="radio"
      class="mode"
      :class="{ active: mode === m }"
      :aria-checked="mode === m"
      :disabled="disabled"
      :title="t(`mode.${m}.hint`)"
      :data-mode="m"
      @click="mode !== m && emit('change', m)"
    >
      {{ t(`mode.${m}`) }}
    </button>
  </div>
</template>

<style scoped>
.modes > .mode {
  min-height: 30px;
}
</style>
