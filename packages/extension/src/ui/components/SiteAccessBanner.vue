<script setup lang="ts">
import { requestSiteAccess, type SiteAccess } from '../../messaging/index.ts';
import { t } from '../i18n.ts';

/** Explain what stops working on sites the browser keeps from ProxyHelper, and offer to allow them again. */
defineProps<{
  access: Exclude<SiteAccess, 'all'>;
  /** Open the options page instead. The browser's prompt can close the popup. */
  popup?: boolean;
}>();

/** The background notices the new permission and updates every page. */
const allow = () => void requestSiteAccess().catch(() => undefined);
</script>

<template>
  <p
    class="ph-banner with-action"
    :class="{ error: access === 'unrouted' }"
    data-testid="site-access"
  >
    <span>{{ t(`access.${access}`) }}</span>
    <a v-if="popup" class="ph-btn ph-small" href="options.html#identity" target="_blank">{{
      t('access.allow')
    }}</a>
    <button v-else type="button" class="ph-btn ph-small" @click="allow">
      {{ t('access.allow') }}
    </button>
  </p>
</template>
