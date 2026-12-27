<script setup lang="ts">
import { rpc, type StatusView } from '../../messaging/index.ts';
import { t } from '../i18n.ts';

defineProps<{ status: StatusView; error?: string | null }>();

const manageExtensions = () => void rpc('openExtensions', {});
/** The background reports how the downloads go. */
const retryDownloads = () => void rpc('retryDownloads');
</script>

<template>
  <div class="banners" data-testid="banners">
    <p v-if="error" class="ph-banner error">{{ error }}</p>
    <!-- Who controls the proxy settings does not matter while ProxyHelper is off. -->
    <template v-if="status.enabled">
      <p
        v-if="status.control === 'controlled_by_other_extensions'"
        class="ph-banner error with-action"
      >
        <span>{{ t('banner.otherExtension') }}</span>
        <button
          v-if="status.platform === 'chromium'"
          type="button"
          class="ph-btn ph-small"
          @click="manageExtensions"
        >
          {{ t('banner.manageExtensions') }}
        </button>
      </p>
      <p v-else-if="status.control === 'not_controllable'" class="ph-banner error">
        {{ t('banner.notControllable') }}
      </p>
      <!-- Missing site access has its own banner, which can ask for it. -->
      <p
        v-else-if="status.lastApply.error && status.siteAccess !== 'unrouted'"
        class="ph-banner error"
      >
        {{ t('banner.applyError', { error: status.lastApply.error }) }}
      </p>
    </template>
    <p
      v-if="status.enabled && status.mode !== 'direct' && status.exitKeepsLogin"
      class="ph-banner"
      data-testid="keeps-login"
    >
      {{ t('banner.keepsLogin', { name: status.exit ?? '' }) }}
    </p>
    <!-- Without any proxy, the popup explains how to add one and rule sets make no difference. -->
    <template v-if="status.counts.proxies">
      <p v-if="status.enabled && !status.counts.usable" class="ph-banner">
        {{ t('banner.noUsable') }}
      </p>
      <p v-if="status.downloading.length" class="ph-banner info">
        {{ t('banner.downloading', { names: status.downloading.join(t('common.listSeparator')) }) }}
      </p>
      <p
        v-else-if="status.enabled && status.mode === 'rule' && status.missingRuleSets.length"
        class="ph-banner with-action"
        data-testid="missing-lists"
      >
        <span>
          {{
            t('banner.missing', { names: status.missingRuleSets.join(t('common.listSeparator')) })
          }}
          <template v-if="status.missingReason">
            {{ t('banner.missingReason', { error: status.missingReason }) }}
          </template>
        </span>
        <button type="button" class="ph-btn ph-small" @click="retryDownloads">
          {{ t('banner.retry') }}
        </button>
      </p>
    </template>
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
