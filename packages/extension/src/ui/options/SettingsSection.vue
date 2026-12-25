<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { rpc, type RpcResult } from '../../messaging/index.ts';
import { errorMessage } from '../format.ts';
import { t } from '../i18n.ts';

type Settings = RpcResult<'getSettings'>;

const settings = ref<Settings | null>(null);
const bypassText = ref('');
const error = ref<string | null>(null);
const saved = ref(false);

onMounted(async () => {
  settings.value = await rpc('getSettings');
  bypassText.value = settings.value.bypass.join('\n');
});

const save = async () => {
  if (!settings.value) return;
  try {
    const languageChanged = settings.value.language !== (await rpc('getSettings')).language;
    settings.value = await rpc('updateSettings', {
      patch: {
        preset: settings.value.preset,
        language: settings.value.language,
        localResolve: settings.value.localResolve,
        bypass: bypassText.value
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        subscriptionUserAgent: settings.value.subscriptionUserAgent.trim() || 'clash.meta',
        autoTest: settings.value.autoTest,
        requestLog: settings.value.requestLog,
        incognito: settings.value.incognito,
        geodataBase: settings.value.geodataBase.trim(),
      },
    });
    error.value = null;
    saved.value = true;
    setTimeout(() => (saved.value = false), 1500);
    if (languageChanged) location.reload();
  } catch (e) {
    error.value = errorMessage(e);
  }
};
</script>

<template>
  <section v-if="settings">
    <p v-if="error" class="ph-banner error">{{ error }}</p>
    <div class="ph-card ph-form">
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
        <select v-model="settings.incognito" class="ph-select">
          <option value="same">{{ t('settings.incognito.same') }}</option>
          <option value="direct">{{ t('settings.incognito.direct') }}</option>
        </select>
      </label>
      <label class="check">
        <input v-model="settings.localResolve" type="checkbox" />
        <span>{{ t('settings.localResolve') }}</span>
      </label>
      <label>
        <span>{{ t('settings.bypass') }}</span>
        <textarea v-model="bypassText" class="ph-textarea" spellcheck="false" />
      </label>
      <label>
        <span>{{ t('settings.userAgent') }}</span>
        <input v-model="settings.subscriptionUserAgent" class="ph-input" />
      </label>
      <label>
        <span>{{ t('settings.geodata') }}</span>
        <input v-model="settings.geodataBase" class="ph-input" type="url" />
      </label>
      <div>
        <button type="button" class="ph-btn primary" data-testid="settings-save" @click="save">
          {{ saved ? t('settings.saved') : t('common.save') }}
        </button>
      </div>
    </div>
  </section>
</template>
