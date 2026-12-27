<script setup lang="ts">
import type { SiteRule } from '@proxyhelper/core';
import type { SiteProblem, SiteView, StatusView } from '../../messaging/index.ts';
import { hintText } from '../hint.ts';
import { t } from '../i18n.ts';
import { routeExit } from '../route.ts';

/** Failed and blocked requests of the current page by domain, each with a choice of its route. */
const props = defineProps<{
  site: SiteView;
  status: StatusView;
  setRule: (
    domain: string,
    action: SiteRule['action'] | null,
    temporary: boolean,
  ) => Promise<unknown>;
}>();

const LABELS = {
  '': 'site.followRules',
  proxy: 'site.alwaysProxy',
  direct: 'site.alwaysDirect',
  reject: 'site.alwaysBlock',
} as const;
type Choice = keyof typeof LABELS;
const choices: Choice[] = ['', 'proxy', 'direct', 'reject'];

const describe = ({ failures, blocked, route }: SiteProblem) =>
  failures
    ? `${t('site.problemFailed', { count: failures })} · ${routeExit(route, props.status)}`
    : t('site.problemBlocked', { count: blocked });

const change = async (problem: SiteProblem, event: Event) => {
  const select = event.target as HTMLSelectElement;
  await props.setRule(problem.domain, (select.value as Choice) || null, problem.temporary);
  // Show the saved rule if the change failed.
  const now = props.site.problems.find((p) => p.domain === problem.domain);
  select.value = now?.siteRule ?? '';
};
</script>

<template>
  <details class="problems" data-testid="site-problems">
    <summary class="ph-small">
      <span v-if="site.failures" class="failed" data-testid="site-failures">{{
        t('site.failures', { failures: site.failures })
      }}</span>
      <span v-if="site.blocked" class="ph-muted" data-testid="site-blocked">{{
        t('site.blocked', { blocked: site.blocked })
      }}</span>
    </summary>
    <div class="list">
      <ul>
        <li v-for="problem in site.problems" :key="problem.domain">
          <div class="what">
            <div class="domain" :title="problem.domain">{{ problem.domain }}</div>
            <div
              class="ph-small ph-muted detail"
              :title="`${describe(problem)} · ${problem.error}`"
            >
              {{ describe(problem) }}
            </div>
          </div>
          <select
            class="ph-select"
            :value="problem.siteRule ?? ''"
            :aria-label="t('site.scope', { domain: problem.domain })"
            @change="change(problem, $event)"
          >
            <option v-for="choice in choices" :key="choice" :value="choice">
              {{ t(LABELS[choice]) }}
            </option>
          </select>
        </li>
      </ul>
      <!-- The panel explains a failure of the page itself. -->
      <p
        v-if="site.lastFailure?.hint && !site.lastFailure.page"
        class="ph-banner hint"
        data-testid="site-hint"
      >
        {{ hintText(site.lastFailure.hint) }}
      </p>
    </div>
    <!-- The request log leaves out private windows. -->
    <a v-if="!site.incognito" class="ph-small" href="options.html#log" target="_blank">{{
      t('nav.log')
    }}</a>
  </details>
</template>

<style scoped>
.problems {
  margin-top: 8px;
}
summary {
  cursor: default;
}
summary > span + span {
  margin-left: 8px;
}
.failed {
  color: var(--ph-red);
}
.list {
  max-height: 150px;
  margin: 6px 0;
  overflow-y: auto;
}
ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
.hint {
  margin: 6px 0 0;
}
li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 1px;
}
.what {
  flex: 1;
  min-width: 0;
}
.domain,
.detail {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
