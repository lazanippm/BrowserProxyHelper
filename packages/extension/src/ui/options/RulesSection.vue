<script setup lang="ts">
import type { Explanation, Overlay } from '@proxyhelper/core';
import { computed, onMounted, ref, shallowRef } from 'vue';
import { rpc, type ProfileDetail } from '../../messaging/index.ts';
import { errorMessage } from '../format.ts';
import { t } from '../i18n.ts';

const overlay = shallowRef<Overlay>({});
const rulesText = ref('');
const error = ref<string | null>(null);
const saved = ref(false);
const testUrl = ref('https://www.google.com/');
const result = shallowRef<Explanation | null>(null);
const detail = shallowRef<ProfileDetail | null>(null);

const siteRules = computed(() => overlay.value.siteRules ?? []);

const load = async () => {
  overlay.value = await rpc('getOverlay');
  rulesText.value = (overlay.value.rules ?? []).join('\n');
  const status = await rpc('getStatus');
  detail.value = await rpc('getProfile', { id: status.profile.id });
};

const saveRules = async () => {
  try {
    const rules = rulesText.value
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));
    overlay.value = await rpc('saveOverlay', { overlay: { ...overlay.value, rules } });
    saved.value = true;
    setTimeout(() => (saved.value = false), 1500);
    error.value = null;
    await load();
  } catch (e) {
    error.value = errorMessage(e);
  }
};

const removeSite = async (domain: string) => {
  await rpc('setSiteRule', { domain, action: null });
  await load();
};

const test = async () => {
  try {
    result.value = await rpc('explain', { url: testUrl.value });
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
  }
};

const ruleDiagnostics = computed(() =>
  (detail.value?.diagnostics ?? []).filter((d) => d.code.startsWith('rule.')),
);

onMounted(load);
</script>

<template>
  <section>
    <p v-if="error" class="ph-banner error">{{ error }}</p>

    <h3 class="ph-group-title">{{ t('rules.tester') }}</h3>

    <div class="ph-card">
      <p class="ph-small ph-muted">{{ t('rules.testerHint') }}</p>
      <form class="form" @submit.prevent="test">
        <input
          v-model="testUrl"
          class="ph-input wide"
          type="url"
          required
          data-testid="tester-url"
        />
        <button type="submit" class="ph-btn primary" data-testid="tester-run">
          {{ t('rules.test') }}
        </button>
      </form>
      <dl v-if="result" class="result" data-testid="tester-result">
        <dt>kind</dt>
        <dd>{{ result.kind }}</dd>
        <template v-if="result.rule">
          <dt>rule</dt>
          <dd>#{{ (result.ruleIndex ?? 0) + 1 }} {{ result.rule }}</dd>
        </template>
        <dt>via</dt>
        <dd>{{ result.via.join(' → ') || '—' }}</dd>
        <dt>PAC</dt>
        <dd>
          <code>{{ result.pac }}</code>
        </dd>
      </dl>
    </div>

    <h3 class="ph-group-title">{{ t('rules.custom') }}</h3>

    <div class="ph-card">
      <p class="ph-small ph-muted">{{ t('rules.customHint') }}</p>
      <textarea
        v-model="rulesText"
        class="ph-textarea"
        spellcheck="false"
        data-testid="custom-rules"
      />
      <button
        type="button"
        class="ph-btn primary"
        data-testid="custom-rules-save"
        @click="saveRules"
      >
        {{ saved ? t('settings.saved') : t('common.save') }}
      </button>
    </div>

    <h3 class="ph-group-title">{{ t('rules.sites') }}</h3>

    <div class="ph-card">
      <ul class="list">
        <li v-for="rule in siteRules" :key="rule.domain" class="row">
          <span
            ><strong>{{ rule.domain }}</strong> <span class="ph-tag">{{ rule.action }}</span></span
          >
          <button type="button" class="ph-btn ph-small danger" @click="removeSite(rule.domain)">
            {{ t('common.delete') }}
          </button>
        </li>
        <li v-if="!siteRules.length" class="ph-small ph-muted">{{ t('common.none') }}</li>
      </ul>
    </div>

    <template v-if="ruleDiagnostics.length">
      <h3 class="ph-group-title">{{ t('rules.skipped') }}</h3>
      <div class="ph-card">
        <ul class="list ph-small">
          <li v-for="(d, i) in ruleDiagnostics" :key="i" class="row">
            <span>{{ d.message }}</span>
            <span class="ph-muted">{{ d.path }}</span>
          </li>
        </ul>
      </div>
    </template>
  </section>
</template>

<style scoped>
.form {
  display: flex;
  gap: 8px;
}
.wide {
  flex: 1;
}
.result {
  display: grid;
  grid-template-columns: 72px 1fr;
  gap: 4px 10px;
  margin: 10px 0 0;
}
.result dt {
  color: var(--ph-muted);
}
.result dd {
  margin: 0;
  word-break: break-all;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.row {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 4px;
  border-bottom: 0.5px solid var(--ph-separator);
}
.row:last-child {
  border-bottom: none;
}
</style>
