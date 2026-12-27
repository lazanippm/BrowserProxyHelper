/**
 * Saved selections and rules refer to these generated names verbatim.
 * Keep their original spelling across locales so changing language preserves routing.
 */
export const PRESET_AUTO_NAME = '自动选择';

export function duplicateProxyName(name: string, provider?: string): string {
  return `${name}（${provider ?? '手动'}）`;
}

/** Rename a proxy whose name is taken, adding a number if the suffix alone is not enough. */
export function uniqueProxyName(
  name: string,
  taken: (name: string) => boolean,
  provider?: string,
): string {
  const base = duplicateProxyName(name, provider);
  let next = base;
  for (let i = 2; taken(next); i++) next = `${base} ${i}`;
  return next;
}
