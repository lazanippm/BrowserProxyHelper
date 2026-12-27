<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { rpc, type ExportResult, type ProfileSummary } from '../../messaging/index.ts';
import BackupCard from '../components/BackupCard.vue';
import { errorMessage } from '../format.ts';
import { t } from '../i18n.ts';
import { saveFile } from '../save-file.ts';

const profiles = shallowRef<ProfileSummary[]>([]);
/** Profile ID, or an empty string for the default profile. */
const profile = ref<string | null>(null);
const includeOverlay = ref(true);
const redact = ref(false);
const previewing = ref(false);
const text = ref('');
const error = ref<string | null>(null);
const copied = ref(false);

const options = computed(() => ({
  id: profile.value || null,
  includeOverlay: includeOverlay.value,
  redact: redact.value,
}));

/** Build the file from the current options. Return null if they change before it is ready. */
const generate = async (): Promise<ExportResult | null> => {
  const requested = options.value;
  try {
    const result = await rpc('exportConfig', requested);
    if (requested !== options.value) return null;
    error.value = null;
    return result;
  } catch (e) {
    if (requested === options.value) error.value = errorMessage(e);
    return null;
  }
};

const preview = async () => {
  previewing.value = true;
  const result = await generate();
  if (result) text.value = result.text;
};

// Remove text made with other options at once, so nobody copies a secret they just chose to hide.
watch(
  options,
  () => {
    text.value = '';
    if (previewing.value) void preview();
  },
  { flush: 'sync' },
);

const download = async () => {
  const result = await generate();
  if (result) saveFile(result, 'text/yaml');
};

const copy = async () => {
  const result = await generate();
  if (!result) return;
  try {
    await navigator.clipboard.writeText(result.text);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  } catch (e) {
    error.value = errorMessage(e);
  }
};

onMounted(async () => {
  try {
    profiles.value = await rpc('listProfiles');
    profile.value = profiles.value.find((p) => p.active)?.id ?? '';
  } catch (e) {
    error.value = errorMessage(e);
  }
});
</script>

<template>
  <section>
    <BackupCard />
    <h3 class="ph-group-title">{{ t('io.export') }}</h3>
    <p v-if="error" class="ph-banner error" role="alert">{{ error }}</p>
    <div class="ph-card ph-form">
      <label>
        <span>{{ t('io.profile') }}</span>
        <select v-model="profile" class="ph-select" data-testid="export-profile">
          <option value="">{{ t('profile.default') }}</option>
          <option v-for="p in profiles" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
      </label>
      <label class="check">
        <input v-model="includeOverlay" type="checkbox" />
        <span>{{ t('io.includeOverlay') }}</span>
      </label>
      <label class="check">
        <input v-model="redact" type="checkbox" aria-describedby="export-hint" />
        <span>{{ t('io.redact') }}</span>
      </label>
      <div class="actions">
        <button
          type="button"
          class="ph-btn"
          :disabled="profile === null"
          data-testid="export-run"
          @click="preview"
        >
          {{ t('io.preview') }}
        </button>
        <button type="button" class="ph-btn" :disabled="profile === null" @click="copy">
          {{ copied ? t('common.copied') : t('common.copy') }}
        </button>
        <button type="button" class="ph-btn primary" :disabled="profile === null" @click="download">
          {{ t('common.download') }}
        </button>
      </div>
    </div>
    <p id="export-hint" class="ph-footnote" data-testid="export-hint">
      {{ redact ? t('io.hintRedacted') : t('io.hintPlain') }}
    </p>
    <div v-if="previewing" class="ph-card">
      <textarea
        class="ph-textarea tall"
        readonly
        :value="text"
        :aria-label="t('io.preview')"
        data-testid="export-text"
      />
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
