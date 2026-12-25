<script setup lang="ts">
import { ref } from 'vue';
import { rpc } from '../../messaging/index.ts';
import { errorMessage } from '../format.ts';
import { t } from '../i18n.ts';

const includeOverlay = ref(true);
const redact = ref(false);
const text = ref('');
const filename = ref('profile.yaml');
const error = ref<string | null>(null);
const copied = ref(false);

const generate = async () => {
  try {
    const status = await rpc('getStatus');
    const result = await rpc('exportConfig', {
      id: status.profile.id,
      includeOverlay: includeOverlay.value,
      redact: redact.value,
    });
    text.value = result.text;
    filename.value = result.filename;
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
  }
};

const download = () => {
  const url = URL.createObjectURL(new Blob([text.value], { type: 'text/yaml' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.value;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const copy = async () => {
  await navigator.clipboard.writeText(text.value);
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
};
</script>

<template>
  <section>
    <p v-if="error" class="ph-banner error">{{ error }}</p>
    <h3 class="ph-group-title">{{ t('io.export') }}</h3>
    <div class="ph-card ph-form">
      <label class="check">
        <input v-model="includeOverlay" type="checkbox" />
        <span>{{ t('io.includeOverlay') }}</span>
      </label>
      <label class="check">
        <input v-model="redact" type="checkbox" />
        <span>{{ t('io.redact') }}</span>
      </label>
      <div class="actions">
        <button type="button" class="ph-btn" :disabled="!text" @click="copy">
          {{ copied ? t('common.copied') : t('common.copy') }}
        </button>
        <button type="button" class="ph-btn" :disabled="!text" @click="download">
          {{ t('common.download') }}
        </button>
        <button type="button" class="ph-btn primary" data-testid="export-run" @click="generate">
          {{ t('io.export') }}
        </button>
      </div>
    </div>
    <p class="ph-footnote">{{ t('io.exportHint') }}</p>
    <div v-if="text" class="ph-card">
      <textarea class="ph-textarea tall" readonly :value="text" data-testid="export-text" />
    </div>
  </section>
</template>

<style scoped>
.tall {
  min-height: 360px;
  border: none;
  box-shadow: none;
  padding: 0;
}
</style>
