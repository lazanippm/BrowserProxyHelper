<script setup lang="ts">
import {
  checkManualProxy,
  isRuleComment,
  parseProxyAddress,
  parseRuleLine,
  type ManualProxyType,
  type ProxyBase,
} from '@proxyhelper/core';
import { computed, nextTick, ref } from 'vue';
import { rpc, type MemberView } from '../../messaging/index.ts';
import NodeName from '../components/NodeName.vue';
import { useOverlay } from '../composables/useOverlay.ts';
import { useStatus } from '../composables/useStatus.ts';
import { useUnsaved } from '../composables/useUnsaved.ts';
import { delayLevel, delayText, errorMessage } from '../format.ts';
import { t } from '../i18n.ts';

type Field = 'server' | 'port' | 'name';
interface Notice {
  text: string;
  tone?: 'info' | 'error';
  action?: { label: string; run: () => unknown };
}

const { status, error, busy, load, act } = useStatus();
const { overlay } = useOverlay();
const notice = ref<Notice | null>(null);

const manual = computed(() => overlay.value?.proxies ?? []);
const members = computed(() => {
  const seen = new Map<string, MemberView>();
  for (const group of status.value?.groups ?? []) {
    for (const member of group.members) {
      if (member.kind === 'proxy' && !seen.has(member.name)) seen.set(member.name, member);
    }
  }
  return [...seen.values()];
});
const profileMembers = computed(() => members.value.filter((m) => m.origin !== 'manual'));

/** Pair each manual proxy with its routing entry, which has another name if the profile uses it too. */
const rows = computed(() => {
  const views = new Map<string, MemberView>();
  for (const m of members.value) {
    if (m.manualName !== undefined) views.set(m.manualName, m);
  }
  return manual.value.map((proxy) => {
    const view = views.get(proxy.name);
    return { proxy, view, inUse: !!view && view.name === exit.value };
  });
});

/** Current exit, or null while traffic does not go through ProxyHelper. */
const exit = computed(() => {
  const s = status.value;
  return s?.enabled && s.mode !== 'direct' && !s.lastApply.error ? s.exit : null;
});
/** Group whose selection decides the exit in the current mode. */
const exitGroup = computed(() => {
  const s = status.value;
  const name = s?.mode === 'global' ? 'GLOBAL' : s?.primaryGroup;
  return s?.groups.find((g) => g.name === name && g.selectable)?.name ?? null;
});

// Form

const blank = {
  name: '',
  type: 'http' as ManualProxyType,
  server: '',
  port: '',
  username: '',
  password: '',
};
const form = ref({ ...blank });
/** Form contents before the user typed anything. */
const opened = ref({ ...blank });
const editing = ref<ProxyBase | null>(null);
const problem = ref<{ field: Field | null; text: string } | null>(null);
const saving = ref(false);

const editable = (p: ProxyBase) => p.type === 'http' || p.type === 'socks5';
const formType = (p: ProxyBase): ManualProxyType =>
  p.type === 'socks5' ? 'socks5' : p.tls === true ? 'https' : 'http';
const socksLogin = computed(
  () =>
    status.value?.platform === 'chromium' &&
    form.value.type === 'socks5' &&
    !!(form.value.username || form.value.password),
);

const focus = (field: Field) =>
  void nextTick(() => document.getElementById(`manual-${field}`)?.focus());
const fail = (field: Field | null, text: string) => {
  problem.value = { field, text };
  if (field) focus(field);
};
const clearProblem = (field: Field) => {
  if (problem.value?.field === field) problem.value = null;
};
const resetForm = () => {
  form.value = { ...blank, type: form.value.type };
  opened.value = { ...form.value };
  editing.value = null;
  problem.value = null;
};

/** Split a pasted address into fields. Return false if the browser cannot use its protocol. */
const splitAddress = (): boolean => {
  const parsed = parseProxyAddress(form.value.server);
  if (!parsed) return true;
  if (parsed.type && !editable(parsed)) {
    fail('server', t('proxies.unsupportedLink', { type: parsed.type }));
    return false;
  }
  const f = form.value;
  f.server = String(parsed.server);
  f.port = String(parsed.port);
  if (parsed.type) f.type = formType(parsed);
  if (parsed.name && !f.name.trim()) f.name = parsed.name;
  // A pasted address replaces the entire login, including deliberately empty fields.
  f.username = String(parsed.username ?? '');
  f.password = String(parsed.password ?? '');
  return true;
};

/** Apply the form to the edited proxy so fields the form does not show survive. */
const fromForm = (): ProxyBase => {
  const f = form.value;
  const original = editing.value;
  const proxy: ProxyBase = {
    ...original,
    name: f.name,
    type: f.type === 'socks5' ? 'socks5' : 'http',
    server: f.server,
    port: f.port.trim() ? Number(f.port) : NaN,
  };
  if (f.type === 'https') proxy.tls = true;
  else if (!original || formType(original) !== f.type) delete proxy.tls;
  if (f.username) proxy.username = f.username;
  else delete proxy.username;
  if (f.password) proxy.password = f.password;
  else delete proxy.password;
  return proxy;
};

const submit = async () => {
  problem.value = null;
  if (saving.value || !splitAddress()) return;
  const replaces = editing.value?.name;
  const checked = checkManualProxy(
    fromForm(),
    manual.value.filter((p) => p.name !== replaces),
  );
  if (!checked.ok) return fail(checked.field, checked.reason);
  saving.value = true;
  try {
    overlay.value = await rpc('saveManualProxy', {
      proxy: checked.proxy,
      ...(replaces === undefined ? {} : { replaces }),
    });
    resetForm();
    await load();
    describeSaved(checked.proxy.name);
  } catch (e) {
    fail(null, errorMessage(e));
  } finally {
    saving.value = false;
  }
};

const edit = (proxy: ProxyBase) => {
  if (formDirty.value && !confirm(t('proxies.discard'))) return;
  editing.value = proxy;
  problem.value = null;
  notice.value = null;
  form.value = {
    // An automatic name follows the address again after editing.
    name: proxy.name === `${proxy.server}:${proxy.port}` ? '' : proxy.name,
    type: formType(proxy),
    server: String(proxy.server ?? ''),
    port: String(proxy.port ?? ''),
    username: String(proxy.username ?? ''),
    password: String(proxy.password ?? ''),
  };
  opened.value = { ...form.value };
  focus('server');
};

// List actions

const rowOf = (name: string) => rows.value.find((row) => row.proxy.name === name);

const inUseText = (name: string) =>
  t(status.value?.mode === 'global' ? 'proxies.inUseGlobal' : 'proxies.inUseSmart', { name });

/** Say whether the saved proxy already carries traffic, and offer the next step if it does not. */
const describeSaved = (name: string) => {
  const row = rowOf(name);
  if (row?.view && !row.view.usable) {
    notice.value = {
      text: t('proxies.savedUnusable', { name, reason: row.view.reason ?? '' }),
      tone: 'error',
    };
  } else if (row?.inUse) {
    notice.value = { text: `${t('proxies.saved', { name })} ${inUseText(name)}` };
  } else {
    notice.value = {
      text: `${t('proxies.saved', { name })} ${t('proxies.notInUse')}`,
      ...(exitGroup.value ? { action: { label: t('proxies.useNow'), run: () => use(name) } } : {}),
    };
  }
};

const use = async (name: string) => {
  const group = exitGroup.value;
  const proxy = rowOf(name)?.view?.name;
  const { enabled, mode } = status.value ?? {};
  if (!group || !proxy) return;
  await act('use', async () => {
    let next = await rpc('selectProxy', { group, proxy });
    if (mode === 'direct') next = await rpc('setMode', { mode: 'rule' });
    if (!enabled) next = await rpc('setEnabled', { enabled: true });
    return next;
  });
  if (!error.value) notice.value = { text: inUseText(name) };
};

const test = async (name: string) => {
  const proxy = rowOf(name)?.view?.name;
  if (!proxy) return;
  notice.value = null;
  await act(`test:${name}`, () => rpc('testGroup', { group: 'GLOBAL', proxy }));
  if (error.value) return;
  const { delay, failure } = rowOf(name)?.view ?? {};
  if (typeof delay === 'number') notice.value = { text: t('proxies.testOk', { name, delay }) };
  else {
    const text =
      typeof failure === 'number'
        ? t('proxies.testStatus', { name, status: failure })
        : t('proxies.testFailed', { name });
    notice.value = { text, tone: 'error' };
  }
};

/** Say where traffic goes after its proxy is gone. */
const nextExitText = () => {
  const next = exit.value;
  if (next?.startsWith('REJECT')) return t('proxies.nowBlocked');
  if (!next || next === 'DIRECT') return t('proxies.nowDirect');
  return t('proxies.nowUses', { name: next });
};

/** Count custom rules that stop working once this proxy is gone. */
const rulesUsing = (name: string) =>
  (overlay.value?.rules ?? []).filter((line) => {
    if (isRuleComment(line)) return false;
    const parsed = parseRuleLine(line);
    return parsed.ok && parsed.rule.target === name;
  }).length;

const remove = async (proxy: ProxyBase) => {
  const index = manual.value.findIndex((p) => p.name === proxy.name);
  const row = rowOf(proxy.name);
  const wasInUse = row?.inUse;
  const orphaned = rulesUsing(row?.view?.name ?? proxy.name);
  try {
    overlay.value = await rpc('removeManualProxy', { name: proxy.name });
    if (editing.value?.name === proxy.name) resetForm();
    if (wasInUse) await load();
    const text = [t('common.deleted', { name: proxy.name })];
    if (wasInUse) text.push(nextExitText());
    if (orphaned) text.push(t('proxies.rulesInactive', { count: orphaned }));
    notice.value = {
      text: text.join(' '),
      action: {
        label: t('common.undo'),
        run: async () => {
          try {
            overlay.value = await rpc('saveManualProxy', { proxy, index });
            notice.value = null;
          } catch (e) {
            error.value = errorMessage(e);
          }
        },
      },
    };
  } catch (e) {
    error.value = errorMessage(e);
  }
};

// Links and addresses

const links = ref('');
/** Addresses do not state their protocol, so the user does. */
const plainType = ref<ManualProxyType>('http');
const hasPlain = computed(() =>
  links.value.split('\n').some((line) => !line.includes('://') && parseProxyAddress(line)),
);
const linkProblems = ref<string[]>([]);
const formDirty = computed(() => {
  const { type, ...text } = form.value;
  const { type: openedType, ...openedText } = opened.value;
  return (
    JSON.stringify(text) !== JSON.stringify(openedText) ||
    // Choosing a protocol for a new proxy is not worth a warning.
    (!!editing.value && type !== openedType)
  );
});
useUnsaved('proxies', () => !!links.value.trim() || formDirty.value);

const importLinks = async () => {
  try {
    const result = await rpc('importLinks', { text: links.value, plainType: plainType.value });
    // Keep only the lines that need fixing, numbered as they now appear in the box.
    links.value = result.rejected.join('\n');
    linkProblems.value = result.diagnostics
      .filter((d) => d.path)
      .map((d, index) => t('common.lineProblem', { line: index + 1, message: d.message }));
    notice.value = result.added.length
      ? {
          text: [
            t('proxies.imported', { count: result.added.length }),
            ...(result.unusable ? [t('proxies.importUnusable', { count: result.unusable })] : []),
            ...result.diagnostics.filter((d) => !d.path).map((d) => d.message),
          ].join(' '),
        }
      : null;
  } catch (e) {
    error.value = errorMessage(e);
  }
};
</script>

<template>
  <section>
    <p v-if="error" class="ph-banner error" role="alert">{{ error }}</p>
    <div class="ph-live" role="status">
      <p
        v-if="notice"
        class="ph-banner with-action"
        :class="notice.tone ?? 'info'"
        data-testid="proxies-notice"
      >
        <span>{{ notice.text }}</span>
        <button
          v-if="notice.action"
          type="button"
          class="ph-btn ph-small"
          :disabled="!!busy"
          @click="notice.action.run()"
        >
          {{ notice.action.label }}
        </button>
      </p>
    </div>

    <h3 class="ph-group-title">{{ t('proxies.manual') }}</h3>

    <div class="ph-card">
      <p class="ph-small ph-muted">{{ t('proxies.manualHint') }}</p>
      <ul class="list" data-testid="manual-list">
        <li v-for="{ proxy: p, view, inUse } in rows" :key="p.name" class="row">
          <div class="info">
            <NodeName class="node" :name="p.name" :region="view?.region" />
            <span class="ph-tag">{{ p.type === 'http' && p.tls ? 'https' : p.type }}</span>
            <span v-if="inUse" class="ph-tag accent">{{ t('common.inUse') }}</span>
            <span class="ph-small ph-muted address">{{ p.server }}:{{ p.port }}</span>
            <span
              v-if="view?.usable && view.delay !== undefined"
              class="ph-small"
              :class="`delay-${delayLevel(view.delay)}`"
              >{{ delayText(view) }}</span
            >
            <span v-if="view && !view.usable" class="ph-small reason">{{ view.reason }}</span>
          </div>
          <div class="actions">
            <template v-if="view?.usable">
              <button
                type="button"
                class="ph-btn ph-small"
                :disabled="!!busy"
                :aria-label="`${t('rules.test')} ${p.name}`"
                @click="test(p.name)"
              >
                {{ busy === `test:${p.name}` ? t('group.testing') : t('rules.test') }}
              </button>
              <button
                v-if="!inUse && exitGroup"
                type="button"
                class="ph-btn ph-small"
                :disabled="!!busy"
                :aria-label="`${t('common.use')} ${p.name}`"
                @click="use(p.name)"
              >
                {{ t('common.use') }}
              </button>
            </template>
            <button
              v-if="editable(p)"
              type="button"
              class="ph-btn ph-small"
              :aria-label="`${t('common.edit')} ${p.name}`"
              @click="edit(p)"
            >
              {{ t('common.edit') }}
            </button>
            <button
              type="button"
              class="ph-btn ph-small danger"
              :aria-label="`${t('common.delete')} ${p.name}`"
              @click="remove(p)"
            >
              {{ t('common.delete') }}
            </button>
          </div>
        </li>
      </ul>

      <form
        class="form"
        novalidate
        :aria-label="editing ? t('proxies.editing', { name: editing.name }) : t('proxies.add')"
        @submit.prevent="submit"
      >
        <h4>{{ editing ? t('proxies.editing', { name: editing.name }) : t('proxies.add') }}</h4>
        <div class="fields address-fields">
          <label class="ph-field">
            <span>{{ t('proxies.type') }}</span>
            <select
              v-model="form.type"
              class="ph-select"
              aria-describedby="manual-type-hint"
              data-testid="manual-type"
            >
              <option value="http">HTTP</option>
              <option value="https">HTTPS</option>
              <option value="socks5">SOCKS5</option>
            </select>
          </label>
          <label class="ph-field">
            <span>{{ t('proxies.server') }}</span>
            <input
              id="manual-server"
              v-model="form.server"
              class="ph-input"
              autocomplete="off"
              spellcheck="false"
              :placeholder="t('proxies.serverExample')"
              :aria-invalid="problem?.field === 'server'"
              aria-describedby="manual-error"
              data-testid="manual-server"
              @input="clearProblem('server')"
              @change="splitAddress"
            />
          </label>
          <label class="ph-field">
            <span>{{ t('proxies.port') }}</span>
            <input
              id="manual-port"
              v-model="form.port"
              class="ph-input"
              inputmode="numeric"
              autocomplete="off"
              placeholder="8080"
              :aria-invalid="problem?.field === 'port'"
              aria-describedby="manual-error"
              data-testid="manual-port"
              @input="clearProblem('port')"
            />
          </label>
        </div>
        <div class="fields">
          <label class="ph-field">
            <span>{{ t('proxies.username') }}</span>
            <input
              v-model="form.username"
              class="ph-input"
              autocomplete="off"
              spellcheck="false"
              data-testid="manual-username"
            />
          </label>
          <label class="ph-field">
            <span>{{ t('proxies.password') }}</span>
            <input
              v-model="form.password"
              class="ph-input"
              type="password"
              autocomplete="new-password"
              data-testid="manual-password"
            />
          </label>
          <label class="ph-field">
            <span>{{ t('proxies.name') }}</span>
            <input
              id="manual-name"
              v-model="form.name"
              class="ph-input"
              autocomplete="off"
              :aria-invalid="problem?.field === 'name'"
              aria-describedby="manual-error"
              data-testid="manual-name"
              @input="clearProblem('name')"
            />
          </label>
        </div>
        <p
          v-if="problem"
          id="manual-error"
          class="ph-banner error"
          role="alert"
          data-testid="manual-error"
        >
          {{ problem.text }}
        </p>
        <p v-if="socksLogin" class="ph-banner" data-testid="manual-socks-login">
          {{ t('proxies.socksLogin') }}
        </p>
        <p id="manual-type-hint" class="ph-small ph-muted">{{ t('proxies.typeHint') }}</p>
        <div class="actions">
          <button type="submit" class="ph-btn primary" :disabled="saving" data-testid="manual-add">
            {{ editing ? t('common.save') : t('common.add') }}
          </button>
          <button v-if="editing" type="button" class="ph-btn" @click="resetForm">
            {{ t('common.cancel') }}
          </button>
        </div>
      </form>
    </div>

    <h3 class="ph-group-title">{{ t('proxies.import') }}</h3>

    <div class="ph-card">
      <p id="links-hint" class="ph-small ph-muted">{{ t('proxies.importHint') }}</p>
      <textarea
        v-model="links"
        class="ph-textarea"
        spellcheck="false"
        placeholder="https://user:pass@host:443#name&#10;host:port:user:pass"
        :aria-label="t('proxies.import')"
        aria-describedby="links-hint"
        data-testid="links-text"
        @input="linkProblems = []"
      />
      <label v-if="hasPlain" class="plain">
        <span>{{ t('proxies.plainType') }}</span>
        <select v-model="plainType" class="ph-select" data-testid="links-type">
          <option value="http">HTTP</option>
          <option value="https">HTTPS</option>
          <option value="socks5">SOCKS5</option>
        </select>
      </label>
      <div v-if="linkProblems.length" class="ph-banner" role="alert" data-testid="links-error">
        {{ t('proxies.importRejected') }}
        <div v-for="text in linkProblems" :key="text">{{ text }}</div>
      </div>
      <button
        type="button"
        class="ph-btn primary"
        :disabled="!links.trim()"
        data-testid="links-add"
        @click="importLinks"
      >
        {{ t('common.add') }}
      </button>
    </div>

    <h3 class="ph-group-title">{{ t('proxies.fromProfile') }}</h3>

    <div class="ph-card">
      <ul class="list">
        <li v-for="p in profileMembers" :key="p.name" class="row" :class="{ unusable: !p.usable }">
          <div class="info">
            <NodeName class="node" :name="p.name" :region="p.region" icon />
            <span class="ph-tag">{{ p.type }}</span>
            <span v-if="p.name === exit" class="ph-tag accent">{{ t('common.inUse') }}</span>
          </div>
          <span class="ph-small ph-muted">{{ p.reason ?? '' }}</span>
        </li>
        <li v-if="!profileMembers.length" class="ph-small ph-muted">{{ t('common.none') }}</li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.plain {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 0 8px;
}
.list {
  list-style: none;
  margin: 0;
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
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 8px;
  min-width: 0;
}
.address {
  overflow-wrap: anywhere;
}
.reason {
  flex-basis: 100%;
  color: var(--ph-warn);
}
.node {
  font-weight: 600;
}
.row.unusable .node {
  color: var(--ph-secondary);
}
.actions {
  display: flex;
  flex: none;
  gap: 6px;
}
.form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.list:not(:empty) + .form {
  margin-top: 8px;
  padding-top: 14px;
  border-top: 0.5px solid var(--ph-separator);
}
.form h4 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}
.form p {
  margin: 0;
}
.fields {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px 12px;
}
.address-fields {
  grid-template-columns: 110px minmax(0, 1fr) 110px;
}

@media (max-width: 760px) {
  .fields,
  .address-fields {
    grid-template-columns: minmax(0, 1fr);
  }
  .row {
    flex-wrap: wrap;
  }
}
</style>
