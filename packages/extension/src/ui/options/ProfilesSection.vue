<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
} from 'vue';
import {
  onBackgroundEvent,
  rpc,
  type ImportedProfile,
  type ProfileDetail,
  type ProfileSummary,
} from '../../messaging/index.ts';
import { useUnsaved } from '../composables/useUnsaved.ts';
import { errorMessage, formatBytes, formatDate, formatTime } from '../format.ts';
import { t } from '../i18n.ts';

/** Show each problem in the card where the user can act on it. */
type Place = 'list' | 'remote' | 'local' | 'detail';

const profiles = shallowRef<ProfileSummary[]>([]);
const defaultActive = ref(false);
const error = ref<{ place: Place; text: string } | null>(null);
interface Notice {
  text: string;
  warn: boolean;
  useId?: string;
  /** What an imported backup of another extension could not carry over. */
  details?: string[];
}
const notice = ref<Notice | null>(null);
const busy = ref<string | null>(null);
const remote = ref({ url: '', name: '', userAgent: '' });
const local = ref({ name: '', text: '' });
const detail = shallowRef<ProfileDetail | null>(null);
const editText = ref('');
const dirty = computed(() => !!detail.value?.editable && editText.value !== detail.value.text);
useUnsaved(
  'profiles',
  () =>
    dirty.value ||
    [...Object.values(remote.value), ...Object.values(local.value)].some((text) => text.trim()),
);
const fileInput = useTemplateRef<HTMLInputElement>('fileInput');
const detailTitle = useTemplateRef<HTMLHeadingElement>('detailTitle');

const fail = (place: Place, e: unknown) => {
  error.value = { place, text: errorMessage(e) };
};
const problem = (place: Place) => (error.value?.place === place ? error.value.text : null);

const load = async () => {
  try {
    profiles.value = await rpc('listProfiles');
    defaultActive.value = !profiles.value.some((p) => p.active);
  } catch (e) {
    fail('list', e);
  }
};

const run = async (place: Place, label: string, task: () => Promise<unknown>) => {
  busy.value = label;
  error.value = null;
  notice.value = null;
  try {
    await task();
    await load();
  } catch (e) {
    fail(place, e);
  } finally {
    busy.value = null;
  }
};

/** Report how much of a new or updated profile works in this browser, and what to do about the rest. */
const report = async (profile: ProfileSummary & Partial<ImportedProfile>, updated: boolean) => {
  const { stats } = await rpc('getProfile', { id: profile.id });
  const name = profile.name;
  const parts = [t(updated ? 'profiles.updated' : 'profiles.added', { name })];
  if (!updated) parts.push(t(profile.active ? 'profiles.nowInUse' : 'proxies.notInUse'));
  if (profile.others?.length)
    parts.push(t('profiles.alsoAdded', { names: profile.others.join(t('common.listSeparator')) }));
  if (stats.proxies) {
    parts.push(t('profiles.usable', { usable: stats.usable, proxies: stats.proxies }));
    const types = Object.keys(stats.byType).filter(
      (type) => !['http', 'socks5', 'direct'].includes(type),
    );
    if (!stats.usable) parts.push(t('profiles.noneUsable'));
    else if (types.length)
      parts.push(t('profiles.needClient', { types: types.join(t('common.listSeparator')) }));
  }
  notice.value = {
    text: parts.join(' '),
    warn: stats.proxies > 0 && !stats.usable,
    ...(profile.active ? {} : { useId: profile.id }),
    ...(profile.notConverted?.length ? { details: profile.notConverted } : {}),
  };
};

const addRemote = () =>
  run('remote', 'add-remote', async () => {
    const added = await rpc('addRemoteProfile', {
      url: remote.value.url,
      ...(remote.value.name ? { name: remote.value.name } : {}),
      ...(remote.value.userAgent ? { userAgent: remote.value.userAgent } : {}),
    });
    remote.value = { url: '', name: '', userAgent: '' };
    await report(added, false);
  });

const addLocal = () =>
  run('local', 'add-local', async () => {
    const added = await rpc('addLocalProfile', { name: local.value.name, text: local.value.text });
    local.value = { name: '', text: '' };
    await report(added, false);
  });

const refresh = (profile: ProfileSummary) =>
  run('list', `refresh:${profile.id}`, async () => {
    try {
      await report(await rpc('refreshProfile', { id: profile.id }), true);
    } catch (e) {
      const reason = errorMessage(e);
      throw new Error(t('profiles.refreshFailed', { name: profile.name, error: reason }), {
        cause: e,
      });
    }
  });

const use = (id: string | null) => run('list', 'use', () => rpc('setActiveProfile', { id }));

const readFile = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  local.value.text = await file.text();
  // Backups of other extensions name their profiles.
  if (!local.value.name && !/\.(bak|json)$/i.test(file.name))
    local.value.name = file.name.replace(/\.(ya?ml|txt|conf)$/i, '');
  // Allow choosing the same file again after editing it.
  input.value = '';
};

const mayDiscard = () =>
  !dirty.value || confirm(t('profiles.discard', { name: detail.value?.name ?? '' }));

const show = async (id: string | null) => {
  if (!mayDiscard()) return;
  try {
    detail.value = await rpc('getProfile', { id });
    editText.value = detail.value.text;
    if (error.value?.place === 'detail') error.value = null;
    await nextTick();
    detailTitle.value?.focus();
  } catch (e) {
    fail('list', e);
  }
};
const close = () => {
  if (mayDiscard()) detail.value = null;
};

const saveText = () =>
  run('detail', 'save-text', async () => {
    if (!detail.value?.id) return;
    detail.value = await rpc('saveProfileText', { id: detail.value.id, text: editText.value });
  });

const rename = (profile: ProfileSummary) => {
  const name = prompt(t('common.rename'), profile.name);
  if (name) void run('list', 'rename', () => rpc('renameProfile', { id: profile.id, name }));
};

const remove = (profile: ProfileSummary) => {
  if (!confirm(t('common.confirmDelete', { name: profile.name }))) return;
  if (detail.value?.id === profile.id) detail.value = null;
  void run('list', 'delete', () => rpc('deleteProfile', { id: profile.id }));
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
    <p v-if="problem('list')" class="ph-banner error" role="alert" data-testid="profiles-error">
      {{ problem('list') }}
    </p>
    <div class="ph-live" role="status">
      <p
        v-if="notice"
        class="ph-banner with-action"
        :class="{ info: !notice.warn }"
        data-testid="profiles-notice"
      >
        <span>{{ notice.text }}</span>
        <button
          v-if="notice.useId"
          type="button"
          class="ph-btn ph-small"
          :disabled="!!busy"
          @click="use(notice.useId)"
        >
          {{ t('proxies.useNow') }}
        </button>
      </p>
      <details
        v-if="notice?.details"
        class="ph-banner"
        :open="notice.details.length <= 5"
        data-testid="profiles-not-converted"
      >
        <summary>{{ t('profiles.notConverted', { count: notice.details.length }) }}</summary>
        <ul class="details">
          <li v-for="text in notice.details" :key="text">{{ text }}</li>
        </ul>
        <p class="ph-small ph-muted">{{ t('profiles.notConvertedHint') }}</p>
      </details>
    </div>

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
              @click="use(null)"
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
              :aria-label="`${t('common.use')} ${p.name}`"
              @click="use(p.id)"
            >
              {{ t('common.use') }}
            </button>
            <button
              v-if="p.kind === 'remote'"
              type="button"
              class="ph-btn ph-small"
              :disabled="!!busy"
              :aria-label="`${t('common.update')} ${p.name}`"
              @click="refresh(p)"
            >
              {{ busy === `refresh:${p.id}` ? t('profiles.updating') : t('common.update') }}
            </button>
            <button
              type="button"
              class="ph-btn ph-small"
              :aria-label="`${t(p.kind === 'local' ? 'common.edit' : 'common.view')} ${p.name}`"
              @click="show(p.id)"
            >
              {{ t(p.kind === 'local' ? 'common.edit' : 'common.view') }}
            </button>
            <button
              type="button"
              class="ph-btn ph-small"
              :aria-label="`${t('common.rename')} ${p.name}`"
              @click="rename(p)"
            >
              {{ t('common.rename') }}
            </button>
            <button
              type="button"
              class="ph-btn ph-small danger"
              :disabled="!!busy"
              :aria-label="`${t('common.delete')} ${p.name}`"
              @click="remove(p)"
            >
              {{ t('common.delete') }}
            </button>
          </div>
        </li>
      </ul>
    </div>

    <template v-if="detail">
      <h3 ref="detailTitle" class="ph-group-title" tabindex="-1">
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
          <textarea
            v-model="editText"
            class="ph-textarea tall"
            spellcheck="false"
            :readonly="!detail.editable"
            :aria-label="detail.name"
            data-testid="profile-text"
          />
          <p
            v-if="problem('detail')"
            class="ph-banner error"
            role="alert"
            data-testid="profiles-error"
          >
            {{ problem('detail') }}
          </p>
        </template>
        <div class="form">
          <button
            v-if="detail.editable"
            type="button"
            class="ph-btn primary"
            :disabled="busy === 'save-text' || !dirty"
            data-testid="profile-save"
            @click="saveText"
          >
            {{ t('common.save') }}
          </button>
          <button type="button" class="ph-btn" @click="close">{{ t('common.close') }}</button>
          <span v-if="dirty" class="ph-small ph-muted">{{ t('common.unsaved') }}</span>
        </div>
      </div>
    </template>

    <h3 class="ph-group-title">{{ t('profiles.addRemote') }}</h3>

    <div class="ph-card">
      <form class="form" @submit.prevent="addRemote">
        <label class="ph-field wide">
          <span>{{ t('profiles.url') }}</span>
          <input
            v-model="remote.url"
            class="ph-input"
            type="url"
            required
            placeholder="https://"
            autocomplete="off"
            spellcheck="false"
            data-testid="remote-url"
          />
        </label>
        <label class="ph-field">
          <span>{{ t('profiles.name') }}</span>
          <input v-model="remote.name" class="ph-input" autocomplete="off" />
        </label>
        <label class="ph-field">
          <span>{{ t('profiles.userAgent') }}</span>
          <input
            v-model="remote.userAgent"
            class="ph-input"
            placeholder="clash.meta"
            autocomplete="off"
            spellcheck="false"
          />
        </label>
        <p
          v-if="problem('remote')"
          class="ph-banner error full"
          role="alert"
          data-testid="profiles-error"
        >
          {{ problem('remote') }}
        </p>
        <div class="full">
          <button type="submit" class="ph-btn primary" :disabled="!!busy" data-testid="remote-add">
            {{ busy === 'add-remote' ? t('profiles.adding') : t('common.add') }}
          </button>
        </div>
      </form>
    </div>

    <h3 class="ph-group-title">{{ t('profiles.addLocal') }}</h3>

    <div class="ph-card">
      <form class="form" @submit.prevent="addLocal">
        <label class="ph-field">
          <span>{{ t('profiles.name') }}</span>
          <input
            v-model="local.name"
            class="ph-input"
            autocomplete="off"
            data-testid="local-name"
          />
        </label>
        <button type="button" class="ph-btn choose" @click="fileInput?.click()">
          {{ t('profiles.chooseFile') }}
        </button>
        <input
          ref="fileInput"
          type="file"
          accept=".yaml,.yml,.txt,.conf,.bak,.json"
          hidden
          data-testid="local-file"
          @change="readFile"
        />
        <label class="ph-field full">
          <span>{{ t('profiles.localText') }}</span>
          <textarea
            v-model="local.text"
            class="ph-textarea"
            required
            spellcheck="false"
            data-testid="local-text"
          />
        </label>
        <p
          v-if="problem('local')"
          class="ph-banner error full"
          role="alert"
          data-testid="profiles-error"
        >
          {{ problem('local') }}
        </p>
        <div class="full">
          <button type="submit" class="ph-btn primary" :disabled="!!busy" data-testid="local-add">
            {{ t('common.add') }}
          </button>
        </div>
      </form>
    </div>
  </section>
</template>

<style scoped>
.details {
  max-height: 30vh;
  margin: 6px 0;
  padding-left: 18px;
  overflow-y: auto;
  overflow-wrap: anywhere;
}
.details + p {
  margin: 0;
}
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
  gap: 10px 12px;
  align-items: center;
}
.form > .ph-field {
  flex: 1 1 200px;
}
.form > .wide {
  flex: 1 1 100%;
}
.form > .full {
  flex: 1 1 100%;
  margin: 0;
}
.choose {
  align-self: flex-end;
}
.tall {
  min-height: 320px;
  margin: 8px 0;
}
h3:focus {
  outline: none;
}
@media (max-width: 760px) {
  .row {
    flex-direction: column;
  }
  .actions {
    flex-wrap: wrap;
  }
}
.error-text {
  color: var(--ph-danger);
}
</style>
