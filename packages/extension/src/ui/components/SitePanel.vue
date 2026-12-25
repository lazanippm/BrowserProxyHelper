<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue';
import { rpc, type SiteView } from '../../messaging/index.ts';
import { errorMessage } from '../format.ts';
import { hintText } from '../hint.ts';
import Icon from './Icon.vue';
import { t } from '../i18n.ts';

const site = shallowRef<SiteView | null>(null);
const error = ref<string | null>(null);
const busy = ref(false);

const load = async () => {
  try {
    site.value = await rpc('getSite');
  } catch (e) {
    error.value = errorMessage(e);
  }
};

const setRule = async (action: 'proxy' | 'direct' | null) => {
  if (!site.value?.domain) return;
  busy.value = true;
  try {
    site.value = await rpc('setSiteRule', { domain: site.value.domain, action });
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
};

function describe(view: SiteView): string {
  const e = view.explanation;
  if (!e) return '';
  switch (e.kind) {
    case 'bypass':
      return t('site.bypass');
    case 'direct-mode':
      return t('site.directMode');
    case 'global-mode':
      return t('site.global');
    case 'rule':
      return t('site.rule', { rule: e.rule ?? '' });
    default:
      return t('site.noRule');
  }
}

defineExpose({ reload: load });
onMounted(load);
</script>

<template>
  <section class="site" data-testid="site-panel">
    <p v-if="error" class="ph-banner error">{{ error }}</p>
    <template v-else-if="site">
      <div class="head">
        <span class="icon"><Icon name="globe" :size="15" /></span>
        <div class="text">
          <div class="host" :title="site.url ?? ''">
            {{ site.supported ? site.host : t('site.title') }}
          </div>
          <div v-if="!site.supported" class="ph-small ph-muted">{{ t('site.unsupported') }}</div>
          <template v-else>
            <div class="ph-small ph-muted rule" data-testid="site-rule">{{ describe(site) }}</div>
            <div v-if="site.explanation?.via.length" class="ph-small ph-muted">
              {{ t('site.via', { via: site.explanation.via.join(' → ') }) }}
            </div>
            <div v-if="site.failures" class="ph-small failures" data-testid="site-failures">
              <a href="options.html#log" target="_blank">{{
                t('site.failures', { failures: site.failures })
              }}</a>
            </div>
          </template>
        </div>
      </div>
      <template v-if="site.supported">
        <p v-if="site.lastFailure?.hint" class="ph-banner hint" data-testid="site-hint">
          {{ hintText(site.lastFailure.hint) }}
        </p>
        <div class="ph-segmented actions">
          <button
            type="button"
            :class="{ active: site.siteRule === 'proxy' }"
            :disabled="busy"
            data-testid="site-proxy"
            @click="setRule(site.siteRule === 'proxy' ? null : 'proxy')"
          >
            {{ t('site.alwaysProxy') }}
          </button>
          <button
            type="button"
            :class="{ active: site.siteRule === 'direct' }"
            :disabled="busy"
            data-testid="site-direct"
            @click="setRule(site.siteRule === 'direct' ? null : 'direct')"
          >
            {{ t('site.alwaysDirect') }}
          </button>
          <button
            type="button"
            :class="{ active: !site.siteRule }"
            :disabled="busy || !site.siteRule"
            @click="setRule(null)"
          >
            {{ t('site.followRules') }}
          </button>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
.head {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}
.icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: none;
  border-radius: 50%;
  background: var(--ph-accent);
  color: #fff;
}
.text {
  flex: 1;
  min-width: 0;
}
.host {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rule {
  word-break: break-all;
}
.failures {
  margin-top: 2px;
}
.failures a {
  color: var(--ph-red);
}
.hint {
  margin: 8px 0 0;
}
.actions {
  margin-top: 10px;
}
.actions > button {
  font-size: 13px;
}
</style>
