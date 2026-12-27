<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  onBackgroundEvent,
  rpc,
  type IdentityView,
  type RpcResult,
} from '../../messaging/index.ts';
import { siteHost } from '../../sites.ts';
import Icon from '../components/Icon.vue';
import IdentityChoiceEditor from '../components/IdentityChoiceEditor.vue';
import SaveBar from '../components/SaveBar.vue';
import SiteAccessBanner from '../components/SiteAccessBanner.vue';
import { useUnsaved } from '../composables/useUnsaved.ts';
import { flagEmoji } from '../flags.ts';
import { errorMessage, formatTime, lineProblems } from '../format.ts';
import { t } from '../i18n.ts';
import { identitySource, identitySummary, regionName, webRtcSummary } from '../identity.ts';

type Settings = RpcResult<'getSettings'>;
type Choice = Settings['identity']['fixed'];

const settings = ref<Settings | null>(null);
const view = ref<IdentityView | null>(null);
/** Show the applied identity's flag, falling back to a globe icon. */
const flag = computed(() =>
  view.value?.applied && view.value.identity.country ? flagEmoji(view.value.identity.country) : '',
);
const excludeText = ref('');
const fallback = ref<Choice>({});
const useFallback = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const busy = ref(false);
const saved = ref(false);

const patch = computed<Partial<Settings>>(() => {
  const s = settings.value;
  if (!s) return {};
  return {
    identity: {
      ...s.identity,
      fallback: useFallback.value ? fallback.value : null,
      exclude: excludeText.value
        .split('\n')
        .map((line) => siteHost(line) ?? line.trim())
        .filter(Boolean),
    },
    webrtc: { ...s.webrtc },
  };
});
const stored = ref('');
const dirty = computed(() => !!settings.value && JSON.stringify(patch.value) !== stored.value);
useUnsaved('identity', () => dirty.value);

const excludeProblems = computed(() =>
  lineProblems(excludeText.value, (line) =>
    siteHost(line) === null ? t('identity.excludeInvalid', { entry: line.trim() }) : null,
  ),
);

const show = (s: Settings) => {
  settings.value = s;
  excludeText.value = s.identity.exclude.join('\n');
  useFallback.value = s.identity.fallback !== null;
  fallback.value = s.identity.fallback ?? {};
  stored.value = JSON.stringify(patch.value);
};

const loadView = async () => {
  try {
    view.value = await rpc('getIdentity', {});
  } catch (e) {
    error.value = errorMessage(e);
  }
};

const load = async () => {
  try {
    show(await rpc('getSettings'));
  } catch (e) {
    error.value = errorMessage(e);
  }
  await loadView();
};

const save = async () => {
  busy.value = true;
  try {
    show(await rpc('updateSettings', { patch: patch.value }));
    error.value = null;
    saved.value = true;
    await loadView();
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
};

const reloadAll = async () => {
  try {
    const { reloaded } = await rpc('reloadTabs', { scope: 'all' });
    notice.value = t('identity.reloaded', { count: reloaded });
    saved.value = false;
    setTimeout(() => (notice.value = null), 2500);
  } catch (e) {
    error.value = errorMessage(e);
  }
};

const refreshLookup = async () => {
  try {
    view.value = await rpc('refreshLookup');
  } catch (e) {
    error.value = errorMessage(e);
  }
};

let off: (() => void) | undefined;
onMounted(() => {
  void load();
  off = onBackgroundEvent((event) => {
    if (event.type === 'identity-changed' || event.type === 'state-changed') void loadView();
  });
});
onBeforeUnmount(() => off?.());
</script>

<template>
  <p v-if="error" class="ph-banner error" role="alert">{{ error }}</p>
  <section v-if="settings">
    <h3 class="ph-group-title">{{ t('identity.current') }}</h3>
    <div v-if="view" class="ph-card current" data-testid="identity-current">
      <div class="summary">
        <span v-if="flag" class="big-flag ph-flag" aria-hidden="true">{{ flag }}</span>
        <span v-else class="globe"><Icon name="globe" :size="22" :stroke="1.8" /></span>
        <div class="text">
          <div class="headline">
            <strong data-testid="identity-summary">{{ identitySummary(view) }}</strong>
            <span class="ph-tag accent">{{ identitySource(view) }}</span>
          </div>
          <div class="ph-small ph-muted">
            <span v-if="view.identity.exit">{{
              t('identity.exit', { exit: view.identity.exit })
            }}</span>
            <span v-if="view.identity.basis">
              · {{ t('identity.basis', { basis: view.identity.basis }) }}</span
            >
          </div>
          <div v-if="view.applied?.acceptLanguage" class="ph-small ph-muted">
            Accept-Language: {{ view.applied.acceptLanguage }}
          </div>
          <div class="ph-small ph-muted" data-testid="identity-webrtc">
            {{ webRtcSummary(view) }}
          </div>
        </div>
        <button type="button" class="ph-btn" data-testid="identity-reload-all" @click="reloadAll">
          {{ t('identity.reloadAll') }}
        </button>
      </div>
      <div v-if="view.lookup.enabled" class="lookup ph-small ph-muted">
        <span v-if="view.lookup.status === 'pending'">{{ t('identity.lookup.pending') }}</span>
        <span v-else-if="view.lookup.status === 'error'">
          {{ t('identity.lookup.error', { error: view.lookup.error ?? '' }) }}
        </span>
        <span v-else-if="view.lookup.status === 'ok'">
          {{
            t('identity.lookup.ok', {
              place: [regionName(view.lookup.country), view.lookup.timezone]
                .filter(Boolean)
                .join(' · '),
            })
          }}
          · {{ formatTime(view.lookup.at) }}
        </span>
        <button type="button" class="ph-btn ph-small" @click="refreshLookup">
          {{ t('identity.lookup.refresh') }}
        </button>
      </div>
      <SiteAccessBanner
        v-if="view.siteAccess === 'limited' && view.mode !== 'off'"
        :access="view.siteAccess"
      />
      <p v-for="problem in view.problems" :key="problem" class="ph-banner">{{ problem }}</p>
      <p v-if="notice" class="ph-small ph-muted notice">{{ notice }}</p>
    </div>
    <p class="ph-footnote">{{ t('identity.hint') }}</p>

    <h3 class="ph-group-title">{{ t('identity.mode') }}</h3>
    <div class="ph-card ph-form">
      <label>
        <span>{{ t('identity.mode') }}</span>
        <select v-model="settings.identity.mode" class="ph-select" data-testid="identity-mode">
          <option value="off">{{ t('identity.mode.off') }}</option>
          <option value="auto">{{ t('identity.mode.auto') }}</option>
          <option value="fixed">{{ t('identity.mode.fixed') }}</option>
        </select>
      </label>
      <div v-if="settings.identity.mode === 'fixed'" class="ph-row choice">
        <IdentityChoiceEditor v-model="settings.identity.fixed" testid="identity-fixed" />
      </div>
      <template v-if="settings.identity.mode === 'auto'">
        <label>
          <span>{{ t('identity.fallback') }}</span>
          <select v-model="useFallback" class="ph-select" data-testid="identity-fallback">
            <option :value="false">{{ t('identity.fallback.none') }}</option>
            <option :value="true">{{ t('identity.fallback.use') }}</option>
          </select>
        </label>
        <div v-if="useFallback" class="ph-row choice">
          <IdentityChoiceEditor v-model="fallback" testid="identity-fallback-choice" />
        </div>
        <label class="check">
          <input
            v-model="settings.identity.exitLookup"
            type="checkbox"
            data-testid="identity-lookup"
          />
          <span>{{ t('identity.exitLookup') }}</span>
        </label>
      </template>
    </div>

    <template v-if="settings.identity.mode !== 'off'">
      <h3 class="ph-group-title">{{ t('identity.parts') }}</h3>
      <div class="ph-card ph-form">
        <label class="check">
          <input v-model="settings.identity.spoofTimezone" type="checkbox" />
          <span>{{ t('identity.part.timezone') }}</span>
        </label>
        <label class="check">
          <input v-model="settings.identity.spoofLanguage" type="checkbox" />
          <span>{{ t('identity.part.language') }}</span>
        </label>
        <label class="check">
          <input v-model="settings.identity.acceptLanguage" type="checkbox" />
          <span>{{ t('identity.part.acceptLanguage') }}</span>
        </label>
      </div>

      <h3 class="ph-group-title">{{ t('identity.exclude') }}</h3>
      <div class="ph-card">
        <textarea
          v-model="excludeText"
          class="ph-textarea exclude"
          rows="3"
          spellcheck="false"
          :aria-label="t('identity.exclude')"
          data-testid="identity-exclude"
        />
        <div
          v-if="excludeProblems.length"
          class="ph-banner"
          data-testid="identity-exclude-problems"
        >
          <div v-for="text in excludeProblems" :key="text">{{ text }}</div>
        </div>
      </div>
      <p v-if="view" class="ph-footnote">
        {{ t('identity.excludeAuto', { count: view.excluded }) }}
        <template v-if="view.omitted">
          <br />{{ t('identity.excludeOmitted', { count: view.omitted }) }}
        </template>
      </p>
    </template>

    <h3 class="ph-group-title">{{ t('identity.webrtc') }}</h3>
    <div class="ph-card ph-form">
      <label>
        <span>{{ t('identity.webrtc.when') }}</span>
        <select v-model="settings.webrtc.when" class="ph-select" data-testid="webrtc-when">
          <option value="proxied">{{ t('identity.webrtc.proxied') }}</option>
          <option value="always">{{ t('identity.webrtc.always') }}</option>
          <option value="never">{{ t('identity.webrtc.never') }}</option>
        </select>
      </label>
      <label v-if="settings.webrtc.when !== 'never'">
        <span>{{ t('identity.webrtc.policy') }}</span>
        <select v-model="settings.webrtc.policy" class="ph-select">
          <option value="disable_non_proxied_udp">
            {{ t('identity.webrtc.policy.disable_non_proxied_udp') }}
          </option>
          <option value="default_public_interface_only">
            {{ t('identity.webrtc.policy.default_public_interface_only') }}
          </option>
          <option value="proxy_only">{{ t('identity.webrtc.policy.proxy_only') }}</option>
        </select>
      </label>
      <label class="check">
        <input v-model="settings.webrtc.hideApi" type="checkbox" data-testid="webrtc-hide" />
        <span>{{ t('identity.webrtc.hideApi') }}</span>
      </label>
    </div>

    <SaveBar :dirty="dirty" :saved="saved" :busy="busy" testid="identity-save" @save="save">
      <button type="button" class="ph-btn" @click="reloadAll">
        {{ t('identity.reloadAll') }}
      </button>
    </SaveBar>
    <p class="ph-small ph-muted limits">{{ t('identity.limits') }}</p>
  </section>
</template>

<style scoped>
.summary {
  display: flex;
  align-items: center;
  gap: 12px;
}
.globe {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  flex: none;
  border-radius: 10px;
  background: var(--ph-green);
  color: #fff;
}
.text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.headline {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 15px;
}
.big-flag {
  width: 44px;
  font-size: 40px;
}
.lookup {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 0.5px solid var(--ph-separator);
}
.notice {
  margin: 8px 0 0;
}
.choice {
  display: block;
  padding: 10px 0 12px;
}
.exclude {
  min-height: 64px;
  border: none;
  box-shadow: none;
  padding: 0;
}

.limits {
  margin: 0 4px;
}
</style>
