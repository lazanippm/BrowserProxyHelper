<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, type Component } from 'vue';
import Icon, { type IconName } from '../../ui/components/Icon.vue';
import SiteAccessBanner from '../../ui/components/SiteAccessBanner.vue';
import { useStatus } from '../../ui/composables/useStatus.ts';
import { unsaved } from '../../ui/composables/useUnsaved.ts';
import { t, type MessageKey } from '../../ui/i18n.ts';
import AboutSection from '../../ui/options/AboutSection.vue';
import DiagnosticsSection from '../../ui/options/DiagnosticsSection.vue';
import ExportSection from '../../ui/options/ExportSection.vue';
import GroupsSection from '../../ui/options/GroupsSection.vue';
import IdentitySection from '../../ui/options/IdentitySection.vue';
import LogSection from '../../ui/options/LogSection.vue';
import ProfilesSection from '../../ui/options/ProfilesSection.vue';
import ProxiesSection from '../../ui/options/ProxiesSection.vue';
import RulesSection from '../../ui/options/RulesSection.vue';
import SettingsSection from '../../ui/options/SettingsSection.vue';

interface Section {
  id: string;
  label: MessageKey;
  icon: IconName;
  /** Give each sidebar icon a distinct background color, as in macOS System Settings. */
  color: string;
  component: Component;
  /** Find the section in the sidebar search by these labels as well as by its name. */
  contains?: MessageKey[];
}

const sections: Section[] = [
  {
    id: 'profiles',
    label: 'nav.profiles',
    icon: 'profiles',
    color: 'var(--ph-accent)',
    component: ProfilesSection,
    contains: ['profiles.url', 'profiles.addLocal', 'profiles.localText'],
  },
  {
    id: 'proxies',
    label: 'nav.proxies',
    icon: 'nodes',
    color: 'var(--ph-indigo)',
    component: ProxiesSection,
    contains: ['proxies.manual', 'proxies.add', 'proxies.import'],
  },
  {
    id: 'groups',
    label: 'nav.groups',
    icon: 'groups',
    color: 'var(--ph-purple)',
    component: GroupsSection,
  },
  {
    id: 'rules',
    label: 'nav.rules',
    icon: 'rules',
    color: 'var(--ph-orange)',
    component: RulesSection,
    contains: ['rules.custom', 'rules.sites', 'rules.tester'],
  },
  { id: 'log', label: 'nav.log', icon: 'log', color: 'var(--ph-gray)', component: LogSection },
  {
    id: 'identity',
    label: 'nav.identity',
    icon: 'identity',
    color: 'var(--ph-green)',
    component: IdentitySection,
    contains: [
      'identity.mode',
      'identity.country',
      'identity.part.timezone',
      'identity.part.language',
      'identity.part.acceptLanguage',
      'identity.exclude',
      'identity.webrtc',
    ],
  },
  {
    id: 'io',
    label: 'nav.io',
    icon: 'io',
    color: 'var(--ph-teal)',
    component: ExportSection,
    contains: ['backup.title', 'backup.choose', 'io.export', 'io.redact'],
  },
  {
    id: 'settings',
    label: 'nav.settings',
    icon: 'settings',
    color: 'var(--ph-gray)',
    component: SettingsSection,
    contains: [
      'settings.preset',
      'settings.language',
      'settings.autoTest',
      'settings.requestLog',
      'settings.incognito',
      'settings.localResolve',
      'settings.bypass',
      'settings.userAgent',
      'settings.geodata',
    ],
  },
  {
    id: 'diagnostics',
    label: 'nav.diagnostics',
    icon: 'diagnostics',
    color: 'var(--ph-red)',
    component: DiagnosticsSection,
    contains: ['diagnostics.refresh'],
  },
  {
    id: 'about',
    label: 'nav.about',
    icon: 'about',
    color: 'var(--ph-gray)',
    component: AboutSection,
  },
];

const current = ref(location.hash.slice(1) || 'profiles');
const active = computed(() => sections.find((s) => s.id === current.value) ?? sections[0]!);
const { status } = useStatus();
const query = ref('');
const visible = computed(() => {
  const q = query.value.trim().toLowerCase();
  return q
    ? sections.filter((s) =>
        [s.label, ...(s.contains ?? [])].some((key) => t(key).toLowerCase().includes(q)),
      )
    : sections;
});

/** Keep only sections with unsaved input, so every other section loads current data when it opens. */
const kept = computed(() =>
  sections
    .filter((s) => unsaved.has(s.id))
    .map((s) => (s.component as { __name?: string }).__name ?? ''),
);

const onHash = () => (current.value = location.hash.slice(1) || 'profiles');
const onLeave = (event: BeforeUnloadEvent) => {
  if (unsaved.size) event.preventDefault();
};
onMounted(() => {
  addEventListener('hashchange', onHash);
  addEventListener('beforeunload', onLeave);
});
onBeforeUnmount(() => {
  removeEventListener('hashchange', onHash);
  removeEventListener('beforeunload', onLeave);
});
</script>

<template>
  <div class="layout">
    <nav class="sidebar">
      <div class="app">
        <img src="/icon/48.png" alt="" width="24" height="24" />
        <span>{{ t('app.name') }}</span>
      </div>
      <label class="search">
        <Icon name="search" :size="14" />
        <input v-model="query" type="search" :placeholder="t('nav.search')" />
      </label>
      <a
        v-for="s in visible"
        :key="s.id"
        :href="`#${s.id}`"
        class="item"
        :class="{ active: s.id === active.id }"
        :aria-current="s.id === active.id ? 'page' : undefined"
        :data-testid="`nav-${s.id}`"
      >
        <span class="tile" :style="{ background: s.color }"
          ><Icon :name="s.icon" :size="14" :stroke="2.2"
        /></span>
        <span class="label">{{ t(s.label) }}</span>
        <span
          v-if="unsaved.has(s.id)"
          class="dot"
          role="img"
          :aria-label="t('common.unsaved')"
          :title="t('common.unsaved')"
        />
      </a>
      <p v-if="!visible.length" class="empty ph-small ph-muted">{{ t('nav.noMatch') }}</p>
    </nav>
    <main class="content">
      <header class="title">
        <span class="tile big" :style="{ background: active.color }"
          ><Icon :name="active.icon" :size="20" :stroke="2.1"
        /></span>
        <h2>{{ t(active.label) }}</h2>
      </header>
      <SiteAccessBanner
        v-if="status?.enabled && status.siteAccess === 'unrouted'"
        :access="status.siteAccess"
      />
      <KeepAlive :include="kept">
        <component :is="active.component" :key="active.id" />
      </KeepAlive>
    </main>
  </div>
</template>

<style scoped>
.layout {
  display: flex;
  min-height: 100vh;
}
.sidebar {
  position: sticky;
  top: 0;
  align-self: flex-start;
  width: 236px;
  height: 100vh;
  flex: none;
  overflow-y: auto;
  padding: 14px 10px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  background: var(--ph-sidebar);
  border-right: 0.5px solid var(--ph-separator);
}
.app {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 2px 8px 14px;
  font-size: 16px;
  font-weight: 700;
}
.app img {
  border-radius: 6px;
}
.search {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 4px 10px;
  padding: 0 9px;
  height: 30px;
  border-radius: 8px;
  background: var(--ph-fill-strong);
  color: var(--ph-secondary);
}
.search input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  outline: none;
  color: var(--ph-fg);
}
.search input::placeholder {
  color: var(--ph-secondary);
}
.item {
  display: flex;
  align-items: center;
  gap: 9px;
  min-height: 34px;
  padding: 5px 9px;
  border-radius: 7px;
  color: var(--ph-fg);
  text-decoration: none;
}
.item:hover {
  text-decoration: none;
  background: var(--ph-fill);
}
.item.active {
  background: var(--ph-accent);
  color: var(--ph-accent-fg);
}
.tile {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  flex: none;
  border-radius: 6px;
  color: #fff;
  box-shadow: inset 0 0 0 0.5px rgba(0, 0, 0, 0.08);
}
.tile.big {
  width: 34px;
  height: 34px;
  border-radius: 9px;
}
.label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dot {
  width: 8px;
  height: 8px;
  flex: none;
  margin-left: auto;
  border-radius: 50%;
  background: var(--ph-orange);
}
.item.active .dot {
  background: currentcolor;
}
.empty {
  margin: 8px;
}
.content {
  flex: 1;
  min-width: 0;
  max-width: 900px;
  padding: 26px 36px 56px;
}
.title {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 22px;
}
.title h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
}
</style>
