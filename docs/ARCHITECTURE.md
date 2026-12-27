# ProxyHelper architecture

ProxyHelper turns Clash and mihomo profiles into routing decisions a browser can execute. The extension supports Manifest V3 on Chromium and Firefox. It shares one configuration model and matching runtime across the two platforms.

[Roadmap](PLAN.md) · [Compatibility](COMPAT.md) · [Decisions](DECISIONS.md) · [Research](RESEARCH.md) · [Browser experiments](SPIKES.md)

## 1. Design principles

1. **Expose browser limits.** Preserve unsupported protocols and fields for export. Explain the limitation in the UI and exclude unusable nodes from routing. The extension does not implement custom transports, UDP forwarding or a DNS server.
2. **Keep each decision in one place.** Use mihomo field names and reserve `x-proxyhelper` for extension settings. The capability registry supplies platform support levels. One runtime evaluates routes for Chromium, Firefox and the route inspector.
3. **Keep core independent.** Parsing, resolution, compilation and selection run in Node without a DOM or extension APIs. Browser adapters handle side effects.
4. **Preserve imported text.** Store edits as an overlay. Keep selections and latency measurements separate so subscription updates preserve user changes.
5. **Compile when inputs change.** Index the rules once, then use the compiled table on the request path. The same data supports differential tests, route inspection and PAC export.
6. **Expect the worker to stop.** Register event handlers synchronously. Rebuild routing state from storage on wakeup. Treat logs and in-memory caches as disposable.
7. **Fail closed for unsupported groups.** A group that loses every member to browser limitations blocks traffic by default.
8. **Explain routes.** Show which rule matched, how the group resolved and which proxy or direct route the configuration selected.

## 2. Request flow

```text
Popup and options pages
         │ typed RPC and change events
         ▼
Background services ────────────────► Browser adapters
         │                                 │
         │ parse, resolve, compile         ├─ Authentication and request events
         ▼                                 ├─ Storage, alarms, tabs and actions
@proxyhelper/core                          └─ Scripts, headers and WebRTC policy
         │
         ├─ Chromium ─► PAC script containing routing data and runtime
         └─ Firefox  ─► proxy.onRequest calls the same runtime

Identity service ─► ordered script registration ─► @proxyhelper/inject
                                                    in the page MAIN world
```

The background process applies routes and coordinates updates. In Chromium, the browser can evaluate an installed PAC while the background service worker sleeps. An authentication challenge may wake the worker.

## 3. Repository and dependency boundaries

```text
packages/
  core/src/
    model/        mihomo-compatible types and x-proxyhelper
    capability/   support levels, reasons and platform differences
    parse/        YAML, share links, subscriptions, rule lines and rule sets
    resolve/      overlays, provider expansion and group cycle detection
    compile/      routing tables, PAC output and route explanations
    runtime/      standalone matcher embedded in PAC
    health/       latency, failover and selection algorithms
    identity/     region data, name recognition and identity resolution
    export/       YAML serialization and optional redaction
    util/         domain, IP, CIDR, regex, text and port helpers
  inject/
    build.ts      bundle apply.js with Rolldown
    src/
      natives.ts  capture built-ins before page scripts run
      mask.ts     preserve native function signatures
      patch.ts    replace properties and perform standard conversions
      timezone/   calendar arithmetic, offsets, names, Date and parsing
      locale/     Intl defaults, navigator properties and Temporal
      webrtc.ts   optional WebRTC API hiding
      files.ts    filenames shared by build and registration
  extension/src/
    entrypoints/  WXT background, popup and options entry points
    platform/     ports, shared browser utilities and adapters
    background/   orchestration and startup
    messaging/    typed UI and background RPC
    storage/      schema, typed access, migrations and locks
    ui/           Vue views, components and language resources
    i18n/         language selection and shared messages
tools/            build scripts, compatibility checks and local check page
tests/e2e/        Playwright launchers and loopback test servers
tests/firefox/    smoke suite for an installed Firefox
spikes/           independent browser experiments outside product builds
docs/             design, compatibility and developer guides
```

The root pnpm workspace coordinates linting, type checks, tests and builds. WXT generates separate Chromium and Firefox extensions. See [ADR-012](DECISIONS.md#adr-012), [ADR-013](DECISIONS.md#adr-013) and [ADR-022](DECISIONS.md#adr-022).

| Boundary | Enforcement |
| --- | --- |
| Core has no browser or DOM dependency | The production TypeScript configuration excludes DOM and browser globals. pnpm isolates undeclared dependencies. |
| The routing runtime imports nothing | Lint rules prohibit imports. Tests serialize the runtime and execute it in a Node `vm` context. |
| Browser globals stay in the platform layer | ESLint restricts access to `chrome` and `browser`. Entry points supply the adapters. |
| UI code reaches the background through messaging | Import boundaries separate UI, contracts and services. The repository tests the lint rules. |
| Inject runs without core, Node or extension APIs | A separate production tsconfig covers the page environment. The build emits a standalone script. |

## 4. Data model

### 4.1 Three configuration layers

| Layer | Owns | Update behavior |
| --- | --- | --- |
| Source | Original subscription or imported YAML, including comments and anchors | A refresh replaces the source text. |
| Overlay | Site shortcuts, additional rules and manually added proxies | User changes survive source updates. Global shortcuts can follow a profile switch. |
| Runtime state | Active profile, enabled state, mode, selections and proxy health | Each selection is keyed by profile ID and group name. If the selected member disappears, choose an available member. |

The resolver combines source data with the overlay, providers and platform capabilities. The compiler takes that effective configuration, mode, selections and health records and produces a routing table, metadata and diagnostics. [ADR-003](DECISIONS.md#adr-003) explains why the layers are separate.

### 4.2 Configuration types

The model uses mihomo names throughout, including quoted keys such as `p['skip-cert-verify']`. This avoids a second name mapping on import and export. Unknown fields survive parsing. The following excerpt illustrates the structure. See [model/types.ts](../packages/core/src/model/types.ts) and [storage/schema.ts](../packages/extension/src/storage/schema.ts) for the full types.

```ts
interface MihomoConfig {
  mode?: string;
  proxies?: ProxyBase[];
  'proxy-groups'?: ProxyGroup[];
  rules?: string[];
  'rule-providers'?: Record<string, RuleProvider>;
  'proxy-providers'?: Record<string, ProxyProvider>;
  'global-ua'?: string;
  'x-proxyhelper'?: XProxyHelper;
  [key: string]: unknown;
}

// profile ID → group name → member name
type Selections = Record<string, Record<string, string>>;
```

A profile record describes its origin, refresh interval, format and optional subscription usage data. Raw content lives in a separate blob. The master switch is independent of the routing mode. Disabling the extension releases browser control.

### 4.3 Diagnostics

Recoverable configuration problems travel with the result so the UI can explain individual entries and still use valid ones.

```ts
interface Diagnostic {
  level: 'error' | 'warn' | 'info';
  code: string;
  message: string;
  path?: string;
  params?: Record<string, string | number>;
}

interface Result<T> {
  value: T;
  diagnostics: Diagnostic[];
}
```

Consumers rely on stable codes. Human-readable messages follow the selected language. A path such as `proxies[3]` or `rules[12]` identifies the affected item. An import summary can report usable nodes, unsupported protocols and skipped rules separately.

### 4.4 Capability registry

[The registry](../packages/core/src/capability/registry.ts) records support for proxy protocols, fields, group types, rules and built-in targets. The compiler checks these capabilities, the UI explains disabled entries and the compatibility tooling checks the [matrix](COMPAT.md). For example, a TLS-enabled HTTP proxy is available on both platforms, while authenticated SOCKS5 depends on the browser.

## 5. Compilation and routing

| Stage | Input and output | Responsibility |
| --- | --- | --- |
| Parse | Text → source objects | Detect subscription formats, read share links and rules, support YAML merges and limit size and aliases. |
| Normalize | Raw entries → canonical entries | Set defaults, map aliases such as `FINAL` to `MATCH` and translate supported Go regular expressions. |
| Resolve | Configuration layers → `EffectiveConfig` | Merge overrides, expand groups and providers, detect cycles and flag platform limits. |
| Compile | Effective inputs → `RoutingTable` | Number rules, build indexes and resolve outbound chains. |
| Apply | Compiled table → browser | Emit PAC for Chromium or install the Firefox request handler’s routing state. |

### 5.1 Group expansion

Resolve `proxies`, `use`, `include-all*`, `filter`, `exclude-filter`, `exclude-type` and `default-selected` according to the supported mihomo subset. Detect cycles such as A → B → A.

If user filters empty a group, follow `empty-fallback`. If platform limits remove all otherwise eligible members, warn and use `REJECT` by default. The latter policy can be changed explicitly with `x-proxyhelper.empty-group`. See [ADR-007](DECISIONS.md#adr-007).

### 5.2 Outbound mapping

| Target | Chromium PAC result | Behavior |
| --- | --- | --- |
| `http` | `PROXY host:port` | Plain HTTP connection to the proxy |
| `http` with `tls: true` | `HTTPS host:port` | Browser-managed TLS to the proxy |
| `socks5` | `SOCKS5 host:port` | Remote DNS, no SOCKS authentication in Chromium |
| `DIRECT` or `COMPATIBLE` | `DIRECT` | Direct connection |
| `REJECT` or `REJECT-DROP` | `PROXY 127.0.0.1:9` | Fail on an unused loopback port while preserving rule order ([ADR-005](DECISIONS.md#adr-005)). |
| `select` | Selected member | Resolve nested groups recursively. |
| `url-test` | Preferred proxy followed by alternatives | Apply latency tolerance and order remaining members by delay. |
| `fallback` | Ordered members | Prefer healthy members in configured order. |
| `load-balance` | One member selected by host hash | Only the consistent-hashing strategy is supported. |

PAC separates failover entries with semicolons. IPv6 endpoints use brackets, for example `[2001:db8::1]:443`.

### 5.3 First-match semantics

Assign each rule a number in source order. In the main list, skip `PASS`. Each index contributes the lowest matching number. The smallest number across all indexes wins, preserving the behavior of a sequential scan.

- Exact hosts use a lookup table. Suffixes such as `+.example.org` use successive lookups after dropping the leftmost label. Separate indexes distinguish subdomains, single-level matches and plain hosts.
- Keyword rules use ordered pairs. Wildcards and regular expressions use shared compiled patterns.
- IP ranges use sorted, disjoint segments with binary search for IPv4 and IPv6. Port rules use intervals.
- `AND`, `OR` and `NOT` form expression trees over atomic predicates and sets. An unsupported condition makes the rule ineligible and generates a warning.
- Local DNS is disabled by default. With local resolution enabled in PAC, a DNS-dependent rule can trigger a lookup only if it could beat the current match. See [ADR-008](DECISIONS.md#adr-008).

### 5.4 Routing table

[The runtime](../packages/core/src/runtime/index.ts) defines the versioned JSON representation. The main fields are grouped below.

| Fields | Meaning |
| --- | --- |
| `v`, `mode`, `ruleCount`, `matchAll` | Format version, routing mode, number of rules and first unconditional match |
| `outbounds`, `globalTarget`, `fallbackTarget`, `targets` | Deduplicated PAC strings and target indexes for global mode, unmatched requests and numbered rules |
| `exact`, `suffix`, `subdomain`, `oneLevel`, `plainHost` | Domain indexes and the single-label match |
| `keywords`, `patterns`, `regexRules` | Ordered keyword and regex rules sharing a pattern table |
| `ipv4`, `ipv6`, `ports`, `resolveFrom`, `localResolve` | Address and port ranges, first rule eligible for DNS and local resolution policy |
| `logic`, `sets` | Logical expressions and the rule sets they reference |
| `loadBalance`, `bypass`, `probe` | Member indexes, bypass lists and probe-token routes |

A nonnegative target indexes `outbounds`. The value `-(k + 1)` refers to load-balancing group `k`. Keep credentials outside the routing table. Compilation metadata supplies group paths and rule text for explanations.

### 5.5 Chromium PAC generation

[The emitter](../packages/core/src/compile/pac.ts) serializes the table with `JSON.stringify` and embeds the source of `createRuntime`. The generated entry point is small.

```js
function FindProxyForURL(url, host) {
  return __ph_runtime.route(__ph_table, url, host);
}
```

The matcher must tolerate repeated execution. Chromium can restart PAC evaluation while waiting for DNS. Avoid clocks, randomness and stateful counters. HTTPS requests expose only the scheme, host and port to PAC, so path and query matching requires HTTP. Chromium also requires ASCII in `pacScript.data`. The emitter escapes non-ASCII characters as `\uXXXX`, including those in comments and regex patterns.

In [S1](SPIKES.md), the PAC for `geosite:cn` and `geoip:cn` measured 1.93 MB. A V8 lookup took roughly 2 µs. Reinstallation added 150–330 ms to the first request and rewrote a roughly 2.6 MB preferences file. Coalesce changes and rate-limit automatic updates as specified in [ADR-018](DECISIONS.md#adr-018).

### 5.6 Health checks and selection

The compiler assigns a probe token to each proxy. A request such as `http://www.gstatic.com/generate_204?__ph_probe=<token>` routes through that proxy without changing the installed PAC. Chromium converts configured HTTPS probe URLs to HTTP so PAC can read the token. Firefox sees the full URL and can use HTTPS.

The background times each fetch, applies `timeout` and `expected-status`, and records health in session storage. Browsers send HTTP probes to the proxy itself, so its own 403 would look like an answer from the test site. Without `expected-status`, `generate_204` URLs must therefore return 204. The health service runs up to eight probes concurrently. Selection logic applies latency tolerance and respects group order. Manual updates take effect immediately. Automatic updates are spaced at least 60 seconds apart, with the existing failover list handling intervening connection failures.

[S2](SPIKES.md) covered HTTP, authenticated HTTP and HTTPS, and SOCKS5. All 25 concurrent requests used their assigned routes. Reusing browser proxy connections may make repeated measurements lower than those from mihomo. See [ADR-006](DECISIONS.md#adr-006).

## 6. Platform ports and adapters

[Platform ports](../packages/extension/src/platform/ports.ts) isolate the services from browser globals. The background entry point selects and injects implementations synchronously.

| Port | Chromium | Firefox |
| --- | --- | --- |
| `ProxyDriver` | Apply and release PAC through `proxy.settings` and observe control changes. | Route each request through `proxy.onRequest` and convert the result to `ProxyInfo`. |
| `AuthPort` | Answer `onAuthRequired` with `asyncBlocking` and guard against repeated challenges. Leave challenges of proxies that are not in the profile to the browser and to other extensions. | Authorize only requests the driver routed through the reported endpoint. Apply the same check to later 407 challenges. Release pending request IDs and credentials when disabled. |
| `SiteAccessPort` | Report whether the user limits the extension to some websites. | Same. `proxy.onRequest` skips the other sites, so the engine reports an error. |
| `HttpPort` | Temporarily set subscription User-Agent via DNR session rules. | Set the header on the request directly. |
| `PrivacyPort` | Read, set and clear `webRTCIPHandlingPolicy`. | Use the shared privacy adapter with supported browser values. |
| `ScriptPort` | Register ordered MAIN-world scripts, including inherited origins. | Same, on Firefox 128+. |
| `HeaderPort` | Apply dynamic DNR rules to the relevant resource types. | Adapt the resource type list to Firefox. |
| `RequestObserver` | Observe completion and errors for HTTP, HTTPS and WebSocket tab requests. | Use the shared passive observer. |
| Storage, messaging and UI ports | Wrap storage, IndexedDB, locks, runtime messages, alarms, actions, tabs, commands and menus. | Share implementations where browser semantics permit. |

Extension-initiated requests for profiles, probes and exit lookups must allow proxy authentication. M3 browser tests found that Chromium skipped proxy authentication when `fetch` used `credentials: 'omit'`. See [ADR-017](DECISIONS.md#adr-017) and [ADR-023](DECISIONS.md#adr-023).

## 7. Background services

[The startup module](../packages/extension/src/background/index.ts) constructs services and registers event listeners before waiting for asynchronous work. A new worker can then respond to the event that woke it.

| Component | Responsibility |
| --- | --- |
| `ProfileService` | Import and manage profiles. Refresh subscriptions on demand or when due. Detect formats, parse subscription usage and expiration, and collect diagnostics. |
| `ProviderService` | Fetch rule and proxy providers, normalize data and read cached content from IndexedDB. After a failure, have the engine route the host through the proxy and try once more. See [ADR-027](DECISIONS.md#adr-027). |
| `BackupService` | Write all user data to one file, check and restore such a file, and undo the last restore. |
| `Engine` | Combine settings, sources, overrides, provider data, selections and health. Serialize builds, coalesce pending requests and apply changed routing. Readers wait for the active build. |
| `HealthService` | Probe group members, update session health and trigger selection changes when warranted. |
| `ProxyAuthTracker` | Record challenges, missing credentials, rejections, warm-up outcomes and the login that the browser holds by endpoint. [`logins.ts`](../packages/extension/src/background/logins.ts) picks one login per address. See [ADR-026](DECISIONS.md#adr-026). |
| `IdentityService` | Determine the current exit identity, synchronize content scripts and headers, and track which tabs need a reload. |
| `WebRtcGuard` | Reconcile privacy policy with routing state and browser control. |
| `RequestLog` | Keep recent tab requests in a bounded in-memory log. Save the route at request time when state is available, and none while ProxyHelper is off or cannot set the proxy. Attach failure hints using routing and authentication history. On Firefox, name the exit in use if it differs from the route. |
| Site rules, commands and badges | Use `tldts` to obtain registrable domains, save shortcuts in the overlay or for this browser session, and refresh status on changes. |

On startup, register RPC, authentication, request, command, proxy-control, privacy and alarm handlers. Schedule profile, health and provider checks. Initialize storage and run pending migrations before consuming settings. Rebuild the routing table, compare the applied fingerprint and check ownership before changing browser settings. A disabled extension releases its own settings. If another extension has control, expose the conflict to the UI.

The interface calls a profile active only after the browser has accepted its routing table. The settings name it earlier.

A value of the wrong type in a profile affects only its own entry. If processing still throws an error, the engine blocks all sites and says so, because neither the previous routes nor direct connections are what the user chose. Direct mode, the switch and other profiles keep working.

The browser reports a failing PAC script separately from the change that caused it. The engine keeps the first such error and shows it until a later routing table is applied or routing is turned off, since rebuilding an unchanged table proves nothing.

In private windows, the extension works only if the user allows it there. Without that permission, these windows connect as if it were not installed, with the actual identity. With it, the `incognito` setting decides between the same routing and direct connections.

After a routing change, notify the UI, update the badge, synchronize identity and WebRTC, and warm the authentication cache when the routing fingerprint changes. An authenticated proxy can otherwise trigger a prompt on requests hidden from extensions, including browser-managed pages. [Compatibility §7](COMPAT.md#7-proxy-errors-and-hints) describes failure hints.

## 8. Storage

| Location | Keys or contents | Lifetime |
| --- | --- | --- |
| `storage.local` | `schema`, `settings`, `profiles`, `overlay` and `selections` | Persistent configuration, metadata and user choices |
| `storage.local` | `manual-names` and `overlay.manualRuleBindings` | Per-profile aliases and the custom rules that must follow a manual proxy after a name collision. Schema v2 adds bindings only when needed. |
| `storage.local` | `applied`, `identity` and `identity-lookups` | Applied routing and identity records, plus the exit lookup cache |
| `storage.local` | `replaced` | What the last restore replaced, for 24 hours. See [ADR-024](DECISIONS.md#adr-024) |
| IndexedDB `proxyhelper`, store `blobs` | `source:`, `ruleset:` and `proxyset:` prefixes | Original profile text and normalized provider content |
| `storage.session` | Health records, authentication history and temporary site rules | Survives worker eviction, clears on browser restart. Restore clears temporary rules. Undo can recover them in the same session for up to 24 hours. |
| Worker memory | Compiled routing state and up to 1,000 recent requests | Rebuilt or discarded when the worker stops |

Typed storage helpers apply defaults. Web Locks serialize migrations and read-modify-write operations. Increment `STORAGE_VERSION` for schema changes and add one migration per version with a focused test. Large provider downloads justify `unlimitedStorage`.

## 9. Interface and messaging

Vue 3 drives the popup and options pages. The UI and background share parameter and result types in [messaging/contract.ts](../packages/extension/src/messaging/contract.ts). The background broadcasts change events so views can request fresh data. Language selection defaults to English and supports Simplified Chinese and an explicit browser-language preference.

**Popup.** Show the power switch, routing mode, active profile, subscription usage, expiration and identity status. The primary group lists members, delays and reasons a proxy cannot be used. The current-site section explains the route and offers proxy, direct or follow-rules shortcuts. Keep everyday controls within Chromium’s 600 px popup height. Showing part of the next row helps users discover the scrollable list.

**Options.** A searchable sidebar leads to profiles, subscriptions, proxies, groups, rules, request logs, identity and privacy, exports, settings and diagnostics. Group headings sit above rows with labels on the left and controls on the right. Use the shared semantic color, font and layout variables in `ui/base.css`, including `.ph-card`, `.ph-form`, `.ph-group-title` and `.ph-tile`. The stylesheet restores a 14 px system font over Chromium’s injected page style. Secondary text uses smaller sizes and colors follow the system theme. Line icons live in `ui/components/Icon.vue`.

**Region flags.** `NodeName.vue` gives each flag a separate column. Use a flag from the node name first, then the recognized region. Groups, direct routes, blocked routes and unknown regions use aligned icons. Windows font support varies, so the package includes the roughly 78 KB Twemoji Country Flags font from `country-flag-emoji-polyfill` with a restricted `unicode-range`. The About page and README carry CC BY 4.0 attribution.

**Presets.** The GFW preset routes `RULE-SET,gfw,PROXY` before `MATCH,DIRECT`. The mainland China bypass preset sends `GEOSITE,private`, `GEOSITE,cn` and `GEOIP,CN,DIRECT,no-resolve` directly, followed by `MATCH,PROXY`. Here `PROXY` denotes the primary group.

## 10. Browser identity

### 10.1 Selecting an identity

The exit is the last node on the primary group’s selection path. An explicit `x-proxyhelper.primary-group` takes precedence. Otherwise look for a group referenced by the final matching catch-all, then a select group or the first available group. Global mode uses `GLOBAL`.

Automatic identity resolution tries the following sources in order.

1. Match `x-proxyhelper.identity.bindings` by name or regex. Check the exit first, then its groups from innermost to outermost.
2. Recognize regional indicators, country names or common codes in the node and group names.
3. If enabled, use a lookup through the exit proxy. Results are cached for 24 hours. External lookup is off by default.
4. Use the configured fallback.
5. Leave the original values intact if nothing matches.

Region defaults live in `core/src/identity/regions.ts`. Bindings can override the zone and language list. Fixed mode uses an explicit profile.

### 10.2 Scope and exclusions

One identity applies across pages at a time. Time zone and language overrides start disabled. Automatic mode requires a proxied exit under the extension’s control. Direct mode, loss of proxy control or disabling the extension removes the automatic override. WebRTC protection has an independent policy.

Excluded sites keep their real values. The user's list always applies and includes `challenges.cloudflare.com` by default. Domains named in `DOMAIN` and `DOMAIN-SUFFIX` rules and in the bypass list are added while the router sends them directly, up to 2,000 in total. The router accounts for modes, earlier rules and group selections. A proxied domain below an excluded one gets its own script registration and header rule.

An exact `DOMAIN` or bypass entry affects only that host. Its children still follow the applicable suffix or default route. Scripts use exact match patterns for these exceptions. Because the browser's `requestDomains` filter includes descendants, header rules also check the number of labels in the URL host. Hosts of equal depth share a rule. Drop invalid names before building match patterns. The browser rejects the entire script registration for one invalid pattern, which would expose the real values to every site. Requests that go direct because of rule sets, `GEOSITE` or other rule types still share the global identity. Per-site identities would require synchronous route selection before page scripts execute. See [ADR-011](DECISIONS.md#adr-011).

### 10.3 Delivering configuration before page scripts run

The WXT build hook invokes `tools/inject-assets.ts` to generate tiny scripts for supported time zones, language tags and flags, plus a zone index. The build and background service share filenames through `packages/inject/src/files.ts`. Validate the selected zone against `zones.json` and report unsupported values.

Register one ordered sequence in the MAIN world at `document_start` for all frames. `boot.js` creates a temporary variable. The selected files write individual values, and `apply.js` reads the config, removes the variable and installs the patches. This avoids a delayed background message, DOM storage or web-accessible resources. `matchOriginAsFallback` includes frames with inherited origins.

Content scripts come too late for the empty window that a frame or popup has until its page loads. The page that receives this window installs the same patches in it first. See `inject/src/frames.ts` and [ADR-029](DECISIONS.md#adr-029).

When values change, replace the registration for future documents. Compare each tab’s latest main-document load time with the identity change time to prompt for reloads. Settings can reload existing web pages. See [S3](SPIKES.md), [ADR-009](DECISIONS.md#adr-009) and [ADR-020](DECISIONS.md#adr-020).

### 10.4 Time zone patches

The implementation computes the offset at the instant being formatted. A fixed startup offset would yield the wrong local time across daylight saving transitions.

- `offsetAt(tz, t)` uses `Intl.DateTimeFormat` with the target zone, a 24-hour clock, an era and fields through seconds. `formatToParts` supplies civil fields for Gregorian arithmetic, including BCE dates, years 0–99 and historical local mean time with offsets in seconds. Cache hourly buckets only when both endpoints have the same offset.
- `localToUtc(tz, wall)` encodes local calendar fields as if they were UTC milliseconds. Try offsets around the transition and check each candidate at the resulting instant. For an overlap choose the earlier valid instant. For a gap use the offset before the transition, advancing past the gap as specified by ECMA-262 `UTC(t)`.

In New York on March 8, 2026, 02:30 falls in a gap and becomes 03:30 EDT. On November 1, 2026, 01:30 occurs twice. Choose the EDT occurrence. See [the time zone arithmetic](../packages/inject/src/timezone/math.ts) and [ADR-010](DECISIONS.md#adr-010).

| Surface | Behavior |
| --- | --- |
| `Date` constructor, `Date()` and `Date.parse` | Interpret local fields and zone-free local date-times in the target zone. Preserve explicit offsets and ISO date-only UTC semantics. |
| Local getters and setters | Cover year, month, day, weekday and time through milliseconds, including legacy year methods. Truncate `getTimezoneOffset` toward zero in minutes. |
| String methods | Match V8 formatting for `toString`, `toDateString` and `toTimeString` and supply defaults to the three locale-formatting methods. |
| `Intl.DateTimeFormat` and `Temporal.Now` | Supply the default zone where absent. Keep resolved options, `timeZoneId()` and ISO helpers consistent. |
| `document.lastModified` | Format the timestamp in local time. |

Patch prototypes once per realm. A Proxy preserves constructor identity properties, `instanceof` behavior, `new.target` and subclassing. Preserve method descriptors, names, lengths and native-style `Function.prototype.toString` output, including calls from same-origin frames. Avoid per-instance callbacks. Read the configuration once per document.

Capture built-ins before page scripts run in `inject/src/natives.ts`. Use saved references and null-prototype options, descriptors and handlers to avoid interference from later prototype changes. Only the parenthesized time zone name uses the V8 approximation in [ADR-021](DECISIONS.md#adr-021). The offset, wall time and parser remain independent of the name.

### 10.5 Language patches

Set `Accept-Language` using a DNR rule with weighted preferences such as `en-US,en;q=0.9`. Cover top-level documents and subresources. Exclude extension requests and excluded domains. Keep `navigator.language` and `navigator.languages` as prototype getters, preserving receiver validation and the frozen language array.

Supply defaults to Intl constructors, locale formatting methods and `localeCompare` when the caller omits locales. Keep explicit locale choices intact. Localize the long zone name in Date strings consistently with Intl.

### 10.6 WebRTC

By default, apply `disable_non_proxied_udp` only while the selected exit is a proxy. Clear the setting when direct or disabled. Users can also choose always or never. Check `levelOfControl` before making a change. The required `privacy` permission allows protection on first use. See [ADR-019](DECISIONS.md#adr-019).

Hiding WebRTC constructors in the page is a separate, opt-in feature. It can break video calls and websites can detect the missing API.

### 10.7 Known limitations

Content scripts cannot patch dedicated, shared or service workers. Those contexts may expose the original time zone and language. So does a frame that has not loaded yet, if the page reads it as `window[0]` or by its name. Pages can detect modifications through stack traces or other observations. Existing pages must reload before they receive an updated identity. See [Compatibility §6](COMPAT.md#6-browser-identity).

## 11. Security and privacy

ProxyHelper has no analytics pipeline. Network activity includes configured subscriptions and rule providers, latency and authentication probes, and optional exit location lookups. See the [privacy notice](PRIVACY.md) for destinations and controls.

Treat profile text, subscription links, credentials, request logs and exports as private. Request URLs may contain query parameters. Logs stay in worker memory. YAML export offers optional redaction, which starts unchecked. `packages/core/src/export/redact.ts` walks the whole document. It masks fields with secret names, non-standard headers, listener users, and the credentials, private paths and queries of any URL, including links in names. Servers, names and rules stay readable. A secret stored under an unrecognized field name can remain, so review an export before sharing it.

Treat subscription text as untrusted input. Bound download size and YAML alias expansion. Check unsupported or expensive regular expression features when translating Go patterns to JavaScript. Serialize routing data with `JSON.stringify`, separate it from runtime source, and never evaluate subscription text as code.

| Required permission | Purpose |
| --- | --- |
| `proxy` | Select and apply browser routes |
| `storage`, `unlimitedStorage` | Store configuration and large rule sets |
| `alarms` | Schedule updates and health checks |
| `webRequest` | Observe tab requests and proxy challenges |
| `webRequestAuthProvider` on Chromium or `webRequestBlocking` on Firefox | Supply proxy credentials |
| `declarativeNetRequest` | Set language and subscription headers |
| `scripting` | Register identity scripts in the MAIN world |
| `<all_urls>` host access | Authenticate, observe requests, inject scripts and fetch user-configured resources |
| `privacy` | Manage WebRTC policy |
| `contextMenus` | Offer site shortcuts |

The [manifest configuration](../packages/extension/wxt.config.ts) selects permissions per browser. The default design requires neither `userScripts` nor `debugger`.

Users can withdraw `<all_urls>` or limit it to some sites at any time. Chromium keeps routing through PAC, but identity scripts and headers stop on the other sites. Firefox stops calling `proxy.onRequest` for them, so they connect directly. Check the grant on every build, listen for changes, never claim an identity that does not apply, and offer `permissions.request` in the options page.

Firefox adds `upgrade-insecure-requests` to the default policy of Manifest V3 extensions. The manifest sets the Chromium default instead because subscriptions, latency tests and exit lookups can use HTTP.

## 12. Test strategy

| Layer | What to verify |
| --- | --- |
| Vitest unit tests | Parsing, resolution, routing, selection, diagnostics and identity inference |
| Representative profile fixtures | Usable and unsupported nodes, rule interpretation and round-trip behavior |
| Differential and property tests | Direct runtime results against serialized PAC in Node `vm`, plus zone calculations against native Date under the corresponding `TZ` |
| Time zone matrix | DST gaps and overlaps, Southern Hemisphere seasons, half-hour and quarter-hour offsets, historical changes and local mean time |
| Playwright | Load the built extension, exercise routes and authentication, restart the service worker and check restored state |
| [Browser check page](../tools/check/index.html) | Compare Date, Intl, Temporal, navigator, frame behavior and WebRTC in one page |

The recorded zone tests cover transition boundaries from 1900 through 2040 and random samples across a 15-zone matrix, including Lord Howe, Chatham, São Paulo, Casablanca and Dublin. A separate current-year comparison covered all 418 zones in the test runtime. [ADR-021](DECISIONS.md#adr-021) documents historical display-name differences.

For end-to-end tests, `tests/e2e/servers` starts a local origin and HTTP, HTTPS and SOCKS5 proxies. Browser host resolver rules send test domains to loopback. Each proxy forwards from a distinct `127.0.0.x` source address, allowing the origin to identify the observed route. Use test domains in URLs because Chromium bypasses proxies for literal loopback hosts by default. CI uses Playwright Chromium. Edge uses CDP as described in [ADR-016](DECISIONS.md#adr-016).

`tests/firefox` runs a smaller suite against the same servers in an installed Firefox. Playwright cannot load extensions into Firefox, so `firefox.ts` drives it over WebDriver BiDi. Run `pnpm build:firefox` and `pnpm e2e:firefox`, and set `FIREFOX_BIN` if Firefox is not in its default location.

## 13. Extending the project

- **New rule type.** Register its capability, parse it in `parse/rule`, compile its predicate and implement runtime matching. Add tests comparing PAC with direct evaluation.
- **New import format.** Add a converter under `parse/` that returns the mihomo structure and diagnostics. Keep format-specific code there.
- **New browser proxy support.** Update the capability registry and outbound mapping, then exercise the relevant browser adapter.
- **New background feature.** Define its port dependencies, implement the service and wire it into the entry point. Keep browser calls inside the platform layer.

## 14. Coding conventions

Use strict TypeScript. Avoid `any` in core and return structured diagnostics from parsers. Favor pure functions and keep side effects in services. Inject time, randomness and networking when tests need control over them.

Use stable error codes and localize user-facing text. Update the compatibility guide and architecture when behavior changes. Record new architectural decisions in [DECISIONS.md](DECISIONS.md).
