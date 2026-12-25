/**
 * Saved selections and rules refer to these generated names verbatim.
 * Keep their original spelling across locales so changing language preserves routing.
 */
export const PRESET_AUTO_NAME = '自动选择';

export function duplicateProxyName(name: string, provider?: string): string {
  return `${name}（${provider ?? '手动'}）`;
}
