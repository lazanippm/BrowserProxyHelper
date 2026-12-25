// Run the release version of apply.js in a separate vm realm and compare it with an unpatched realm.
import vm from 'node:vm';
import { bundleApplyScript } from '../build.ts';
import { bootSource, languageSource, timeZoneSource, webRtcHideSource } from '../src/files.ts';

let bundle: Promise<string> | undefined;

/** Use the extension’s apply.js without minification so errors point to readable source locations. */
export function applyScript(): Promise<string> {
  return (bundle ??= bundleApplyScript({ minify: false }));
}

export interface Realm {
  context: vm.Context;
  run<T = unknown>(code: string): T;
  /** Evaluate a function’s source in the realm and return JSON to avoid comparing objects across realms. */
  json<T = unknown>(code: string): T;
}

function realmOf(context: vm.Context): Realm {
  return {
    context,
    run: <T>(code: string) => vm.runInContext(code, context) as T,
    json: <T>(code: string) =>
      JSON.parse(vm.runInContext(`JSON.stringify(${code})`, context) as string) as T,
  };
}

export interface RealmConfig {
  tz?: string;
  langs?: string[];
  webrtc?: boolean;
  /** Run setup code such as mock Navigator definitions in the realm before installing patches. */
  setup?: string;
}

/** Create a patched realm by running boot, value files and apply in extension registration order. */
export async function patchedRealm(config: RealmConfig): Promise<Realm> {
  const context = vm.createContext({});
  if (config.setup) vm.runInContext(config.setup, context);
  vm.runInContext(bootSource(), context);
  if (config.tz) vm.runInContext(timeZoneSource(config.tz), context);
  for (const tag of config.langs ?? []) vm.runInContext(languageSource(tag), context);
  if (config.webrtc) vm.runInContext(webRtcHideSource(), context);
  vm.runInContext(await applyScript(), context);
  return realmOf(context);
}

export function nativeRealm(setup?: string): Realm {
  const context = vm.createContext({});
  if (setup) vm.runInContext(setup, context);
  return realmOf(context);
}

/** Mock the browser Navigator with prototype getters and provide WebRTC constructors. */
export const BROWSER_SETUP = `
  class Navigator {
    get language() { if (!(this instanceof Navigator)) throw new TypeError('Illegal invocation'); return 'zh-CN'; }
    get languages() { if (!(this instanceof Navigator)) throw new TypeError('Illegal invocation'); return Object.freeze(['zh-CN', 'zh']); }
  }
  globalThis.Navigator = Navigator;
  globalThis.navigator = new Navigator();
  globalThis.RTCPeerConnection = class RTCPeerConnection {};
  globalThis.RTCDataChannel = class RTCDataChannel {};
`;
