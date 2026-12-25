<script setup lang="ts">
import { computed } from 'vue';
import type { IdentityView } from '../../messaging/index.ts';
import { flagEmoji } from '../flags.ts';
import { t } from '../i18n.ts';
import { identitySource, regionName } from '../identity.ts';
import Icon from './Icon.vue';

/**
 * Show the flag, country, time zone and language, or explain why spoofing is inactive.
 * Open Identity & privacy when the user clicks this popup tile.
 */
const props = defineProps<{ view: IdentityView | null }>();

const on = computed(() => !!props.view && props.view.mode !== 'off');
const applied = computed(() => (on.value ? props.view?.applied : null));
const country = computed(() => (applied.value ? props.view?.identity.country : undefined));
const flag = computed(() => (country.value ? flagEmoji(country.value) : ''));

const title = computed(() => regionName(country.value) || t('popup.identity'));
const detail = computed(() => {
  const view = props.view;
  if (!view) return '…';
  if (!on.value) return t('popup.identityOff');
  const a = applied.value;
  if (!a) return identitySource(view);
  const locale = a.locales?.[0] ?? a.acceptLanguage?.split(',')[0];
  return [a.timezone, locale].filter(Boolean).join(' · ') || t('identity.real');
});
</script>

<template>
  <a
    class="ph-tile"
    href="options.html#identity"
    target="_blank"
    :title="t('nav.identity')"
    data-testid="popup-identity"
  >
    <span class="ph-tile-top">
      <span v-if="flag" class="ph-flag tile-flag" aria-hidden="true">{{ flag }}</span>
      <span v-else class="ph-tile-icon" :class="applied ? 'green' : 'off'">
        <Icon name="person" :size="15" :stroke="2.2" />
      </span>
      <span v-if="applied && view" class="ph-tag">{{ identitySource(view) }}</span>
    </span>
    <span class="ph-tile-title">{{ title }}</span>
    <span class="ph-tile-meta" :title="detail">{{ detail }}</span>
  </a>
</template>

<style scoped>
.tile-flag {
  width: auto;
  font-size: 26px;
}
</style>
