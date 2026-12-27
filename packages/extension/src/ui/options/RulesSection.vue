<script setup lang="ts">
import { isRuleComment, parseRuleLine, type Explanation, type SiteRule } from '@proxyhelper/core';
import { computed, ref, shallowRef, watch } from 'vue';
import { rpc, type ProfileDetail, type ScopedSiteRule } from '../../messaging/index.ts';
import { useOverlay } from '../composables/useOverlay.ts';
import { useStatus } from '../composables/useStatus.ts';
import { useUnsaved } from '../composables/useUnsaved.ts';
import { errorMessage, lineProblems } from '../format.ts';
import { t } from '../i18n.ts';
import { routeExit, routeReason } from '../route.ts';

const { status } = useStatus();
const { overlay, load } = useOverlay();
const error = ref<string | null>(null);

// Rule tester

const testUrl = ref('https://www.google.com/');
const result = shallowRef<Explanation | null>(null);
const inactive = computed(() => {
  const s = status.value;
  return !!s && (!s.enabled || !!s.lastApply.error);
});

const explain = async (url: string) => {
  try {
    result.value = await rpc('explain', { url });
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
  }
};
const test = () => {
  const text = testUrl.value.trim();
  if (!text) return;
  testUrl.value = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  void explain(testUrl.value);
};

// Custom rules

const draft = ref('');
const stored = ref('');
const saved = ref(false);
const dirty = computed(() => draft.value !== stored.value);
const latest = computed(() => (overlay.value?.rules ?? []).join('\n'));
const conflict = computed(() => stored.value !== latest.value);
const loadSaved = () => {
  stored.value = latest.value;
  draft.value = latest.value;
  error.value = null;
  saved.value = false;
};
useUnsaved('rules', () => dirty.value);
const problems = computed(() =>
  lineProblems(draft.value, (line) => {
    const parsed = isRuleComment(line) ? null : parseRuleLine(line);
    return parsed && !parsed.ok ? parsed.reason : null;
  }),
);

// Follow changes made elsewhere unless the editor has unsaved text.
watch(latest, (text) => {
  if (!dirty.value || draft.value === text) {
    draft.value = text;
    stored.value = text;
  }
});

const saveRules = async () => {
  const text = draft.value
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trimEnd();
  try {
    draft.value = text;
    overlay.value = await rpc('saveCustomRules', {
      rules: text ? text.split('\n') : [],
      base: stored.value,
    });
    stored.value = text;
    saved.value = true;
    setTimeout(() => (saved.value = false), 1500);
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
    await load();
  }
};

// Site rules

const ACTIONS = {
  proxy: 'site.alwaysProxy',
  direct: 'site.alwaysDirect',
  reject: 'site.alwaysBlock',
} as const;
const siteRules = shallowRef<ScopedSiteRule[]>([]);
const removed = ref<ScopedSiteRule | null>(null);

const setSite = async (rule: ScopedSiteRule, action: SiteRule['action'] | null) => {
  try {
    await rpc('setSiteRule', { ...rule, action });
    removed.value = action ? null : rule;
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
  }
};

// Refresh site rules, skipped rules and the test result after each routing change.
const detail = shallowRef<ProfileDetail | null>(null);
const ruleDiagnostics = computed(() =>
  (detail.value?.diagnostics ?? []).filter((d) => d.code.startsWith('rule.')),
);
watch(status, async (next) => {
  if (!next) return;
  if (result.value) void explain(result.value.url);
  try {
    siteRules.value = await rpc('getSiteRules');
    detail.value = await rpc('getProfile', { id: next.profile.id });
  } catch (e) {
    error.value = errorMessage(e);
  }
});
</script>

<template>
  <section>
    <p v-if="error" class="ph-banner error" role="alert">{{ error }}</p>

    <h3 class="ph-group-title">{{ t('rules.tester') }}</h3>

    <div class="ph-card">
      <p id="tester-hint" class="ph-small ph-muted">{{ t('rules.testerHint') }}</p>
      <form class="form" novalidate @submit.prevent="test">
        <input
          v-model="testUrl"
          class="ph-input wide"
          inputmode="url"
          autocomplete="off"
          spellcheck="false"
          :aria-label="t('rules.tester')"
          aria-describedby="tester-hint"
          data-testid="tester-url"
        />
        <button type="submit" class="ph-btn primary" data-testid="tester-run">
          {{ t('rules.test') }}
        </button>
      </form>
      <div class="live" role="status">
        <div v-if="result" class="result" data-testid="tester-result">
          <strong>{{ routeExit(result, status) }}</strong>
          <span>{{ routeReason(result) }}</span>
          <span v-if="inactive" class="ph-small warn">{{ t('rules.testerOff') }}</span>
          <details class="ph-small ph-muted">
            <summary>{{ t('rules.testerDetails') }}</summary>
            <dl>
              <template v-if="result.rule">
                <dt>{{ t('rules.testerRule', { number: (result.ruleIndex ?? 0) + 1 }) }}</dt>
                <dd>
                  <code>{{ result.rule }}</code>
                </dd>
              </template>
              <dt>PAC</dt>
              <dd>
                <code>{{ result.pac }}</code>
              </dd>
            </dl>
          </details>
        </div>
      </div>
    </div>

    <h3 class="ph-group-title">{{ t('rules.custom') }}</h3>

    <div class="ph-card">
      <p id="custom-rules-hint" class="ph-small ph-muted">{{ t('rules.customHint') }}</p>
      <textarea
        v-model="draft"
        class="ph-textarea"
        spellcheck="false"
        placeholder="DOMAIN-SUFFIX,example.com,DIRECT"
        :aria-label="t('rules.custom')"
        aria-describedby="custom-rules-hint"
        data-testid="custom-rules"
      />
      <div v-if="problems.length" class="ph-banner" data-testid="custom-rules-problems">
        {{ t('rules.customProblems') }}
        <div v-for="text in problems" :key="text">{{ text }}</div>
      </div>
      <div v-if="conflict" class="ph-banner with-action" role="alert">
        <span>{{ t('rules.changed') }}</span>
        <button type="button" class="ph-btn ph-small" @click="loadSaved">
          {{ t('rules.loadSaved') }}
        </button>
      </div>
      <div class="save">
        <button
          type="button"
          class="ph-btn primary"
          :disabled="!dirty || conflict"
          data-testid="custom-rules-save"
          @click="saveRules"
        >
          {{ t('common.save') }}
        </button>
        <span class="ph-small ph-muted" role="status">{{
          dirty ? t('common.unsaved') : saved ? t('settings.saved') : ''
        }}</span>
      </div>
    </div>

    <h3 class="ph-group-title">{{ t('rules.sites') }}</h3>

    <div class="ph-card">
      <p class="ph-small ph-muted">{{ t('rules.sitesHint') }}</p>
      <div class="live" role="status">
        <p v-if="removed" class="ph-banner info with-action">
          <span>{{ t('common.deleted', { name: removed.domain }) }}</span>
          <button type="button" class="ph-btn ph-small" @click="setSite(removed, removed.action)">
            {{ t('common.undo') }}
          </button>
        </p>
      </div>
      <ul class="list">
        <li v-for="rule in siteRules" :key="rule.domain" class="row">
          <span class="site"
            ><strong>{{ rule.domain }}</strong>
            <span class="ph-tag">{{ t(ACTIONS[rule.action]) }}</span>
            <span v-if="rule.temporary" class="ph-small ph-muted">{{
              t('site.temporary')
            }}</span></span
          >
          <button
            type="button"
            class="ph-btn ph-small danger"
            :aria-label="`${t('common.delete')} ${rule.domain}`"
            @click="setSite(rule, null)"
          >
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
            <span class="ph-muted path">{{ d.path }}</span>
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
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 12px;
  overflow-wrap: anywhere;
}
.warn {
  color: var(--ph-warn);
}
.result details {
  margin-top: 4px;
}
.result dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 12px;
  margin: 6px 0 0;
}
.result dd {
  margin: 0;
}
.site {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 8px;
}
.save {
  display: flex;
  align-items: center;
  gap: 10px;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 6px 4px;
  border-bottom: 0.5px solid var(--ph-separator);
  overflow-wrap: anywhere;
}
.row:last-child {
  border-bottom: none;
}
.path {
  flex: none;
}
</style>
