<script setup lang="ts">
import { nextTick, onMounted, ref, shallowRef, useTemplateRef } from 'vue';
import { rpc, type BackupSummary } from '../../messaging/index.ts';
import { errorMessage, formatDate, formatTime } from '../format.ts';
import { t } from '../i18n.ts';
import { saveFile } from '../save-file.ts';

const error = ref<string | null>(null);
const busy = ref(false);
/** A checked file that waits for the user's decision. */
const chosen = shallowRef<{ text: string; summary: BackupSummary } | null>(null);
const restored = shallowRef<{ at: number } | null>(null);
const fileInput = useTemplateRef<HTMLInputElement>('fileInput');
const confirmButton = useTemplateRef<HTMLButtonElement>('confirmButton');

const run = async (task: () => Promise<void>) => {
  busy.value = true;
  error.value = null;
  try {
    await task();
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
};

const download = () => run(async () => saveFile(await rpc('createBackup'), 'application/json'));

const readFile = (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  chosen.value = null;
  void run(async () => {
    const text = await file.text();
    chosen.value = { text, summary: await rpc('inspectBackup', { text }) };
    void nextTick(() => confirmButton.value?.focus());
  });
  // Allow choosing the same file again.
  input.value = '';
};

/** The language is part of the data, and a page cannot change it without a reload. */
const replace = (task: () => Promise<void>) =>
  run(async () => {
    const { language } = await rpc('getSettings');
    await task();
    chosen.value = null;
    restored.value = await rpc('getRestore');
    if ((await rpc('getSettings')).language !== language) location.reload();
  });
const restore = () => {
  const text = chosen.value?.text;
  if (text !== undefined) void replace(() => rpc('restoreBackup', { text }));
};
const undo = () => replace(() => rpc('undoRestore'));

onMounted(() => run(async () => void (restored.value = await rpc('getRestore'))));
</script>

<template>
  <h3 class="ph-group-title">{{ t('backup.title') }}</h3>
  <div class="ph-card" data-testid="backup">
    <p v-if="error" class="ph-banner error" role="alert">{{ error }}</p>
    <div role="status">
      <p v-if="restored" class="ph-banner info with-action" data-testid="backup-restored">
        <span>{{ t('backup.restored', { time: formatTime(restored.at) }) }}</span>
        <button type="button" class="ph-btn ph-small" :disabled="busy" @click="undo">
          {{ t('common.undo') }}
        </button>
      </p>
    </div>
    <p class="hint">{{ t('backup.hint') }}</p>
    <div v-if="chosen" class="ph-banner" data-testid="backup-confirm">
      <strong>{{ t('backup.from', { date: formatDate(chosen.summary.createdAt) }) }}</strong>
      <dl>
        <dt>{{ t('nav.profiles') }}</dt>
        <dd>{{ chosen.summary.profiles.join(t('common.listSeparator')) || t('common.none') }}</dd>
        <dt>{{ t('proxies.manual') }}</dt>
        <dd>{{ chosen.summary.proxies }}</dd>
        <dt>{{ t('rules.custom') }}</dt>
        <dd>{{ chosen.summary.rules }}</dd>
        <dt>{{ t('rules.sites') }}</dt>
        <dd>{{ chosen.summary.siteRules }}</dd>
      </dl>
      <p>{{ t('backup.warning') }}</p>
      <div class="actions">
        <button type="button" class="ph-btn" :disabled="busy" @click="chosen = null">
          {{ t('common.cancel') }}
        </button>
        <button
          ref="confirmButton"
          type="button"
          class="ph-btn primary"
          :disabled="busy"
          data-testid="backup-replace"
          @click="restore"
        >
          {{ t('backup.replace') }}
        </button>
      </div>
    </div>
    <div v-else class="actions">
      <input
        ref="fileInput"
        type="file"
        accept=".json,application/json"
        hidden
        data-testid="backup-file"
        @change="readFile"
      />
      <button type="button" class="ph-btn" :disabled="busy" @click="fileInput?.click()">
        {{ t('backup.choose') }}
      </button>
      <button
        type="button"
        class="ph-btn primary"
        :disabled="busy"
        data-testid="backup-download"
        @click="download"
      >
        {{ t('backup.download') }}
      </button>
    </div>
  </div>
  <p class="ph-footnote">{{ t('backup.private') }}</p>
</template>

<style scoped>
.hint {
  margin: 0 0 12px;
}
[role='status'] > .ph-banner {
  margin-top: 0;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 2px 14px;
  margin: 8px 0;
}
dd {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
