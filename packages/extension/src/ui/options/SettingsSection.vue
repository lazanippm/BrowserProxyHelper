<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { rpc, type RpcResult } from '../../messaging/index.ts';
import { bypassEntry } from '../../sites.ts';
import SaveBar from '../components/SaveBar.vue';
import { useStatus } from '../composables/useStatus.ts';
import { useUnsaved } from '../composables/useUnsaved.ts';
import { errorMessage, lineProblems } from '../format.ts';
import { t } from '../i18n.ts';

type Settings = RpcResult<'getSettings'>;

const { status } = useStatus();
const settings = ref<Settings | null>(null);
const bypassText = ref('');
const error = ref<string | null>(null);
const saved = ref(false);

const patch = computed<Partial<Settings>>(() => {
  const s = settings.value;
  if (!s) return {};
  return {
    preset: s.preset,
    language: s.language,
    localResolve: s.localResolve,
    bypass: bypassText.value
      .split('\n')
      .map((line) => bypassEntry(line) ?? line.trim())
      .filter(Boolean),
    subscriptionUserAgent: s.subscriptionUserAgent.trim() || 'clash.meta',
    autoTest: s.autoTest,
    requestLog: s.requestLog,
    incognito: s.incognito,
    geodataBase: s.geodataBase.trim(),
  };
});
const stored = ref('');
const dirty = computed(() => !!settings.value && JSON.stringify(patch.value) !== stored.value);
useUnsaved('settings', () => dirty.value);

const bypassProblems = computed(() =>
  lineProblems(bypassText.value, (line) =>
    bypassEntry(line) === null ? t('settings.bypassInvalid', { entry: line.trim() }) : null,
  ),
);

const show = (next: Settings) => {
  settings.value = next;
  bypassText.value = next.bypass.join('\n');
  stored.value = JSON.stringify(patch.value);
};

onMounted(async () => {
  try {
    show(await rpc('getSettings'));
  } catch (e) {
    error.value = errorMessage(e);
  }
});

const save = async () => {
  try {
    const languageChanged = patch.value.language !== (await rpc('getSettings')).language;
    show(await rpc('updateSettings', { patch: patch.value }));
    error.value = null;
    saved.value = true;
    if (languageChanged) location.reload();
  } catch (e) {
    error.value = errorMessage(e);
  }
};
</script>

<template>
  <section>
    <p v-if="error" class="ph-banner error" role="alert">{{ error }}</p>
    <div v-if="settings" class="ph-card ph-form">
      <label>
        <span>{{ t('settings.preset') }}</span>
        <select v-model="settings.preset" class="ph-select" data-testid="setting-preset">
          <option value="gfw">{{ t('settings.preset.gfw') }}</option>
          <option value="cn">{{ t('settings.preset.cn') }}</option>
        </select>
      </label>
      <label>
        <span>{{ t('settings.language') }}</span>
        <select v-model="settings.language" class="ph-select" data-testid="setting-language">
          <option value="en" lang="en">English</option>
          <option value="zh-CN" lang="zh-CN">简体中文</option>
          <option value="auto">{{ t('settings.language.auto') }}</option>
        </select>
      </label>
      <label class="check">
        <input v-model="settings.autoTest" type="checkbox" />
        <span>{{ t('settings.autoTest') }}</span>
      </label>
      <label class="check">
        <input v-model="settings.requestLog" type="checkbox" />
        <span>{{ t('settings.requestLog') }}</span>
      </label>
      <label>
        <span>{{ t('settings.incognito') }}</span>
        <span v-if="status?.privateWindows === 'off'" class="ph-muted">
          {{ t('settings.incognito.notAllowed') }}
        </span>
        <select v-else v-model="settings.incognito" class="ph-select" data-testid="setting-private">
          <option value="same">{{ t('settings.incognito.same') }}</option>
          <option value="direct">{{ t('settings.incognito.direct') }}</option>
        </select>
      </label>
      <div v-if="status?.privateWindows === 'off'" class="ph-row">
        <p class="ph-banner with-action" data-testid="setting-private-off">
          <span>{{ t('settings.incognito.off') }}</span>
          <button
            v-if="status.platform === 'chromium'"
            type="button"
            class="ph-btn ph-small"
            @click="rpc('openExtensions', { self: true })"
          >
            {{ t('settings.incognito.open') }}
          </button>
        </p>
      </div>
      <label class="check">
        <input v-model="settings.localResolve" type="checkbox" />
        <span>{{ t('settings.localResolve') }}</span>
      </label>
      <label>
        <span>{{ t('settings.bypass') }}</span>
        <textarea
          v-model="bypassText"
          class="ph-textarea"
          spellcheck="false"
          data-testid="setting-bypass"
        />
      </label>
      <div v-if="bypassProblems.length" class="ph-row">
        <div class="ph-banner" data-testid="setting-bypass-problems">
          <div v-for="text in bypassProblems" :key="text">{{ text }}</div>
        </div>
      </div>
      <label>
        <span>{{ t('settings.userAgent') }}</span>
        <input v-model="settings.subscriptionUserAgent" class="ph-input" />
      </label>
      <label>
        <span>{{ t('settings.geodata') }}</span>
        <input v-model="settings.geodataBase" class="ph-input" type="url" />
      </label>
    </div>
    <SaveBar v-if="settings" :dirty="dirty" :saved="saved" testid="settings-save" @save="save" />
  </section>
</template>
