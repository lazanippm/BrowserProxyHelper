<script setup lang="ts">
import type { Overlay, ProxyBase } from '@proxyhelper/core';
import { computed, onMounted, ref, shallowRef } from 'vue';
import { rpc, type MemberView } from '../../messaging/index.ts';
import NodeName from '../components/NodeName.vue';
import { useStatus } from '../composables/useStatus.ts';
import { errorMessage } from '../format.ts';
import { t } from '../i18n.ts';

const { status } = useStatus();
const overlay = shallowRef<Overlay>({});
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const form = ref({ name: '', type: 'https', server: '', port: '', username: '', password: '' });
const links = ref('');

const manual = computed(() => overlay.value.proxies ?? []);
const profileMembers = computed(() => {
  const s = status.value;
  if (!s) return [];
  const seen = new Map<string, MemberView>();
  for (const group of s.groups) {
    for (const member of group.members) {
      if (member.kind === 'proxy' && member.origin !== 'manual' && !seen.has(member.name)) {
        seen.set(member.name, member);
      }
    }
  }
  return [...seen.values()];
});

/** Reuse the region inferred for a member with the same name as the manual node. */
const regionByName = computed(() => {
  const map = new Map<string, string>();
  for (const group of status.value?.groups ?? []) {
    for (const member of group.members) if (member.region) map.set(member.name, member.region);
  }
  return map;
});

const load = async () => {
  overlay.value = await rpc('getOverlay');
};

const save = async (next: Overlay) => {
  try {
    overlay.value = await rpc('saveOverlay', { overlay: next });
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
  }
};

const add = async () => {
  const f = form.value;
  const proxy: ProxyBase = {
    name: f.name.trim() || `${f.server}:${f.port}`,
    type: f.type === 'socks5' ? 'socks5' : 'http',
    server: f.server.trim(),
    port: Number(f.port),
  };
  if (f.type === 'https') proxy.tls = true;
  if (f.username) proxy.username = f.username;
  if (f.password) proxy.password = f.password;
  if (manual.value.some((p) => p.name === proxy.name)) {
    error.value = t('proxies.duplicate', { name: proxy.name });
    return;
  }
  await save({ ...overlay.value, proxies: [...manual.value, proxy] });
  form.value = { name: '', type: f.type, server: '', port: '', username: '', password: '' };
};

const removeProxy = (name: string) =>
  save({ ...overlay.value, proxies: manual.value.filter((p) => p.name !== name) });

const importLinks = async () => {
  try {
    const result = await rpc('importLinks', { text: links.value });
    notice.value = t('proxies.imported', { count: result.added.length });
    error.value = result.diagnostics.length
      ? result.diagnostics.map((d) => `${d.path ?? ''} ${d.message}`).join('\n')
      : null;
    links.value = '';
    await load();
  } catch (e) {
    error.value = errorMessage(e);
  }
};

onMounted(load);
</script>

<template>
  <section>
    <p v-if="error" class="ph-banner error pre">{{ error }}</p>
    <p v-if="notice" class="ph-banner info">{{ notice }}</p>

    <h3 class="ph-group-title">{{ t('proxies.manual') }}</h3>

    <div class="ph-card">
      <p class="ph-small ph-muted">{{ t('proxies.manualHint') }}</p>
      <ul class="list" data-testid="manual-list">
        <li v-for="p in manual" :key="p.name" class="row">
          <span class="info">
            <NodeName class="node" :name="p.name" :region="regionByName.get(p.name)" />
            <span class="ph-tag">{{ p.type === 'http' && p.tls ? 'https' : p.type }}</span>
            <span class="ph-small ph-muted">{{ p.server }}:{{ p.port }}</span>
          </span>
          <button type="button" class="ph-btn ph-small danger" @click="removeProxy(p.name)">
            {{ t('common.delete') }}
          </button>
        </li>
        <li v-if="!manual.length" class="ph-small ph-muted">{{ t('common.none') }}</li>
      </ul>
      <form class="form" @submit.prevent="add">
        <select v-model="form.type" class="ph-select" :aria-label="t('proxies.type')">
          <option value="https">HTTPS</option>
          <option value="http">HTTP</option>
          <option value="socks5">SOCKS5</option>
        </select>
        <input
          v-model="form.server"
          class="ph-input"
          required
          :placeholder="t('proxies.server')"
          data-testid="manual-server"
        />
        <input
          v-model="form.port"
          class="ph-input port"
          required
          inputmode="numeric"
          pattern="\d{1,5}"
          :placeholder="t('proxies.port')"
          data-testid="manual-port"
        />
        <input
          v-model="form.username"
          class="ph-input"
          :placeholder="t('proxies.username')"
          autocomplete="off"
        />
        <input
          v-model="form.password"
          class="ph-input"
          type="password"
          :placeholder="t('proxies.password')"
          autocomplete="new-password"
        />
        <input
          v-model="form.name"
          class="ph-input"
          :placeholder="t('proxies.name')"
          data-testid="manual-name"
        />
        <button type="submit" class="ph-btn primary" data-testid="manual-add">
          {{ t('common.add') }}
        </button>
      </form>
    </div>

    <h3 class="ph-group-title">{{ t('proxies.import') }}</h3>

    <div class="ph-card">
      <p class="ph-small ph-muted">{{ t('proxies.importHint') }}</p>
      <textarea v-model="links" class="ph-textarea" placeholder="https://user:pass@host:443#name" />
      <button type="button" class="ph-btn primary" :disabled="!links.trim()" @click="importLinks">
        {{ t('common.add') }}
      </button>
    </div>

    <h3 class="ph-group-title">{{ t('proxies.fromProfile') }}</h3>

    <div class="ph-card">
      <ul class="list">
        <li v-for="p in profileMembers" :key="p.name" class="row" :class="{ unusable: !p.usable }">
          <span class="info">
            <NodeName class="node" :name="p.name" :region="p.region" icon />
            <span class="ph-tag">{{ p.type }}</span>
          </span>
          <span class="ph-small ph-muted">{{ p.reason ?? '' }}</span>
        </li>
        <li v-if="!profileMembers.length" class="ph-small ph-muted">{{ t('common.none') }}</li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.list {
  list-style: none;
  margin: 0 0 10px;
  padding: 0;
}
.row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  min-height: 40px;
  padding: 6px 4px;
  border-bottom: 0.5px solid var(--ph-separator);
}
.row:last-child {
  border-bottom: none;
}
.info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.node {
  font-weight: 600;
}
.row.unusable {
  opacity: 0.55;
}
.form {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.port {
  width: 80px;
}
.pre {
  white-space: pre-wrap;
}
</style>
