<script setup lang="ts">
import { registrableDomain } from '@proxyhelper/core';
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { onBackgroundEvent, rpc, type LogEntryView } from '../../messaging/index.ts';
import { useStatus } from '../composables/useStatus.ts';
import { errorMessage, formatTime } from '../format.ts';
import { hintText } from '../hint.ts';
import { t, type MessageKey } from '../i18n.ts';
import { otherExitText, routeExit, routeReason } from '../route.ts';

const TYPES: Record<string, MessageKey | undefined> = {
  main_frame: 'log.type.page',
  sub_frame: 'log.type.frame',
  script: 'log.type.script',
  stylesheet: 'log.type.style',
  image: 'log.type.image',
  font: 'log.type.font',
  media: 'log.type.media',
  xmlhttprequest: 'log.type.fetch',
  ping: 'log.type.ping',
  other: 'log.type.other',
};
const typeName = (type: string) => {
  const key = TYPES[type];
  return key ? t(key) : type;
};

const { status } = useStatus();
const entries = shallowRef<LogEntryView[]>([]);
const failuresOnly = ref(false);
const search = ref('');
const error = ref<string | null>(null);
const notice = ref<{ text: string; undo: () => unknown } | null>(null);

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
  try {
    await rpc('clearLog', {});
  } catch (e) {
    error.value = errorMessage(e);
    return;
  }
  await load();
};

/** Logged routes stay as they were, so say what changed and offer the way back. */
const addRule = async (entry: LogEntryView, action: 'proxy' | 'direct') => {
  const domain = registrableDomain(entry.host);
  try {
    const previous = (await rpc('getSiteRules')).find((rule) => rule.domain === domain);
    // A changed rule lasts as long as before.
    await rpc('setSiteRule', { domain, action, temporary: previous?.temporary });
    error.value = null;
    notice.value = {
      text: [
        t(action === 'proxy' ? 'log.proxyAdded' : 'log.directAdded', { domain }),
        ...(status.value?.mode === 'rule' ? [] : [t('site.smartOnly')]),
      ].join(' '),
      undo: async () => {
        try {
          await rpc('setSiteRule', previous ?? { domain, action: null });
          notice.value = null;
        } catch (e) {
          error.value = errorMessage(e);
        }
      },
    };
  } catch (e) {
    error.value = errorMessage(e);
  }
};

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
    <p v-if="error" class="ph-banner error" role="alert">{{ error }}</p>
    <div class="ph-live" role="status" data-testid="log-notice">
      <p v-if="notice" class="ph-banner info with-action">
        <span>{{ notice.text }}</span>
        <button type="button" class="ph-btn ph-small" @click="notice.undo()">
          {{ t('common.undo') }}
        </button>
      </p>
    </div>
    <div class="ph-card bar">
      <input
        v-model="search"
        class="ph-input wide"
        :placeholder="t('log.search')"
        :aria-label="t('log.search')"
      />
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
                <span class="ph-tag">{{ typeName(entry.type) }}</span>
                {{ entry.outcome === 'error' ? entry.error : entry.statusCode }} ·
                <span :title="entry.route.pac">{{ routeExit(entry.route, status) }}</span> ·
                <span :title="entry.route.rule ?? ''">{{ routeReason(entry.route) }}</span>
              </div>
              <div v-if="entry.otherExit" class="hint ph-small" data-testid="log-other-exit">
                {{ otherExitText(entry.otherExit) }}
              </div>
              <div v-if="entry.hint" class="hint ph-small" data-testid="log-hint">
                {{ hintText(entry.hint) }}
              </div>
            </td>
            <td class="actions">
              <button
                type="button"
                class="ph-btn ph-small"
                :title="t('log.ruleFor', { domain: registrableDomain(entry.host) })"
                @click="addRule(entry, 'proxy')"
              >
                {{ t('site.alwaysProxy') }}
              </button>
              <button
                type="button"
                class="ph-btn ph-small"
                :title="t('log.ruleFor', { domain: registrableDomain(entry.host) })"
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
@media (hover: none) {
  .actions .ph-btn {
    opacity: 1;
  }
}
</style>
