<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue';
import { rpc, type ProfileDetail } from '../../messaging/index.ts';
import StatusBanners from '../components/StatusBanners.vue';
import { useStatus } from '../composables/useStatus.ts';
import { t } from '../i18n.ts';

const { status, error, act } = useStatus();
const detail = shallowRef<ProfileDetail | null>(null);
const filter = ref<'all' | 'error' | 'warn' | 'info'>('all');

onMounted(async () => {
  const s = await rpc('getStatus');
  detail.value = await rpc('getProfile', { id: s.profile.id });
});
</script>

<template>
  <section>
    <StatusBanners v-if="status" :status="status" :error="error" />
    <div class="ph-card">
      <div class="bar">
        <select v-model="filter" class="ph-select">
          <option value="all">all</option>
          <option value="error">error</option>
          <option value="warn">warn</option>
          <option value="info">info</option>
        </select>
        <button
          type="button"
          class="ph-btn"
          @click="act('providers', () => rpc('refreshProviders'))"
        >
          {{ t('diagnostics.refresh') }}
        </button>
      </div>
      <ul v-if="detail" class="list" data-testid="diagnostics">
        <li
          v-for="(d, i) in detail.diagnostics.filter((x) => filter === 'all' || x.level === filter)"
          :key="i"
          class="row"
          :class="d.level"
        >
          <span class="ph-tag">{{ d.level }}</span>
          <span class="message">{{ d.message }}</span>
          <span class="ph-small ph-muted">{{ d.path ?? '' }}</span>
        </li>
        <li v-if="!detail.diagnostics.length" class="ph-muted">{{ t('diagnostics.none') }}</li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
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
  word-break: break-all;
}
</style>
