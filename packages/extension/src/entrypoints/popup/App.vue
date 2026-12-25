<script setup lang="ts">
import type { Mode } from '@proxyhelper/core';
import { computed, ref } from 'vue';
import { rpc } from '../../messaging/index.ts';
import GroupPanel from '../../ui/components/GroupPanel.vue';
import Icon from '../../ui/components/Icon.vue';
import IdentityTile from '../../ui/components/IdentityTile.vue';
import ModeSwitch from '../../ui/components/ModeSwitch.vue';
import NodeName from '../../ui/components/NodeName.vue';
import SitePanel from '../../ui/components/SitePanel.vue';
import StatusBanners from '../../ui/components/StatusBanners.vue';
import { useIdentity } from '../../ui/composables/useIdentity.ts';
import { useStatus } from '../../ui/composables/useStatus.ts';
import { formatBytes, formatDate, formatTime } from '../../ui/format.ts';
import { t } from '../../ui/i18n.ts';

const { status, error, busy, act } = useStatus();
const { view: identity, load: loadIdentity, reloadActive } = useIdentity();
const site = ref<InstanceType<typeof SitePanel> | null>(null);
const chosenGroup = ref<string | null>(null);

const groups = computed(
  () => status.value?.groups.filter((g) => !g.hidden || g.name === 'GLOBAL') ?? [],
);
const group = computed(() => {
  const s = status.value;
  if (!s) return null;
  const preferred = chosenGroup.value ?? (s.mode === 'global' ? 'GLOBAL' : s.primaryGroup);
  return s.groups.find((g) => g.name === preferred) ?? groups.value[0] ?? null;
});

/** Show the exit below the title, or status text when disabled or direct. */
const exit = computed(() => {
  const s = status.value;
  return s?.enabled && s.mode !== 'direct' && s.exit ? s.exit : null;
});
const subtitle = computed(() => {
  const s = status.value;
  if (!s) return '';
  return s.enabled ? t(`mode.${s.mode}`) : t('power.off');
});

const profileName = computed(() => {
  const p = status.value?.profile;
  if (!p) return '';
  return p.kind === 'default' ? t('profile.default') : p.name;
});
/** Show traffic and expiry on the profile tile, falling back to the last update time. */
const profileMeta = computed(() => {
  const p = status.value?.profile;
  if (!p) return [];
  const lines: string[] = [];
  const info = p.userinfo;
  if (info?.total) {
    lines.push(
      t('profile.traffic', {
        used: formatBytes((info.upload ?? 0) + (info.download ?? 0)),
        total: formatBytes(info.total),
      }),
    );
  }
  if (info?.expire) lines.push(t('profile.expire', { date: formatDate(info.expire * 1000) }));
  else if (p.updatedAt) lines.push(t('profile.updated', { time: formatTime(p.updatedAt) }));
  return lines;
});

const identityOn = computed(() => !!identity.value && identity.value.mode !== 'off');

const reloadSite = () => {
  void site.value?.reload();
  void loadIdentity();
};
const setMode = (mode: Mode) => act('mode', () => rpc('setMode', { mode })).then(reloadSite);
const toggle = () =>
  act('power', () => rpc('setEnabled', { enabled: !status.value?.enabled })).then(reloadSite);
const select = (proxy: string) => {
  const name = group.value?.name;
  if (name) void act('select', () => rpc('selectProxy', { group: name, proxy })).then(reloadSite);
};
const test = () => {
  const name = group.value?.name;
  if (name) void act('test', () => rpc('testGroup', { group: name }));
};
</script>

<template>
  <main class="popup">
    <header class="hero">
      <img class="logo" src="/icon/48.png" alt="" width="32" height="32" />
      <div class="title">
        <strong>{{ t('app.name') }}</strong>
        <NodeName v-if="exit" class="sub" :name="exit" :region="status?.exitRegion" :title="exit" />
        <span v-else class="sub">{{ subtitle }}</span>
      </div>
      <a class="ph-icon-btn" href="options.html" target="_blank" :title="t('common.settings')">
        <Icon name="settings" :size="17" />
      </a>
      <input
        type="checkbox"
        class="power"
        :checked="status?.enabled ?? false"
        :disabled="!status || busy !== null"
        :aria-label="status?.enabled ? t('power.on') : t('power.off')"
        :title="status?.enabled ? t('power.on') : t('power.off')"
        data-testid="power"
        @click.prevent="toggle"
      />
    </header>

    <p v-if="!status" class="ph-muted loading">{{ error ?? t('common.loading') }}</p>
    <template v-else>
      <ModeSwitch
        :mode="status.mode"
        :disabled="!status.enabled || busy !== null"
        @change="setMode"
      />
      <p v-if="!status.enabled" class="ph-banner info">{{ t('power.offHint') }}</p>
      <StatusBanners :status="status" :error="error" />

      <div class="tiles">
        <a
          class="ph-tile"
          href="options.html#profiles"
          target="_blank"
          :title="t('nav.profiles')"
          data-testid="profile"
        >
          <span class="ph-tile-top">
            <span class="ph-tile-icon"><Icon name="profiles" :size="15" :stroke="2.2" /></span>
          </span>
          <span class="ph-tile-title">{{ profileName }}</span>
          <span v-for="line in profileMeta" :key="line" class="ph-tile-meta" :title="line">{{
            line
          }}</span>
        </a>
        <IdentityTile :view="identity" />
      </div>
      <p v-if="status.profile.lastError" class="ph-banner error">
        {{ t('profile.error', { error: status.profile.lastError }) }}
      </p>
      <template v-if="identity && identityOn">
        <p v-if="identity.reloadNeeded" class="ph-banner info reload" data-testid="identity-reload">
          <span>{{ t('identity.reloadNeeded') }}</span>
          <button type="button" class="ph-btn ph-small" @click="reloadActive">
            {{ t('identity.reloadActive') }}
          </button>
        </p>
        <p v-for="problem in identity.problems" :key="problem" class="ph-banner">{{ problem }}</p>
      </template>

      <section v-if="status.enabled && status.mode !== 'direct' && group" class="module">
        <GroupPanel
          :group="group"
          :busy="busy === 'test' || busy === 'select'"
          compact
          @select="select"
          @test="test"
        >
          <template v-if="groups.length > 1" #title>
            <select
              class="ph-select group-picker"
              :value="group.name"
              :title="t('popup.pickGroup')"
              data-testid="group-picker"
              @change="chosenGroup = ($event.target as HTMLSelectElement).value"
            >
              <option v-for="g in groups" :key="g.name" :value="g.name">
                {{ g.label ?? g.name }}
              </option>
            </select>
          </template>
        </GroupPanel>
      </section>

      <SitePanel ref="site" class="module" />
    </template>
  </main>
</template>

<style scoped>
.popup {
  width: 360px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.hero {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 2px;
}
.logo {
  flex: none;
  border-radius: 8px;
}
.title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.title strong {
  font-size: 15px;
  line-height: 1.3;
}
.sub {
  font-size: var(--ph-font-small);
  color: var(--ph-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.power {
  margin-left: 2px;
}
.loading {
  margin: 4px 2px;
}
.tiles {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.module {
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--ph-surface);
  box-shadow: 0 0 0 0.5px var(--ph-separator);
}
.popup > .ph-banner {
  margin: 0;
}
.reload {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.group-picker {
  min-width: 0;
  max-width: 190px;
  font-weight: 600;
}
</style>
