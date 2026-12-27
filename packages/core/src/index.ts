/**
 * @proxyhelper/core provides platform-independent configuration and routing logic.
 *
 * Design constraints (docs/ARCHITECTURE.md §3)
 * - Keep the code runnable and testable without browser, DOM or Node APIs.
 * - The runtime is serialized into PAC scripts. It must have no imports or side effects.
 */

/** Current x-proxyhelper.version for stored and exported configurations. */
export const X_PROXYHELPER_VERSION = 1;

export * from './model/types.ts';
export * from './diagnostics.ts';
export { setCoreLanguage } from './i18n/messages.ts';
export * from './capability/registry.ts';
export * from './parse/yaml.ts';
export * from './parse/share-link.ts';
export * from './parse/manual-proxy.ts';
export * from './parse/subscription.ts';
export * from './parse/switchy.ts';
export * from './parse/rule.ts';
export * from './parse/mrs.ts';
export * from './parse/rule-set.ts';
export * from './resolve/index.ts';
export * from './resolve/presets.ts';
export * from './export/redact.ts';
export * from './export/yaml.ts';
export * from './runtime/index.ts';
export * from './compile/index.ts';
export * from './compile/segments.ts';
export * from './compile/pac.ts';
export * from './compile/explain.ts';
export * from './health/index.ts';
export * from './identity/regions.ts';
export * from './identity/recognize.ts';
export * from './identity/resolve.ts';
export * from './identity/languages.ts';
export * from './util/text.ts';
export * from './util/ip.ts';
export * from './util/ports.ts';
export * from './util/domain.ts';
export * from './util/regex.ts';
export * from './util/uri.ts';
