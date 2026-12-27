/**
 * Entry point for apply.js, bundled as a standalone IIFE in build.ts. Read and delete the temporary config from the value files, then install patches.
 * The top-level code in natives.ts has already saved the native functions.
 */
import { CONFIG_GLOBAL } from './files.ts';
import { installIdentity } from './install.ts';

interface RawConfig {
  tz?: unknown;
  langs?: unknown;
  webrtc?: unknown;
}

/** The whole bundle as a function of the realm and its config. See build.ts. */
declare const installBundle: (realm: typeof globalThis, config?: RawConfig) => void;
/** The config from the page that prepares this realm. */
declare const givenConfig: RawConfig | undefined;

const scope = globalThis as unknown as Record<string, unknown>;
const raw = givenConfig ?? (scope[CONFIG_GLOBAL] as RawConfig | undefined);
if (!givenConfig) delete scope[CONFIG_GLOBAL];

if (raw && typeof raw === 'object') {
  const langs = Array.isArray(raw.langs)
    ? raw.langs.filter((tag): tag is string => typeof tag === 'string')
    : [];
  installIdentity(
    {
      ...(typeof raw.tz === 'string' ? { timezone: raw.tz } : {}),
      ...(langs.length ? { locales: langs } : {}),
      hideWebRtc: raw.webrtc === 'hide',
    },
    (realm) => installBundle(realm, raw),
  );
}
