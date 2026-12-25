<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import {
  onBackgroundEvent,
  rpc,
  type ProfileDetail,
  type ProfileSummary,
} from '../../messaging/index.ts';
import { errorMessage, formatBytes, formatDate, formatTime } from '../format.ts';
import { t } from '../i18n.ts';

const profiles = shallowRef<ProfileSummary[]>([]);
const defaultActive = ref(false);
const error = ref<string | null>(null);
const busy = ref<string | null>(null);
const remote = ref({ url: '', name: '', userAgent: '' });
const local = ref({ name: '', text: '' });
const detail = shallowRef<ProfileDetail | null>(null);
const editText = ref('');

const load = async () => {
  try {
    profiles.value = await rpc('listProfiles');
    defaultActive.value = !profiles.value.some((p) => p.active);
  } catch (e) {
    error.value = errorMessage(e);
  }
};

const run = async (label: string, task: () => Promise<unknown>) => {
  busy.value = label;
  error.value = null;
  try {
    await task();
    await load();
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = null;
  }
};

const addRemote = () =>
  run('add-remote', async () => {
    await rpc('addRemoteProfile', {
      url: remote.value.url,
      ...(remote.value.name ? { name: remote.value.name } : {}),
      ...(remote.value.userAgent ? { userAgent: remote.value.userAgent } : {}),
    });
    remote.value = { url: '', name: '', userAgent: '' };
  });

const addLocal = () =>
  run('add-local', async () => {
    await rpc('addLocalProfile', { name: local.value.name, text: local.value.text });
    local.value = { name: '', text: '' };
  });

const readFile = async (event: Event) => {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  local.value.text = await file.text();
  if (!local.value.name) local.value.name = file.name.replace(/\.(ya?ml|txt|conf)$/i, '');
};

const show = async (id: string | null) => {
  try {
    detail.value = await rpc('getProfile', { id });
    editText.value = detail.value.text;
  } catch (e) {
    error.value = errorMessage(e);
  }
};

const saveText = () =>
  run('save-text', async () => {
    if (!detail.value?.id) return;
    detail.value = await rpc('saveProfileText', { id: detail.value.id, text: editText.value });
  });

const rename = (profile: ProfileSummary) => {
  const name = prompt(t('common.rename'), profile.name);
  if (name) void run('rename', () => rpc('renameProfile', { id: profile.id, name }));
};

const remove = (profile: ProfileSummary) => {
  if (confirm(t('common.confirmDelete', { name: profile.name }))) {
    void run('delete', () => rpc('deleteProfile', { id: profile.id }));
  }
};

let off: (() => void) | undefined;
onMounted(() => {
  void load();
  off = onBackgroundEvent((event) => {
    if (event.type === 'profiles-changed') void load();
  });
});
onBeforeUnmount(() => off?.());
</script>

<template>
  <section>
    <p v-if="error" class="ph-banner error" data-testid="profiles-error">{{ error }}</p>

    <div class="ph-card">
      <ul class="list" data-testid="profile-list">
        <li class="row" :class="{ active: defaultActive }">
          <div class="info">
            <strong>{{ t('profile.default') }}</strong>
            <span class="ph-small ph-muted">{{ t('profile.defaultHint') }}</span>
          </div>
          <div class="actions">
            <span v-if="defaultActive" class="ph-tag">{{ t('common.inUse') }}</span>
            <button
              v-else
              type="button"
              class="ph-btn ph-small"
              :disabled="!!busy"
              @click="run('use', () => rpc('setActiveProfile', { id: null }))"
            >
              {{ t('common.use') }}
            </button>
            <button type="button" class="ph-btn ph-small" @click="show(null)">
              {{ t('common.view') }}
            </button>
          </div>
        </li>
        <li
          v-for="p in profiles"
          :key="p.id"
          class="row"
          :class="{ active: p.active }"
          :data-profile="p.name"
        >
          <div class="info">
            <strong>{{ p.name }}</strong>
            <span class="ph-tag">{{
              p.kind === 'remote' ? t('profiles.remote') : t('profiles.local')
            }}</span>
            <span v-if="p.userinfo?.total" class="ph-small ph-muted">
              {{
                t('profile.traffic', {
                  used: formatBytes((p.userinfo.upload ?? 0) + (p.userinfo.download ?? 0)),
                  total: formatBytes(p.userinfo.total),
                })
              }}
            </span>
            <span v-if="p.userinfo?.expire" class="ph-small ph-muted">
              {{ t('profile.expire', { date: formatDate(p.userinfo.expire * 1000) }) }}
            </span>
            <span v-if="p.updatedAt" class="ph-small ph-muted">{{
              t('profile.updated', { time: formatTime(p.updatedAt) })
            }}</span>
            <span v-if="p.lastError" class="ph-small error-text">{{
              t('profile.error', { error: p.lastError })
            }}</span>
          </div>
          <div class="actions">
            <span v-if="p.active" class="ph-tag">{{ t('common.inUse') }}</span>
            <button
              v-else
              type="button"
              class="ph-btn ph-small"
              :disabled="!!busy"
              @click="run('use', () => rpc('setActiveProfile', { id: p.id }))"
            >
              {{ t('common.use') }}
            </button>
            <button
              v-if="p.kind === 'remote'"
              type="button"
              class="ph-btn ph-small"
              :disabled="!!busy"
              @click="run('refresh', () => rpc('refreshProfile', { id: p.id }))"
            >
              {{ t('common.update') }}
            </button>
            <button type="button" class="ph-btn ph-small" @click="show(p.id)">
              {{ t('common.view') }}
            </button>
            <button type="button" class="ph-btn ph-small" @click="rename(p)">
              {{ t('common.rename') }}
            </button>
            <button
              type="button"
              class="ph-btn ph-small danger"
              :disabled="!!busy"
              @click="remove(p)"
            >
              {{ t('common.delete') }}
            </button>
          </div>
        </li>
      </ul>
    </div>

    <h3 class="ph-group-title">{{ t('profiles.addRemote') }}</h3>

    <div class="ph-card">
      <form class="form" @submit.prevent="addRemote">
        <input
          v-model="remote.url"
          class="ph-input wide"
          type="url"
          required
          :placeholder="t('profiles.url')"
          data-testid="remote-url"
        />
        <input v-model="remote.name" class="ph-input" :placeholder="t('profiles.name')" />
        <input v-model="remote.userAgent" class="ph-input" :placeholder="t('profiles.userAgent')" />
        <button
          type="submit"
          class="ph-btn primary"
          :disabled="busy === 'add-remote'"
          data-testid="remote-add"
        >
          {{ t('common.add') }}
        </button>
      </form>
    </div>

    <h3 class="ph-group-title">{{ t('profiles.addLocal') }}</h3>

    <div class="ph-card">
      <form class="form column" @submit.prevent="addLocal">
        <div class="form">
          <input
            v-model="local.name"
            class="ph-input"
            required
            :placeholder="t('profiles.localName')"
            data-testid="local-name"
          />
          <label class="ph-btn">
            {{ t('profiles.chooseFile') }}
            <input type="file" accept=".yaml,.yml,.txt,.conf" hidden @change="readFile" />
          </label>
        </div>
        <textarea
          v-model="local.text"
          class="ph-textarea"
          required
          :placeholder="t('profiles.localText')"
          data-testid="local-text"
        />
        <div>
          <button
            type="submit"
            class="ph-btn primary"
            :disabled="busy === 'add-local'"
            data-testid="local-add"
          >
            {{ t('common.add') }}
          </button>
        </div>
      </form>
    </div>

    <template v-if="detail">
      <h3 class="ph-group-title">
        {{ detail.kind === 'default' ? t('profile.default') : detail.name }}
      </h3>
      <div class="ph-card" data-testid="profile-detail">
        <p class="ph-small ph-muted">
          {{
            t('profiles.stats', {
              proxies: detail.stats.proxies,
              usable: detail.stats.usable,
              groups: detail.stats.groups,
              rules: detail.stats.rules,
              skipped: detail.stats.skippedRules,
            })
          }}
        </p>
        <p v-if="Object.keys(detail.stats.byType).length" class="ph-small ph-muted">
          <span v-for="(count, type) in detail.stats.byType" :key="type" class="ph-tag"
            >{{ type }} × {{ count }}</span
          >
        </p>
        <template v-if="detail.kind !== 'default'">
          <p v-if="!detail.editable" class="ph-small ph-muted">{{ t('profiles.readOnly') }}</p>
          <textarea v-model="editText" class="ph-textarea tall" :readonly="!detail.editable" />
          <button
            v-if="detail.editable"
            type="button"
            class="ph-btn primary"
            :disabled="busy === 'save-text'"
            @click="saveText"
          >
            {{ t('common.save') }}
          </button>
        </template>
      </div>
    </template>
  </section>
</template>

<style scoped>
.list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 4px;
  border-bottom: 0.5px solid var(--ph-separator);
}
.row:last-child {
  border-bottom: none;
}
.row.active .info strong {
  color: var(--ph-accent);
}
.info {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: center;
}
.actions {
  display: flex;
  gap: 6px;
  align-items: center;
  flex: none;
}
.form {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.form.column {
  flex-direction: column;
  align-items: stretch;
}
.wide {
  flex: 1 1 320px;
}
.tall {
  min-height: 320px;
  margin: 8px 0;
}
.error-text {
  color: var(--ph-danger);
}
</style>
