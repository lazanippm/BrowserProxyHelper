<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { rpc, type ProfileDetail } from '../../messaging/index.ts';
import StatusBanners from '../components/StatusBanners.vue';
import { useStatus } from '../composables/useStatus.ts';
import { errorMessage } from '../format.ts';
import { t } from '../i18n.ts';

const { status, error, busy, act } = useStatus();
const detail = shallowRef<ProfileDetail | null>(null);
const LEVELS = ['all', 'error', 'warn', 'info'] as const;
const filter = ref<(typeof LEVELS)[number]>('all');

const shown = computed(() =>
  (detail.value?.diagnostics ?? []).filter(
    (d) => filter.value === 'all' || d.level === filter.value,
  ),
);

// Rule sets finish downloading and profiles change while this page is open.
watch(status, async (next) => {
  if (!next) return;
  try {
    detail.value = await rpc('getProfile', { id: next.profile.id });
  } catch (e) {
    error.value = errorMessage(e);
  }
});
</script>

<template>
  <section>
    <StatusBanners v-if="status" :status="status" :error="error" />
    <p v-else-if="error" class="ph-banner error" role="alert">{{ error }}</p>
    <div class="ph-card">
      <div class="bar">
        <select v-model="filter" class="ph-select" :aria-label="t('diagnostics.filter')">
          <option v-for="level in LEVELS" :key="level" :value="level">
            {{ t(`diagnostics.${level}`) }}
          </option>
        </select>
        <button
          type="button"
          class="ph-btn"
          :disabled="!!busy"
          @click="act('providers', () => rpc('refreshProviders'))"
        >
          {{ t('diagnostics.refresh') }}
        </button>
      </div>
      <ul v-if="detail" class="list" data-testid="diagnostics">
        <li v-for="(d, i) in shown" :key="i" class="row" :class="d.level">
          <span class="ph-tag">{{ t(`diagnostics.${d.level}`) }}</span>
          <span class="message">{{ d.message }}</span>
          <span class="ph-small ph-muted">{{ d.path ?? '' }}</span>
        </li>
        <li v-if="!shown.length" class="ph-muted">
          {{ t(detail.diagnostics.length ? 'diagnostics.noMatch' : 'diagnostics.none') }}
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.banners {
  margin-bottom: 12px;
}
.bar {
  display: flex;
  gap: 8px;
  margin-bottom: 10px;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.row {
  display: flex;
  gap: 8px;
  padding: 6px 4px;
  border-bottom: 0.5px solid var(--ph-separator);
  align-items: baseline;
}
.row:last-child {
  border-bottom: none;
}
.row.error .ph-tag {
  color: var(--ph-danger);
}
.row.warn .ph-tag {
  color: var(--ph-warn);
}
.message {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
