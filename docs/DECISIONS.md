# Architecture decision records

Each record captures a decision and the evidence available when it was made. A later decision can supersede all or part of an accepted record. Link the two records and retain the earlier rationale. Proposed decisions await validation or review. Open questions remain undecided.

See the [architecture](ARCHITECTURE.md), [compatibility matrix](COMPAT.md) and [browser experiments](SPIKES.md) for the implementation and its limits.

| Record | Decision | Accepted |
| --- | --- | --- |
| [ADR-001](#adr-001) | Use browser-native proxy protocols | 2026-11-23 |
| [ADR-002](#adr-002) | Keep mihomo field names and reserve `x-proxyhelper` | 2026-11-23 |
| [ADR-003](#adr-003) | Separate source text, overlays and runtime state | 2026-11-23 |
| [ADR-004](#adr-004) | Share a compiled routing table and runtime across browsers | 2026-11-23 |
| [ADR-005](#adr-005) | Implement REJECT in the routing decision | 2026-11-23 |
| [ADR-006](#adr-006) | Route latency probes by token | 2026-11-24 |
| [ADR-007](#adr-007) | Block groups emptied by browser limitations | 2026-11-23 |
| [ADR-008](#adr-008) | Disable local DNS resolution by default | 2026-11-23 |
| [ADR-009](#adr-009) | Register prebuilt identity values in the MAIN world | 2026-11-24 |
| [ADR-010](#adr-010) | Resolve time zone offsets for each instant | 2026-11-23 |
| [ADR-011](#adr-011) | Use one identity at a time in v1 | 2026-11-23 |
| [ADR-012](#adr-012) | Choose the development stack | 2026-11-24 |
| [ADR-013](#adr-013) | Deliver Chromium first and add Firefox through adapters | 2026-11-24 |
| [ADR-014](#adr-014) | License the project under GPL-3.0-only | 2026-11-24 |
| [ADR-015](#adr-015) | Defer control of external proxy engines | 2026-11-24 |
| [ADR-016](#adr-016) | Load the test extension through Chromium flags or Edge CDP | 2026-11-24 |
| [ADR-017](#adr-017) | Set the subscription User-Agent with a DNR session rule | 2026-11-24 |
| [ADR-018](#adr-018) | Rate-limit PAC updates and use browser failover | 2026-11-24 |
| [ADR-019](#adr-019) | Require privacy controls and default to WebRTC protection | 2026-11-24 |
| [ADR-020](#adr-020) | Bundle injection scripts separately and generate value files at build time | 2026-11-24 |
| [ADR-021](#adr-021) | Approximate V8 time zone display names in Date strings | 2026-11-24 |
| [ADR-022](#adr-022) | Validate with handwritten type guards | 2026-11-24 |
| [ADR-023](#adr-023) | Send proxy credentials on initial Firefox connections | 2026-11-25 |

---

<a id="adr-001"></a>

### ADR-001 Use browser-native proxy protocols

**Accepted 2026-11-23**

The extension runs entirely inside the browser. Manifest V3 provides no general socket listener or byte stream for processing browser traffic. The proxy API hands requests to HTTP, HTTPS or SOCKS servers. Compiling an additional protocol implementation to WebAssembly would still leave it without access to the transport.

Support `http` (including TLS), `socks5` and `direct` nodes. Preserve other node types for export, mark them unavailable and explain why. An HTTPS proxy endpoint or a local Clash or mihomo HTTP listener can serve as a bridge. See [Compatibility §1.4](COMPAT.md#14-connecting-through-an-existing-proxy).

Keep the build free of WebAssembly. Other potential uses such as zstd decompression, MMDB and protobuf parsing have JavaScript alternatives.

<a id="adr-002"></a>

### ADR-002 Keep mihomo field names and reserve `x-proxyhelper`

**Accepted 2026-11-23**

Use the mihomo structure and kebab-case keys in imports, storage and exports. Preserve unknown fields. Put extension-specific data under the single top-level key `x-proxyhelper`.

In the mihomo version reviewed, `config/config.go` passes raw configuration through `common/yaml.Unmarshal` to the non-strict `go.yaml.in/yaml/v3` decoder. It ignores unfamiliar top-level keys. This lets mihomo read an exported file with extension metadata.

TypeScript uses quoted keys such as `p['skip-cert-verify']`. Keeping these names avoids a separate bidirectional camelCase mapping. Support YAML merge keys (`<<`) and bound alias expansion.

<a id="adr-003"></a>

### ADR-003 Separate source text, overlays and runtime state

**Accepted 2026-11-23**

Preserve the original subscription or imported text. Store edits, site overrides, manual nodes and identity bindings in an overlay. Keep mode, selections and health measurements in runtime state. A pure resolver combines these layers into the effective configuration.

Refreshing a subscription preserves user edits. This follows the separation in mihomo’s configuration and `cache.db` and Clash Verge’s profile and merge model. Each layer can be tested independently. Exports can use the source alone or merge the overlay.

<a id="adr-004"></a>

### ADR-004 Share a compiled routing table and runtime across browsers

**Accepted 2026-11-23 · S1 validated 2026-11-24**

Compile each configuration to a serializable `RoutingTable`. Chromium embeds this data and the standalone runtime in a proxy auto-configuration (PAC) script. Firefox calls the runtime directly from `proxy.onRequest`. Route explanations and identity selection use the same decisions.

Chromium needs PAC for per-request decisions. Firefox exposes the full URL and supports authenticated SOCKS5 through `onRequest` while avoiding the private-window permission associated with changing proxy settings. The shared implementation supports differential tests between these paths.

Keep the runtime self-contained and deterministic. Chromium can restart PAC evaluation during DNS resolution, so stateful round-robin routing is out of scope. Generating a separate syntax tree for every rule, as in ZeroOmega and Proxyverse, would increase code size and make behavior harder to compare. In [S1](SPIKES.md), a `geosite:cn`-scale PAC occupied 1.93 MB and matched a request in about 2 µs in V8.

<a id="adr-005"></a>

### ADR-005 Implement REJECT in the routing decision

**Accepted 2026-11-23 · S6 validated 2026-11-24**

Map `REJECT` and `REJECT-DROP` to `PROXY 127.0.0.1:9`. This assumes that no service listens on that port. The page receives a proxy connection error. The design allows the reject port to be overridden.

A declarativeNetRequest (DNR) blocking rule would run before proxy selection and could override an earlier matching route. Returning a failed proxy from the selected rule preserves first-match order. The [S6 experiment](SPIKES.md) measured failures in 1.5–4 ms with no effect on subsequent requests using other routes.

<a id="adr-006"></a>

### ADR-006 Route latency probes by token

**Accepted 2026-11-24 · S2 validated**

The compiler assigns each proxy a token. PAC maps `http://…/generate_204?__ph_probe=<token>` to its outbound, and the background process times `fetch`. Chromium hides the query string of HTTPS URLs from PAC, so these probes use HTTP.

Concurrent tests share the active PAC. Temporarily routing an entire host through a single proxy would affect normal requests to that host and serialize probes. In [S2](SPIKES.md), all four route types worked and all 25 concurrent requests took the intended routes.

Connection reuse can lower subsequent timings. The HTTPS test proxy took 9–15 ms on first use and about 4 ms later. Some proxies block plaintext HTTP.

<a id="adr-007"></a>

### ADR-007 Block groups emptied by browser limitations

**Accepted 2026-11-23**

A group containing only unsupported protocols such as VMess or Shadowsocks would otherwise resolve to `DIRECT` under mihomo’s `empty-fallback: COMPATIBLE`. That can expose the user’s address unexpectedly.

If the browser cannot use any member, resolve the group to `REJECT` and show a warning. Users can opt into direct connections with `x-proxyhelper.empty-group: direct`. When an explicit filter removes all members, honor the configured `empty-fallback`.

<a id="adr-008"></a>

### ADR-008 Disable local DNS resolution by default

**Accepted 2026-11-23**

Treat hostnames as `no-resolve` unless the user enables `x-proxyhelper.dns.local-resolve`. PAC’s `dnsResolve` uses the system resolver, which may disclose visited names and adds latency. Mihomo can use a resolver of its own.

With the default setting, `GEOIP,CN,DIRECT` only matches literal IP addresses. A hostname missing from `geosite:cn` can reach `MATCH`. See [Compatibility §4](COMPAT.md#4-differences-from-mihomo).

<a id="adr-009"></a>

### ADR-009 Register prebuilt identity values in the MAIN world

**Accepted 2026-11-24 · S3 validated**

The page must see the selected time zone and language from its first script. Asynchronous delivery can expose inconsistent values during startup. See [Design research](RESEARCH.md).

Generate small scripts for individual zone and language values at build time. When identity changes, register the ordered files `boot.js`, selected value files and `apply.js` in one MAIN-world registration. Use `document_start`, `allFrames` and `matchOriginAsFallback` where supported. The final script consumes and removes the temporary config.

This requires no DOM handoff, web-accessible resources or additional user switches. It adds several hundred small files to the package. Existing pages need to reload. In [S3](SPIKES.md), the first inline script, tested iframe variants and pages with content security policies all saw the selected values. Workers remained outside the injection scope.

The alternatives were `userScripts.register`, which requires a user setting in Chrome 138+, and CDP overrides through `debugger`, which reach workers but display a persistent debugging notice.

<a id="adr-010"></a>

### ADR-010 Resolve time zone offsets for each instant

**Accepted 2026-11-23**

A single startup offset produces incorrect dates across daylight saving changes. See [Research on daylight saving transitions](RESEARCH.md#dates-across-daylight-saving-transitions). Compute the target zone’s offset at each instant with `Intl.DateTimeFormat#formatToParts`. Apply the ECMA-262 `UTC(t)` rules to skipped and repeated local times.

Patch prototypes and preserve native descriptors and function signatures. Cache offset calculations and compare them with Node’s native behavior under the corresponding `TZ`. See [Architecture §10.4](ARCHITECTURE.md#104-time-zone-patches).

<a id="adr-011"></a>

### ADR-011 Use one identity at a time in v1

**Accepted 2026-11-23**

A global identity follows the exit selected by the primary group. Users can exclude sites. In rule mode, a site routed directly can still see the selected time zone and language unless it is excluded.

Per-site identity would require a synchronous route decision before page scripts run. Copying roughly 110,000 `geosite:cn` entries into every page is impractical, and a reliable per-page handoff remains an open issue. Track this as research item R1.

<a id="adr-012"></a>

### ADR-012 Choose the development stack

**Accepted 2026-11-24 · Validation choice superseded by [ADR-022](#adr-022)**

- Use a pnpm workspace (pnpm 12 at M0) for dependency isolation. Enforce layer boundaries through ESLint.
- WXT 0.21 manages the manifest and entry points for Chromium and Firefox. Disable automatic imports.
- Use Vue 3 for the interface, following the Proxyverse example. Documentation availability also influenced the choice. React or Svelte would leave core and inject unchanged.
- The original selection included Zod for validation, `yaml` for YAML and `tldts` for registrable domains. [ADR-022](#adr-022) replaces Zod with type guards.
- Test with Vitest 5, fast-check and Playwright. Use ESLint 10 with type-aware typescript-eslint rules and Prettier.
- Pin TypeScript to 6.0.x. At M0, typescript-eslint 8.74 declared `>=4.8.4 <6.1.0` as its peer range, and vue-tsc 3.3 worked with 6.0.3. Reconsider 7.x when the toolchain supports it.

<a id="adr-013"></a>

### ADR-013 Deliver Chromium first and add Firefox through adapters

**Accepted 2026-11-24**

Target Chrome and Edge MV3 in M3–M5 and introduce `platform/firefox` in M6. Set the manifest minimums to Chrome 120 and Firefox 128. The M0 experiments used Edge 157. Validation on the minimum versions is a separate release check.

Chromium was the initial audience. Both core and inject are browser-independent, leaving browser-specific behavior in the adapters.

<a id="adr-014"></a>

### ADR-014 License the project under GPL-3.0-only

**Accepted 2026-11-24**

The [root license](../LICENSE) and package manifests specify GPL-3.0-only. The choice reflects the mihomo ecosystem and the intention to accommodate compatible material from GPL-3.0 projects such as ZeroOmega and MIT projects such as Proxyverse and Locale Switcher. The MIT-only alternative would limit that reuse.

Retain upstream copyright notices when reusing code. The project review found no later-version clause for FoxyProxy’s GPL-2.0 license, so use it for ideas only. The time zone implementation was written independently of the MPL-2.0 Spoof Timezone code.

<a id="adr-015"></a>

### ADR-015 Defer control of external proxy engines

**Accepted 2026-11-24**

A local Clash or mihomo controller could switch upstream nodes and report their latency, including for SS and VMess. Managing another program falls outside the extension-only scope of M0–M6. Users can still configure a local engine as an HTTP proxy. See [Compatibility §1.4](COMPAT.md#14-connecting-through-an-existing-proxy). Revisit controller integration through a new decision if needed.

<a id="adr-016"></a>

### ADR-016 Load the test extension through Chromium flags or Edge CDP

**Accepted 2026-11-24**

Stable Chrome and Edge builds used for development no longer supported the command-line loading path used in CI. The Playwright project selects a launcher in `tests/e2e/launch.ts`.

| Project | Command | Loading method |
| --- | --- | --- |
| `chromium` | `pnpm e2e` | Playwright Chromium with `--load-extension`, the CI default |
| `msedge` | `pnpm e2e:edge` | Installed Edge with `--enable-unsafe-extension-debugging` and CDP `Extensions.loadUnpacked` |

Both launchers run the same test cases. CDP-loaded extensions do not persist in a profile across restarts. Use the Chromium path for restart tests and distinguish service worker restarts from browser restarts. See [Experiments §9](SPIKES.md#9-browser-test-environment).

<a id="adr-017"></a>

### ADR-017 Set the subscription User-Agent with a DNR session rule

**Accepted 2026-11-24 · S4 validated**

Subscription services often select the response format by User-Agent. A value containing `clash` or `mihomo` may request Clash YAML. [S4](SPIKES.md) showed that Chromium discarded a User-Agent supplied through `fetch` but allowed DNR to rewrite the extension’s own requests.

Use a temporary session rule while downloading. Restrict it to the subscription host, `tabIds: [-1]` and the extension’s own initiator ID. Set `User-Agent` to the configured value, defaulting to `clash.meta`. Remove the rule when the download finishes. Page requests remain outside its scope and session rules expire on browser restart. Firefox can set the header directly.

<a id="adr-018"></a>

### ADR-018 Rate-limit PAC updates and use browser failover

**Accepted 2026-11-24 · Based on S1**

In [S1](SPIKES.md), installing a large PAC added 0.15–0.33 seconds to the first request while the browser compiled it. Each installation also rewrote a roughly 2.6 MB preferences file.

- Coalesce simultaneous changes and skip installation when the configuration and selections are unchanged.
- Space automatic `url-test` updates at least 60 seconds apart. Require the new member to improve on the current one by the configured `tolerance`.
- Return an ordered fallback list in PAC. The browser can move to the next candidate immediately when the first connection fails.
- Apply explicit user changes to mode or selection immediately.

Automatic switching may lag behind mihomo slightly. The trade-off avoids frequent pauses from recompilation.

<a id="adr-019"></a>

### ADR-019 Require privacy controls and default to WebRTC protection

**Accepted 2026-11-24 · M5**

Optional permissions require a user gesture. That prevents protection at first use and complicates unattended permission prompts in browser tests. Make `privacy` a required permission and accept the added install-time prompt.

When using a proxy, set `webRTCIPHandlingPolicy` to `disable_non_proxied_udp` by default. Clear the setting on direct connections and when disabled. If another extension controls it, show the conflict and leave its setting alone.

Time zone and language changes affect how websites display dates and text. Leave them off until the user chooses a fixed identity or enables automatic selection.

<a id="adr-020"></a>

### ADR-020 Bundle injection scripts separately and generate value files at build time

**Accepted 2026-11-24 · M5**

`packages/inject/build.ts` uses Rolldown to emit `inject/apply.js` as an anonymous IIFE. WXT’s unlisted-script wrapper includes initialization and logging that would add page-side code. Rolldown is a development dependency aligned with Vite’s version.

The WXT `build:publicAssets` hook calls `tools/inject-assets.ts` to produce `boot.js`, `apply.js`, per-zone and per-language files, flag files and `zones.json`. Keep generated assets out of version control. The build and background process share the naming rules in `packages/inject/src/files.ts`.

Node’s `Intl.supportedValuesOf('timeZone')` and the CLDR and IANA spellings yield roughly 440 zone files, depending on the build environment. The background process checks `zones.json` so it can report missing values before attempting registration. Tests compare the bundled code in a Node `vm` realm against a clean realm and check for leftover globals.

<a id="adr-021"></a>

### ADR-021 Approximate V8 time zone display names in Date strings

**Accepted 2026-11-24 · M5**

The parenthesized name in V8’s `Date#toString` depends on the zone and daylight saving status under ICU’s current naming rules. For dates outside its 1970–2038 range, V8 uses an equivalent year to determine DST. Page scripts can use Intl but lack direct access to ICU daylight flags and metazone data.

1. Look for English long names ending in “Daylight Time” or “Summer Time”, plus Dublin’s “Irish Standard Time”. With no usable name, require an offset higher than the minima of both adjacent years. This distinguishes a temporary increase from a permanent change. Normalize jumps across the date line.
2. Sample Intl names over the past year. If unavailable, look back for a year with matching offsets, then fall back to the GMT form of the current standard offset. For historical DST in zones that no longer observe it, search their history or related zones for a daylight name.
3. Keep this inference separate from offset calculation, local fields, construction and parsing. Those use the actual instant as defined in [ADR-010](#adr-010).

In the recorded V8 and ICU comparison, all 418 zones agreed over the current-year test window. Monthly samples for 2000–2037 showed name differences in 0.46% of cases across 18 zones, mostly in Russia and Kazakhstan. Offsets, local times and parsing matched. See [Compatibility §6](COMPAT.md#6-browser-identity).

<a id="adr-022"></a>

### ADR-022 Validate with handwritten type guards

**Accepted 2026-11-24 · M1 · Supersedes the validation choice in [ADR-012](#adr-012)**

The parser must accept partially valid profiles, report problems per entry and preserve unknown or invalid fields for export. The proposed schema-wide pass/fail approach added bundle weight and made those requirements harder to meet.

Use type guards in core parsers and return `{ value, diagnostics }`. Keep each diagnostic close to its validation rule. Cover both with unit tests and representative fixtures.

<a id="adr-023"></a>

### ADR-023 Send proxy credentials on initial Firefox connections

**Accepted 2026-11-25**

Some proxies return 403, close the connection or mimic an ordinary website when credentials are missing. Chromium waits for a 407 challenge and gives extensions no way to preempt it. A client that supplies credentials on the first request can still succeed. See [Compatibility §7](COMPAT.md#7-proxy-errors-and-hints).

Firefox’s `proxy.onRequest` supports `proxyAuthorizationHeader` in `ProxyInfo` for CONNECT to HTTP and HTTPS proxies. The adapter preloads credentials for proxy endpoints when it applies a routing table. It sets the Basic header with UTF-8 credentials for HTTP and HTTPS proxies and keeps the username and password fields for SOCKS5.

Keep `onAuthRequired` for subsequent 407 challenges and guard against repeated attempts. Preloading credentials does not count as a challenge. The authentication port’s `preemptive` flag lets diagnostics distinguish a missing challenge from rejection of credentials already supplied. A 403 in the latter case can indicate a bad password or a source IP restriction.

Each connection to a configured proxy may carry credentials. Plain HTTP proxy connections leave them exposed in transit. On Chromium, alternatives include a provider-side IP allowlist, a provider-supported challenge endpoint or a local relay.

**Verification limit.** Unit tests cover `ProxyInfo` generation and failure diagnostics. A real Firefox end-to-end test is still needed, especially for ordinary HTTP destinations where CONNECT is absent.
