<script setup lang="ts">
import type { StatusView } from '../../messaging/index.ts';
import { t } from '../i18n.ts';

defineProps<{ status: StatusView; error?: string | null }>();
</script>

<template>
  <div class="banners" data-testid="banners">
    <p v-if="error" class="ph-banner error">{{ error }}</p>
    <p v-if="status.control === 'controlled_by_other_extensions'" class="ph-banner error">
      {{ t('banner.otherExtension') }}
    </p>
    <p v-else-if="status.control === 'not_controllable'" class="ph-banner error">
      {{ t('banner.notControllable') }}
    </p>
    <p v-else-if="status.lastApply.error" class="ph-banner error">
      {{ t('banner.applyError', { error: status.lastApply.error }) }}
    </p>
    <p v-if="status.enabled && status.counts.usable === 0" class="ph-banner">
      {{ t('banner.noUsable') }}
    </p>
    <p v-if="status.downloading.length" class="ph-banner info">
      {{ t('banner.downloading', { names: status.downloading.join(t('common.listSeparator')) }) }}
    </p>
    <p v-else-if="status.missingRuleSets.length" class="ph-banner">
      {{ t('banner.missing', { names: status.missingRuleSets.join(t('common.listSeparator')) }) }}
    </p>
  </div>
</template>

<style scoped>
.banners {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.banners:empty {
  display: none;
}
.banners > .ph-banner {
  margin: 0;
}
</style>
