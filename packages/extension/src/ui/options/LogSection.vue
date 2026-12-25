<script setup lang="ts">
import { registrableDomain } from '@proxyhelper/core';
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { onBackgroundEvent, rpc, type LogEntryView } from '../../messaging/index.ts';
import { errorMessage, formatTime } from '../format.ts';
import { hintText } from '../hint.ts';
import { t } from '../i18n.ts';

const entries = shallowRef<LogEntryView[]>([]);
const failuresOnly = ref(false);
const search = ref('');
const error = ref<string | null>(null);

const load = async () => {
  try {
    entries.value = await rpc('getLog', {
      failuresOnly: failuresOnly.value,
      search: search.value,
      limit: 300,
    });
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
  }
};

const clear = async () => {
  await rpc('clearLog', {});
  await load();
};

const addRule = async (entry: LogEntryView, action: 'proxy' | 'direct') => {
  await rpc('setSiteRule', { domain: registrableDomain(entry.host), action });
  await load();
};

const routeText = (entry: LogEntryView) =>
  entry.route.kind === 'rule' ? (entry.route.rule ?? '') : entry.route.kind;

watch([failuresOnly, search], () => void load());
let off: (() => void) | undefined;
onMounted(() => {
  void load();
  off = onBackgroundEvent((event) => {
    if (event.type === 'log-changed') void load();
  });
});
onBeforeUnmount(() => off?.());
</script>

<template>
  <section>
    <p class="ph-small ph-muted">{{ t('log.hint') }}</p>
    <p v-if="error" class="ph-banner error">{{ error }}</p>
    <div class="ph-card bar">
      <input v-model="search" class="ph-input wide" :placeholder="t('log.search')" />
      <label class="check"
        ><input v-model="failuresOnly" type="checkbox" /> {{ t('log.failuresOnly') }}</label
      >
      <button type="button" class="ph-btn" @click="clear">{{ t('log.clear') }}</button>
    </div>
    <div class="ph-card table">
      <table class="log" data-testid="request-log">
        <tbody>
          <tr
            v-for="entry in entries"
            :key="`${entry.time}-${entry.url}`"
            :class="{ failed: entry.outcome === 'error' }"
          >
            <td class="time ph-small ph-muted">{{ formatTime(entry.time) }}</td>
            <td class="main">
              <div class="url" :title="entry.url">{{ entry.url }}</div>
              <div class="ph-small ph-muted">
                <span class="ph-tag">{{ entry.type }}</span>
                {{ entry.outcome === 'error' ? entry.error : entry.statusCode }}
                · {{ routeText(entry) }} · {{ entry.route.via.join(' → ') || entry.route.pac }}
              </div>
              <div v-if="entry.hint" class="hint ph-small" data-testid="log-hint">
                {{ hintText(entry.hint) }}
              </div>
            </td>
            <td class="actions">
              <button
                type="button"
                class="ph-btn ph-small"
                :title="t('log.ruleFor', { domain: entry.host })"
                @click="addRule(entry, 'proxy')"
              >
                {{ t('site.alwaysProxy') }}
              </button>
              <button
                type="button"
                class="ph-btn ph-small"
                :title="t('log.ruleFor', { domain: entry.host })"
                @click="addRule(entry, 'direct')"
              >
                {{ t('site.alwaysDirect') }}
              </button>
            </td>
          </tr>
          <tr v-if="!entries.length">
            <td class="ph-muted">{{ t('log.empty') }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.bar {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 8px 12px;
}
.table {
  padding: 2px 12px;
}
.wide {
  flex: 1;
}
.check {
  display: flex;
  gap: 4px;
  align-items: center;
  white-space: nowrap;
}
.log {
  width: 100%;
  border-collapse: collapse;
}
.log td {
  border-top: 0.5px solid var(--ph-separator);
  padding: 7px 4px;
  vertical-align: top;
}
.log tr:first-child td {
  border-top: none;
}
.time {
  white-space: nowrap;
  width: 104px;
}
.main {
  max-width: 0;
  width: 100%;
}
.url {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
tr.failed .url {
  color: var(--ph-danger);
}
.hint {
  color: var(--ph-warn);
  margin-top: 2px;
}
.actions {
  white-space: nowrap;
}
.actions .ph-btn + .ph-btn {
  margin-left: 4px;
}
/* Reveal row actions on hover or keyboard focus. */
.actions .ph-btn {
  opacity: 0;
  transition: opacity 0.12s;
}
tr:hover .actions .ph-btn,
tr:focus-within .actions .ph-btn {
  opacity: 1;
}
</style>
