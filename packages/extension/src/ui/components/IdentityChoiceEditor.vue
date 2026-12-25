<script setup lang="ts">
import { LANGUAGE_CHOICES, parseLocaleList, REGIONS } from '@proxyhelper/core';
import { computed, ref, watch } from 'vue';
import { currentLanguage, t } from '../i18n.ts';

/** A region supplies default time zone and language values. Either can be overridden independently. */
interface Choice {
  country?: string;
  timezone?: string;
  locales?: string[];
}

const model = defineModel<Choice>({ required: true });
const props = defineProps<{ testid: string }>();

const regionNames = new Intl.DisplayNames([currentLanguage()], { type: 'region' });
const regions = computed(() =>
  REGIONS.map((r) => ({
    code: r.code,
    name: `${regionNames.of(r.code) ?? r.code} (${r.code})`,
  })).sort((a, b) => a.name.localeCompare(b.name, currentLanguage())),
);
const zones = Intl.supportedValuesOf('timeZone');

const localesText = ref((model.value.locales ?? []).join(', '));
watch(
  () => model.value.locales,
  (locales) => {
    if (parseLocaleList(localesText.value).join() !== (locales ?? []).join()) {
      localesText.value = (locales ?? []).join(', ');
    }
  },
);

const update = (patch: Partial<Choice>) => {
  const next: Choice = { ...model.value, ...patch };
  for (const key of ['country', 'timezone'] as const) if (!next[key]) delete next[key];
  if (!next.locales?.length) delete next.locales;
  model.value = next;
};
</script>

<template>
  <div class="choice" :data-testid="props.testid">
    <label>
      <span>{{ t('identity.country') }}</span>
      <select
        class="ph-select"
        :value="model.country ?? ''"
        data-testid="identity-country"
        @change="update({ country: ($event.target as HTMLSelectElement).value })"
      >
        <option value="">{{ t('identity.country.none') }}</option>
        <option v-for="r in regions" :key="r.code" :value="r.code">{{ r.name }}</option>
      </select>
    </label>
    <label>
      <span>{{ t('identity.timezone') }}</span>
      <select
        class="ph-select"
        :value="model.timezone ?? ''"
        data-testid="identity-timezone"
        @change="update({ timezone: ($event.target as HTMLSelectElement).value })"
      >
        <option value="">{{ t('identity.timezone.auto') }}</option>
        <option v-for="z in zones" :key="z" :value="z">{{ z }}</option>
      </select>
    </label>
    <label class="wide">
      <span>{{ t('identity.locales') }}</span>
      <input
        v-model="localesText"
        class="ph-input"
        :list="`${props.testid}-languages`"
        data-testid="identity-locales"
        @change="update({ locales: parseLocaleList(localesText) })"
      />
      <datalist :id="`${props.testid}-languages`">
        <option v-for="tag in LANGUAGE_CHOICES" :key="tag" :value="tag" />
      </datalist>
    </label>
  </div>
</template>

<style scoped>
.choice {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px 12px;
}
.choice label {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.choice .wide {
  grid-column: 1 / -1;
}
</style>
