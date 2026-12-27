/**
 * Choose the login for each proxy address. Browsers ask for credentials by host and port, so proxies that share an
 * address and differ in their login compete for it. Providers sell such gateways, where the user name selects the
 * exit. The proxies in use come first, because a wrong login can go unnoticed and lead to another exit.
 */
import {
  GLOBAL_GROUP,
  type CompileMeta,
  type CompileResult,
  type EffectiveConfig,
  type EffectiveProxy,
  type Mode,
} from '@proxyhelper/core';
import type { Credential } from '../platform/ports.ts';
import { proxyKey } from './diagnose.ts';

export interface Logins {
  /** Credentials by host:port, with and without brackets for IPv6. */
  credentials: Map<string, Credential>;
  /** Proxies in use that cannot sign in, because the owner is also in use and has the same address. */
  conflicts: Array<{ proxy: string; owner: string; withheld: boolean }>;
  /** A probe for one of these names could go through another account. */
  unavailable: Set<string>;
}

/** The login that the browser can use for a proxy, if it has one. */
export function loginOf(
  proxy: EffectiveProxy | undefined,
  platform: string,
): { key: string; credential: Credential } | null {
  if (!proxy?.usable || !proxy.kind || proxy.kind === 'DIRECT') return null;
  if (proxy.kind === 'SOCKS5' && platform === 'chromium') return null;
  const { username, password, server, port } = proxy.proxy;
  if (!username && !password) return null;
  return {
    key: proxyKey(String(server), Number(port)),
    credential: { username: String(username ?? ''), password: String(password ?? '') },
  };
}

export function sameLogin(a: Credential, b: Credential): boolean {
  return a.username === b.username && a.password === b.password;
}

/** Names of the proxies that carry traffic now, with the main exit first. */
export function proxiesInUse(mode: Mode, config: EffectiveConfig, meta: CompileMeta): string[] {
  if (mode === 'direct') return [];
  if (mode === 'global') return meta.exits[GLOBAL_GROUP] ?? [];
  const targets = new Set<string>();
  const primary = config.settings.primaryGroup;
  if (primary && meta.rules.some(({ target }) => target === primary)) targets.add(primary);
  for (const { target } of meta.rules) if (target) targets.add(target);
  const names = new Set<string>();
  for (const target of targets) {
    if (!Object.hasOwn(meta.exits, target)) continue;
    for (const name of meta.exits[target]!) names.add(name);
  }
  return [...names];
}

interface Account {
  name: string;
  kind: EffectiveProxy['kind'];
  credential?: Credential;
}

export function chooseLogins(
  config: EffectiveConfig,
  inUse: readonly string[],
  platform: string,
): Logins {
  const accounts = new Map<string, Account[]>();
  const active = new Set(inUse);
  const conflicts: Logins['conflicts'] = [];
  const unavailable = new Set<string>();
  for (const name of new Set([...inUse, ...config.proxies.keys()])) {
    const proxy = config.proxies.get(name);
    if (!proxy?.usable || !proxy.kind || proxy.kind === 'DIRECT') continue;
    const key = proxyKey(String(proxy.proxy.server), Number(proxy.proxy.port));
    const group = accounts.get(key) ?? [];
    const login = loginOf(proxy, platform);
    group.push({ name, kind: proxy.kind, ...(login ? { credential: login.credential } : {}) });
    accounts.set(key, group);
  }
  const credentials = new Map<string, Credential>();
  for (const [key, group] of accounts) {
    const routed = group.filter(({ name }) => active.has(name));
    const choices = routed.length ? routed : group;
    // An anonymous route must never inherit a login, including when a second route
    // uses this address. A host and port alone cannot safely distinguish protocols.
    const owner = choices.find((entry) => !entry.credential) ?? choices[0]!;
    const mixed = choices.some(({ kind }) => kind !== owner.kind);
    const credential = mixed ? undefined : owner.credential;
    for (const entry of group) {
      const matches = credential
        ? entry.kind === owner.kind && entry.credential && sameLogin(entry.credential, credential)
        : !entry.credential;
      if (matches) continue;
      unavailable.add(entry.name);
      if (!active.has(entry.name)) continue;
      const other = entry === owner ? choices.find(({ kind }) => kind !== entry.kind)! : owner;
      conflicts.push({ proxy: entry.name, owner: other.name, withheld: !credential });
    }
    if (!credential) continue;
    credentials.set(key, credential);
    const at = key.lastIndexOf(':');
    credentials.set(`[${key.slice(0, at)}]${key.slice(at)}`, credential);
  }
  return { credentials, conflicts, unavailable };
}

/** Keep incompatible accounts out of warm-up, latency and exit lookup requests. */
export function restrictProbes(compiled: CompileResult, unavailable: ReadonlySet<string>): void {
  for (const name of unavailable) {
    const token = compiled.meta.probeTokens[name];
    if (token) delete compiled.table.probe[token];
    delete compiled.meta.probeTokens[name];
  }
}
