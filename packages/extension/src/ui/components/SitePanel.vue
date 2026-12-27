<script setup lang="ts">
import type { SiteRule } from '@proxyhelper/core';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { onBackgroundEvent, rpc, type SiteView, type StatusView } from '../../messaging/index.ts';
import { errorMessage } from '../format.ts';
import { hintText } from '../hint.ts';
import Icon from './Icon.vue';
import SiteProblems from './SiteProblems.vue';
import { t } from '../i18n.ts';
import { otherExitText, routeExit, routeReason } from '../route.ts';

const props = defineProps<{ status: StatusView }>();
/** The page still shows what loaded over the previous route. */
const emit = defineEmits<{ rerouted: [] }>();
const site = shallowRef<SiteView | null>(null);
const error = ref<string | null>(null);
const busy = ref(false);

const load = async () => {
  try {
    const next = await rpc('getSite');
    // A change in progress returns newer data.
    if (!busy.value) site.value = next;
  } catch (e) {
    error.value = errorMessage(e);
  }
};

const choices: Array<{ action: SiteRule['action'] | null; label: string; testId: string }> = [
  { action: 'proxy', label: t('site.alwaysProxy'), testId: 'site-proxy' },
  { action: 'direct', label: t('site.alwaysDirect'), testId: 'site-direct' },
  { action: null, label: t('site.followRules'), testId: 'site-follow' },
];

const setDomainRule = async (
  domain: string,
  action: SiteRule['action'] | null,
  temporary: boolean,
) => {
  if (busy.value) return;
  busy.value = true;
  try {
    site.value = await rpc('setSiteRule', { domain, action, temporary });
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
};

const setRule = async (action: SiteRule['action'] | null) => {
  const current = site.value;
  if (!current?.domain || current.siteRule === action) return;
  await setDomainRule(current.domain, action, current.temporary);
  if (site.value?.siteRule === action && routed.value) emit('rerouted');
};
const setProblemRule = async (...change: Parameters<typeof setDomainRule>) => {
  await setDomainRule(...change);
  if (!error.value && routed.value) emit('rerouted');
};
const setTemporary = async ({ target }: Event) => {
  const input = target as HTMLInputElement;
  const { domain = null, siteRule = null } = site.value ?? {};
  if (domain) await setDomainRule(domain, siteRule, input.checked);
  input.checked = !!site.value?.temporary;
};

/** Rules decide the route only while this extension controls the browser proxy. */
const routed = computed(() => props.status.enabled && !props.status.lastApply.error);
const scope = computed(() => t('site.scope', { domain: site.value?.domain ?? '' }));

defineExpose({ reload: load });
let off: (() => void) | undefined;
onMounted(() => {
  void load();
  // Follow the page while it loads or reloads.
  off = onBackgroundEvent((event) => {
    if (event.type === 'log-changed' && !busy.value) void load();
  });
});
onBeforeUnmount(() => off?.());
</script>

<template>
  <section class="site" data-testid="site-panel">
    <p v-if="error" class="ph-banner error" role="alert">{{ error }}</p>
    <template v-if="site">
      <div class="head">
        <span class="icon"><Icon name="globe" :size="15" /></span>
        <div class="text">
          <div class="host" :title="site.url ?? ''">
            {{ site.supported ? site.host : t('site.title') }}
          </div>
          <div v-if="!site.supported" class="ph-small ph-muted">{{ t('site.unsupported') }}</div>
          <template v-else>
            <div v-if="!routed" class="ph-small ph-muted" data-testid="site-exit">
              {{ t('site.notRouted') }}
            </div>
            <template v-else-if="site.explanation">
              <div class="ph-small exit" data-testid="site-exit">
                {{ routeExit(site.explanation, status) }}
              </div>
              <div v-if="site.otherExit" class="ph-small other" data-testid="site-other-exit">
                {{ otherExitText(site.otherExit) }}
              </div>
              <div
                class="ph-small ph-muted rule"
                :title="site.explanation.rule ?? ''"
                data-testid="site-rule"
              >
                {{ routeReason(site.explanation) }}
              </div>
            </template>
          </template>
        </div>
      </div>
      <template v-if="site.supported">
        <p
          v-if="site.lastFailure?.page && site.lastFailure.hint"
          class="ph-banner hint"
          data-testid="site-hint"
        >
          {{ hintText(site.lastFailure.hint) }}
        </p>
        <div class="ph-segmented actions" role="group" :aria-label="scope" :title="scope">
          <button
            v-for="choice in choices"
            :key="choice.testId"
            type="button"
            :class="{ active: site.siteRule === choice.action }"
            :aria-pressed="site.siteRule === choice.action"
            :data-testid="choice.testId"
            @click="setRule(choice.action)"
          >
            {{ choice.label }}
          </button>
        </div>
        <label v-if="site.siteRule" class="ph-small temporary">
          <span>{{ t('site.temporary') }}</span>
          <input
            type="checkbox"
            :checked="site.temporary"
            data-testid="site-temporary"
            @change="setTemporary"
          />
        </label>
        <p v-if="routed && status.mode !== 'rule'" class="ph-small ph-muted note">
          {{ t('site.smartOnly') }}
        </p>
        <SiteProblems
          v-if="site.problems.length"
          :site="site"
          :status="status"
          :set-rule="setProblemRule"
        />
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
.exit,
.other,
.rule {
  overflow-wrap: anywhere;
}
.other {
  color: var(--ph-warn);
}
.note {
  margin: 6px 0 0;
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
.temporary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 8px;
}
</style>
