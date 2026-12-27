# Clash and mihomo compatibility

[简体中文](zh-CN/COMPAT.md)

This guide compares the browser extension with the mihomo documentation in MetaCubeX/Meta-Docs as of November 15, 2026. The [support matrix](#3-compatibility-matrix) comes from the same registry that the compiler uses.

## 1. Browser capabilities

### 1.1 Supported operations

The extension routes each request directly or through an HTTP, HTTPS or SOCKS5 proxy. Chromium uses a proxy auto-configuration (PAC) script. Firefox uses `proxy.onRequest`. Both routes can match domains, IP addresses and ports. Chromium exposes the full URL to PAC for HTTP only.

The extension can supply HTTP and HTTPS proxy credentials, and Firefox also supports SOCKS5 authentication. It can log requests, adjust headers with `declarativeNetRequest`, apply time zone and language settings to pages, and configure WebRTC privacy settings.

### 1.2 Limits

| Feature | Limitation |
|---|---|
| Custom transports, including SS, VMess, VLESS, Trojan, Hysteria, TUIC and WireGuard | The browser owns the network stream and supports only its native proxy protocols. |
| UDP and QUIC forwarding | The extension cannot open raw sockets or listen on a local port. |
| DNS settings, hosts overrides and fake IPs | The browser controls its resolver. |
| Chaining with `relay` or `dialer-proxy` | Each request uses one proxy at a time. |
| TLS interception, response body changes and script rewrites | The extension has no cross-browser API to intercept and replace response bodies. |
| `PROCESS-NAME`, `SRC-IP-CIDR`, `IN-PORT` and related rules | The browser does not expose the required metadata. |
| `skip-cert-verify`, `sni`, `fingerprint` and custom `headers` | The browser negotiates proxy TLS and constructs the CONNECT request. |

### 1.3 Why WebAssembly cannot add proxy protocols

A WebAssembly module runs with the same network access as the extension. Manifest V3 extensions cannot use the old Chrome Apps socket API or listen as local proxy servers. The browser sends traffic directly to the proxy selected by `chrome.proxy`. WebSockets and WebTransport require compatible servers and do not intercept ordinary page requests.

JavaScript covers the other potential uses. It decompresses mrs rule sets and could also parse geodata. See [ADR-001](DECISIONS.md#adr-001) and [ADR-028](DECISIONS.md#adr-028).

### 1.4 Connecting through an existing proxy

1. **HTTPS proxy.** If your server offers an HTTPS proxy, configure `type: http` with `tls: true`. The browser encrypts the connection to the proxy and validates its certificate. A server running mihomo can expose an HTTP or mixed inbound with `certificate` and `private-key`. Other options include sing-box and Caddy forwardproxy.
2. **Local Clash or mihomo instance.** Point an HTTP entry at its mixed port, for example `127.0.0.1:7890`. You can keep routing rules in either the extension or the local proxy.
3. **External controller.** Switching nodes and reading latency through an external core remains a proposal in [the project plan](PLAN.md). A separate core would handle the traffic.

## 2. Configuration exchange

Use mihomo field names, structures and values. The extension preserves unknown fields and stores extension settings under `x-proxyhelper`. The mihomo loader described in [ADR-002](DECISIONS.md#adr-002) ignores unknown top-level keys.

YAML imports support anchors (`&`), aliases (`*`) and merge keys (`<<`). Export expands these into ordinary mappings. The original subscription, including comments, stays separate from user changes so that refreshes preserve edits.

The following example uses placeholder credentials and reserved example domains. Replace them before connecting.

```yaml
mode: rule
proxies:
  - name: HK-01
    type: http
    server: hk.example.com
    port: 443
    tls: true              # The browser connects to the proxy over TLS.
    username: alice
    password: secret
  - name: US-SOCKS
    type: socks5
    server: us.example.com
    port: 1080
  - name: JP-VMESS         # Retained for export but unavailable in the browser.
    type: vmess
    server: jp.example.com
    port: 443
    uuid: 00000000-0000-0000-0000-000000000000
    alterId: 0
    cipher: auto

proxy-groups:
  - name: PROXY
    type: select
    proxies: [Auto, HK-01, US-SOCKS, JP-VMESS]
  - name: Auto
    type: url-test
    proxies: [HK-01, US-SOCKS]
    url: http://www.gstatic.com/generate_204
    interval: 300
    tolerance: 50

rule-providers:
  gfw:
    type: http
    behavior: domain
    format: text
    url: https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/gfw.list
    interval: 86400

rules:
  - DOMAIN-SUFFIX,openai.com,PROXY
  - RULE-SET,gfw,PROXY
  - GEOIP,CN,DIRECT,no-resolve
  - MATCH,DIRECT

x-proxyhelper:              # mihomo ignores this section.
  version: 1
  primary-group: PROXY      # The popup and automatic identity use this group.
  empty-group: reject       # Use reject or direct when no proxy is supported.
  dns:
    local-resolve: false    # Allow local PAC DNS lookups for IP rules when true.
  bypass: ["<local>", "*.lan", "192.168.0.0/16"]
  geodata:
    base-url: https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo
  identity:
    default: auto           # Use auto to follow the exit or off to keep browser defaults.
    bindings:
      - match: "(?i)Hong Kong|\\bHK\\b|🇭🇰"
        timezone: Asia/Hong_Kong
        locale: zh-HK
      - name: US-SOCKS
        timezone: America/Los_Angeles
        locale: en-US
  webrtc:
    policy: disable_non_proxied_udp
    when: proxied           # proxied | always | never
```

### 2.1 SwitchyOmega and ZeroOmega backups

**Import local profile** also reads the backup file (`OmegaOptions.bak`) of SwitchyOmega 2 and ZeroOmega. It becomes ordinary Clash YAML. See [ADR-025](DECISIONS.md#adr-025).

| In the backup | In the profile |
|---|---|
| Proxy profile | A proxy with its login. If it uses other servers for some protocols, rules use the one for HTTPS sites. SOCKS4 has no counterpart. |
| Switch profile | A profile of its own. Switch profiles used by another one are expanded there. |
| Virtual profile | A `select` group that starts with its target |
| Host wildcard | `DOMAIN`, `DOMAIN-SUFFIX` or `DOMAIN-WILDCARD`. `*.example.com` includes `example.com` and `**.example.com` does not. Address patterns such as `192.168.*` become `IP-CIDR`. |
| Host regex, IP and host levels | `DOMAIN-REGEX` and `IP-CIDR` with `no-resolve` |
| Keyword | `DOMAIN-KEYWORD` limited to port 80, because the original ignores HTTPS |
| URL wildcard | Converted if it leaves the path open, such as `*://*.example.com/*`. The scheme becomes a port. |
| URL regex, time and weekday | Left out and reported. A comment marks the place in the profile. |
| Rule list (AutoProxy or SwitchyOmega) | Rules from the copy in the backup. They no longer update. The GFW list becomes `GEOSITE,gfw`, which does. |
| Bypass list | `x-proxyhelper.bypass` with the entries that all proxies in use share. `*.example.com` includes `example.com` here. |
| PAC profile | Not converted. A group blocks its sites until you choose an exit. |

Interface settings, shortcuts and sync options stay behind.

## 3. Compatibility matrix

| Mark | Meaning |
|---|---|
| ✅ | Supported |
| ⚠️ | Supported with the restrictions in the notes |
| ⏭ | Preserved on import and export, ignored at runtime |
| ❌ | Preserved but unavailable in the browser |
| ⏳ | Planned |

To update sections 3.1–3.8, edit the [capability registry](../packages/core/src/capability/registry.ts) and run `pnpm compat`. CI checks that the generated tables match the registry.

<!-- capability-matrix:start (generated by pnpm compat, do not edit) -->

### 3.1 Top-level fields

| Field | Chromium | Firefox | Notes |
|---|---|---|---|
| `mode` | ✅ | ✅ | Supports rule, global and direct modes. Turning the extension off restores system proxy settings. |
| `proxies`, `proxy-groups`, `rules`, `rule-providers`, `proxy-providers` | ✅ | ✅ |  |
| `sub-rules` | ⏳ | ⏳ |  |
| `global-ua` | ⚠️ | ⚠️ | User-Agent for subscription and rule set downloads. Defaults to `clash.meta`. |
| `x-proxyhelper` | ✅ | ✅ | Extension settings ignored by mihomo. |
| `geox-url / geodata-mode / geo-auto-update` | ⏭ | ⏭ | GEOSITE and GEOIP use text lists from meta-rules-dat. Configure the base URL in `x-proxyhelper.geodata`. |
| `port / mixed-port / allow-lan / dns / tun / sniffer / listeners / external-controller and related settings` | ⏭ | ⏭ | Core or system settings. |

### 3.2 Proxy types

| `type` | Chromium | Firefox | Notes |
|---|---|---|---|
| `http` | ✅ | ✅ | With `tls: true`, the browser uses an HTTPS proxy. Its certificate must be trusted and validation cannot be disabled. |
| `socks5` | ⚠️ | ⚠️ | **Chromium** The SOCKS5 handshake offers only unauthenticated access (S5). DNS runs on the proxy. TLS is unavailable. **Firefox** Supports username/password authentication and remote DNS without TLS. |
| `direct` | ✅ | ✅ | Equivalent to DIRECT. |
| `dns`, `rematch` | ❌ | ❌ | Reserved for the mihomo core. |
| `ss`, `ssr`, `vmess`, `vless`, `trojan`, `hysteria`, `hysteria2`, `tuic`, `wireguard`, `snell`, `mieru`, `anytls`, `ssh`, `sudoku`, `masque`, `openvpn`, `tailscale`, `zerotier`, `easytier`, `trusttunnel`, `shadowquic` | ❌ | ❌ | Requires a custom protocol unavailable to browser extensions (COMPAT §1.2). |

### 3.3 Proxy fields

| Field | Chromium | Firefox | Notes |
|---|---|---|---|
| `name`, `type`, `port` | ✅ | ✅ |  |
| `server` | ✅ | ✅ | Adds square brackets around IPv6 addresses on output. |
| `username`, `password` | ⚠️ | ✅ | **Chromium** HTTP and HTTPS proxies must send a 407 challenge before the browser sends credentials. **Firefox** Sends credentials when connecting to HTTP, HTTPS and SOCKS5 proxies ([ADR-023](DECISIONS.md#adr-023)). |
| `tls` | ✅ | ✅ | Applies only to HTTP proxies. |
| `skip-cert-verify`, `name-cert-verify`, `sni`, `fingerprint` | ⏭ | ⏭ | The browser validates the proxy certificate. |
| `headers` | ⏭ | ⏭ | The extension cannot add custom CONNECT headers. |
| `udp`, `ip-version`, `tfo`, `mptcp`, `interface-name`, `routing-mark`, `smux` | ⏭ | ⏭ |  |
| `dialer-proxy` | ❌ | ❌ | Browsers cannot chain proxies. |

### 3.4 Proxy groups

| `type` | Chromium | Firefox | Notes |
|---|---|---|---|
| `select` | ✅ | ✅ | Saves selections by profile and group name. |
| `url-test` | ✅ | ✅ | Measures latency and returns an ordered failover list, allowing the browser to try the next fastest proxy. |
| `fallback` | ✅ | ✅ | Tries healthy proxies first and lets the browser fail over in order. |
| `load-balance` | ⚠️ | ⚠️ | Supports only consistent hashing by registrable domain. Stateless PAC falls back to this strategy for round-robin and sticky-sessions and reports the change. |
| `relay` | ❌ | ❌ | Deprecated in mihomo. Browsers cannot chain proxies. |

| Field | Chromium | Firefox | Notes |
|---|---|---|---|
| `proxies`, `use`, `include-all`, `include-all-proxies`, `include-all-providers`, `exclude-type`, `interval`, `lazy`, `timeout`, `tolerance`, `default-selected` | ✅ | ✅ |  |
| `filter`, `exclude-filter` | ✅ | ✅ | Translates Go regex syntax such as a leading `(?i)` to JavaScript. Separate multiple patterns with backticks. |
| `url` | ⚠️ | ✅ | **Chromium** Probes require HTTP. HTTPS URLs switch to HTTP while keeping the host and path. **Firefox** Both HTTP and HTTPS probe URLs work. |
| `expected-status` | ✅ | ✅ | Uses mihomo syntax such as `200/302` and `400-503`. When omitted, `generate_204` URLs must return 204. |
| `empty-fallback` | ⚠️ | ⚠️ | Applies when filters remove every member. If the browser cannot use any member, the default is to block traffic ([ADR-007](DECISIONS.md#adr-007)). |
| `strategy` | ⚠️ | ⚠️ | See load-balance. |
| `max-failed-times` | ⏳ | ⏳ |  |
| `hidden`, `icon` | ✅ | ✅ | Affects only the UI. |
| `disable-udp`, `interface-name`, `routing-mark`, `hash-key` | ⏭ | ⏭ |  |

### 3.5 Built-in outbounds

| Outbound | Chromium | Firefox | Notes |
|---|---|---|---|
| `DIRECT` | ✅ | ✅ |  |
| `REJECT` | ✅ | ✅ | Uses a PAC blackhole proxy ([ADR-005](DECISIONS.md#adr-005)). The browser shows a proxy connection error. |
| `REJECT-DROP` | ✅ | ✅ | Same as REJECT. |
| `PASS` | ✅ | ✅ | Skips the current top-level rule. |
| `PASS-RULE` | ⏳ | ⏳ | Planned with SUB-RULE. |
| `COMPATIBLE` | ✅ | ✅ | Equivalent to DIRECT. |
| `GLOBAL` | ✅ | ✅ | Outbound for global mode. |

### 3.6 Rules

| Rule | Chromium | Firefox | Notes |
|---|---|---|---|
| `DOMAIN`, `DOMAIN-SUFFIX`, `DOMAIN-KEYWORD`, `IP-SUFFIX` | ✅ | ✅ |  |
| `DOMAIN-WILDCARD` | ✅ | ✅ | Only `*` and `?` act as wildcards. |
| `DOMAIN-REGEX` | ✅ | ✅ | Translates Go regex to JavaScript and rejects patterns with known backtracking risks. |
| `GEOSITE` | ✅ | ✅ | Uses meta-rules-dat category lists such as `geosite/cn.list`. Support for `name@attribute` depends on list availability. |
| `IP-CIDR`, `IP-CIDR6` | ✅ | ✅ | Matches IP literals directly. Local DNS resolution is off by default ([ADR-008](DECISIONS.md#adr-008)). |
| `IP-ASN` | ⏳ | ⏳ | Requires ASN data. |
| `GEOIP` | ✅ | ✅ | Uses category CIDR lists for regions such as `CN`. The extension includes `LAN` and `private`. |
| `DST-PORT` | ✅ | ✅ | Uses mihomo port ranges such as `114-514/810-1919,65530`. |
| `NETWORK` | ⚠️ | ⚠️ | Treats browser requests as TCP. `NETWORK,tcp` always matches and `NETWORK,udp` never matches. |
| `RULE-SET` | ✅ | ✅ | See rule providers. |
| `AND`, `OR`, `NOT` | ✅ | ✅ | An unsupported child condition prevents the entire rule from matching and produces a diagnostic. |
| `SUB-RULE` | ⏳ | ⏳ |  |
| `MATCH` | ✅ | ✅ | Converts `FINAL` to `MATCH` when importing Surge or Shadowrocket rules. |
| `SRC-GEOIP`, `SRC-IP-ASN`, `SRC-IP-CIDR`, `SRC-IP-SUFFIX`, `SRC-PORT`, `IN-PORT`, `IN-TYPE`, `IN-USER`, `IN-NAME`, `REMATCH-NAME`, `PROCESS-NAME`, `PROCESS-NAME-WILDCARD`, `PROCESS-NAME-REGEX`, `PROCESS-PATH`, `PROCESS-PATH-WILDCARD`, `PROCESS-PATH-REGEX`, `UID`, `DSCP` | ⏭ | ⏭ | Browsers lack this information. The extension skips the rule and reports it. |

| Parameter | Chromium | Firefox | Notes |
|---|---|---|---|
| `no-resolve` | ✅ | ✅ |  |
| `src` | ⏭ | ⏭ | The browser does not expose the source address. |

### 3.7 Rule sets (`rule-providers`)

| Field | Chromium | Firefox | Notes |
|---|---|---|---|
| `type: http` | ✅ | ✅ | Refreshes at the configured `interval`. |
| `type: inline`, `format: yaml / text`, `url / interval / header / size-limit` | ✅ | ✅ |  |
| `type: file` | ⚠️ | ⚠️ | Import a local file into extension storage. The extension cannot read arbitrary file paths. |
| `behavior: domain / ipcidr / classical` | ✅ | ✅ | Skips unsupported classical rules and reports them. |
| `format: mrs` | ✅ | ✅ | Domain and address lists, as in mihomo. |
| `proxy` | ⚠️ | ⚠️ | Downloads follow current routing. Only eligible plain HTTP rule lists can retry through the primary group after a connection failure. See [ADR-027](DECISIONS.md#adr-027). |
| `path / path-in-bundle` | ⏭ | ⏭ |  |

### 3.8 Subscriptions (`proxy-providers`)

| Field | Chromium | Firefox | Notes |
|---|---|---|---|
| `type: http / inline`, `url / interval / header / size-limit`, `filter / exclude-filter / exclude-type` | ✅ | ✅ |  |
| `type: file` | ⚠️ | ⚠️ | Import from a local file. |
| `override` | ⚠️ | ⚠️ | Supports `additional-prefix`, `additional-suffix` and `proxy-name`. Transport settings are ignored. Support for `override-expr` is planned. |
| `health-check` | ✅ | ✅ | Shares the probe implementation with proxy groups. |
| `age-secret-key` | ⏳ | ⏳ | The TypeScript age implementation typage could handle decryption. |
| `proxy` | ⚠️ | ⚠️ | Downloads follow current routing. |

<!-- capability-matrix:end -->

### 3.9 Share links

| Link | Import behavior |
|---|---|
| `http://user:pass@host:port#name` | Creates an HTTP proxy. |
| `https://…` | Sets `type: http` and `tls: true`. |
| `socks5://…`, `socks://…` | Creates a SOCKS5 proxy. The parser accepts v2rayN Base64 user information. |
| `ss://`, `vmess://`, `vless://`, `trojan://`, `hysteria2://`, `hy2://`, `tuic://`, `anytls://` | Converts the login, TLS, Reality, transport and plugin settings to mihomo fields for the export. These proxies remain unavailable in the browser. Transports are TCP, WebSocket, HTTP upgrade, HTTP/2, gRPC and XHTTP. Plugins are simple-obfs and v2ray-plugin. The diagnostics list settings without a counterpart, such as mKCP or QUIC. |
| `ssr://` | The share-link parser does not currently recognize this scheme. |

On 2026-12-26, mihomo 1.19.36 loaded an export of 16 such links and connected through each of them to a second mihomo on the same computer. A redacted export hides keys, so mihomo rejects one that contains a WireGuard node.

### 3.10 Subscription formats and sizes

- The parser accepts Clash YAML, Base64-encoded link lists and plain text link lists. If the server returns HTML, the refresh reports an error and keeps the previous data.
- Response headers supply usage, quota and expiry (`subscription-userinfo`), the refresh interval (`profile-update-interval`) and the suggested profile name (`content-disposition`).
- In the November 2026 meta-rules-dat snapshot, `geosite/gfw.list` had about 4,500 lines (68 KB), `geosite/cn.list` about 110,000 lines (1.6 MB) and `geoip/cn.list` about 9,700 ranges (154 KB).

## 4. Differences from mihomo

1. Local DNS resolution is off by default. IP rules treat hostnames as if `no-resolve` were set ([ADR-008](DECISIONS.md#adr-008)).
2. If the browser cannot use any proxy in a group, the extension blocks traffic by default to avoid an unintended direct connection ([ADR-007](DECISIONS.md#adr-007)).
3. Both `url-test` and `fallback` produce ordered failover lists. The browser can retry a request with the next proxy.
4. Chromium hides HTTPS paths from PAC. This affects probes and custom URL matching. Ordinary mihomo rules do not depend on paths.
5. Browsers reuse proxy connections. In the S2 experiment, an HTTPS proxy took 9–15 ms on the first probe and about 4 ms on subsequent probes. Rate limiting can delay automatic selection changes ([ADR-018](DECISIONS.md#adr-018)).
6. Load balancing supports consistent hashing only.
7. REJECT directs requests to a blackhole proxy. The browser generally reports `ERR_PROXY_CONNECTION_FAILED` ([ADR-005](DECISIONS.md#adr-005)).

## 5. Chromium and Firefox

| Feature | Chromium | Firefox |
|---|---|---|
| Routing | PAC through proxy settings | Per-request decisions in `proxy.onRequest` |
| HTTPS path visible to routing | No | Yes |
| SOCKS5 authentication | No, confirmed in S5 | Yes |
| Remote DNS over SOCKS | Default for SOCKS5 | `proxyDNS: true` |
| Per-tab or container selection | Unavailable | Possible future enhancement |
| Private windows | `incognito_persistent` scope | Per-request `incognito` flag |
| WebRTC controls | IP handling policy | Can also disable `peerConnectionEnabled` |
| WebRTC routing | Constrained by IP policy | Bypasses `proxy.onRequest` and requires privacy settings |
| Main-world scripts | `scripting` in Chrome 102+ | `scripting` in Firefox 128+ |
| Observed outbound | `webRequest` exposes the first-hop IP. The log shows the route by rules only. | `proxyInfo` identifies the proxy. The log and the popup name it if it differs from the route, for example after a failover. |
| Proxy authentication | A 407 triggers `onAuthRequired` with `asyncBlocking` and the `webRequestAuthProvider` permission | Sends credentials with the first request to the proxy, for HTTP and HTTPS sites alike. A further 407 uses a blocking promise ([ADR-023](DECISIONS.md#adr-023)). |
| Browser startup | PAC survives restart | Requests wait for the first configuration |
| Subscription User-Agent | Session DNR rule ([ADR-017](DECISIONS.md#adr-017)) | Request header |
| Inherited origins such as `about:blank` | `matchOriginAsFallback` | `matchOriginAsFallback`, verified in Firefox 162 |
| Limited website access | Routing continues. Pages see the real identity. | Sites without access bypass the extension and connect directly. The popup and toolbar badge report it. |
| Recorded test coverage | Local Edge and CI Chromium end-to-end tests | Unit tests and a local smoke suite (`pnpm e2e:firefox`), last run with Firefox 162.0.2. CI does not run it yet. |

## 6. Browser identity

See the design for [browser identity](ARCHITECTURE.md#10-browser-identity), [time zone patches](ARCHITECTURE.md#104-time-zone-patches) and [WebRTC](ARCHITECTURE.md#106-webrtc). The table describes the page-visible behavior introduced in M5.

| API | Time zone | Language | Behavior |
|---|---|---|---|
| Multi-argument and unzoned `Date` construction, `Date.parse`, `Date()` | ✅ | — | Computes the offset at the requested instant, advances through gaps and chooses the earlier instant in an overlap. |
| Local getters and setters, `getTimezoneOffset` | ✅ | — | Supports second-level local mean time offsets. The getter truncates to minutes like V8. |
| `toString`, `toDateString`, `toTimeString` | ✅ | ✅ | Uses a V8-style model for localized time zone names ([ADR-021](DECISIONS.md#adr-021)). |
| `toLocale*String`, `Intl.DateTimeFormat` and `resolvedOptions()` | ✅ | ✅ | Supplies defaults when callers omit locales or timeZone. |
| Other `Intl` constructors | — | ✅ | Collator, NumberFormat, PluralRules, RelativeTimeFormat, ListFormat, Segmenter, DisplayNames and DurationFormat negotiate the default locale from their own data. |
| Number, BigInt and String locale methods, `localeCompare` | — | ✅ | Uses the selected locale. |
| `Temporal.Now` and Temporal locale methods | ✅ | ✅ | Applies when Temporal is available. |
| `navigator.language` and `navigator.languages` | — | ✅ | Preserves prototype getters and returns the same frozen language array. |
| `Accept-Language` | — | ✅ | Dynamic header rules add quality values such as `ja-JP,ja;q=0.9` and exclude extension requests. |
| `document.lastModified` | ✅ | — | Uses the selected zone. |
| Same-origin iframes and inherited origins | ✅ | ✅ | Uses `allFrames`, plus `matchOriginAsFallback` for `about:blank` and `srcdoc`. |
| Frames and popups whose page has not loaded | ✅ | ✅ | The page that opens them installs the patches ([ADR-029](DECISIONS.md#adr-029)). Access as `window[0]` or by name is not covered. |
| Dedicated, shared and service workers | ❌ | ❌ | Content scripts cannot run in workers. Workers see the actual environment. |
| WebRTC local addresses | — | — | Proxied mode uses `disable_non_proxied_udp`. Optionally hide APIs such as `RTCPeerConnection`. |

### Known limits

- In the recorded comparison, parenthesized zone names matched Chrome across all 418 tested zones for the test year. Some historical names in Russia and Kazakhstan can differ because pages lack direct access to Chrome’s ICU data. Offsets and local times are unaffected.
- Pages can detect patches through stack traces or comparisons across realms. The goal is consistency across APIs.
- New identity settings apply to pages opened or reloaded after the change. The popup prompts users to refresh existing pages.
- Identity applies globally, including to direct sites in rule mode, unless an exclusion or explicit direct rule covers that site ([ADR-011](DECISIONS.md#adr-011)).

## 7. Proxy errors and hints

The popup and request log use [the diagnostic helper](../packages/extension/src/background/diagnose.ts) to infer likely causes. These examples come from the project’s Edge experiments. The [diagnostic tests](../tests/e2e/diagnose.e2e.ts) cover a subset of them.

| Situation | Page error | Extension error | Likely cause |
|---|---|---|---|
| CONNECT returns 502, 503, 403 or 400 | `ERR_TUNNEL_CONNECTION_FAILED` | Same | The proxy refused the tunnel. |
| Credentials exist but the proxy returns 403 without a 407 challenge | `ERR_TUNNEL_CONNECTION_FAILED` | Same | Chromium never received a standard authentication challenge. |
| Proxy rejects credentials after a 407 | `ERR_HTTP_RESPONSE_CODE_FAILURE` | `ERR_TUNNEL_CONNECTION_FAILED` | Invalid username or password. |
| Proxy returns 407 and the entry lacks credentials | `ERR_HTTP_RESPONSE_CODE_FAILURE` | `ERR_TUNNEL_CONNECTION_FAILED` | Missing username or password. |
| Closed port, unreachable endpoint or wrong TLS setting | `ERR_PROXY_CONNECTION_FAILED` | Same | The proxy is unreachable. |
| REJECT or a group with no usable members | `ERR_PROXY_CONNECTION_FAILED` | Same | A rule or group policy blocked the request. |
| Wrong protocol on the port or premature disconnection | `ERR_EMPTY_RESPONSE` | Same | The proxy accepted the connection and then closed it. |

Chrome and Edge wait for a 407 challenge before sending credentials. A client such as curl may send them immediately. A proxy that requires credentials on the first request may need IP allowlisting or a local mihomo adapter. Firefox sends credentials on connection. If Firefox still receives a 403 (`NS_ERROR_PROXY_FORBIDDEN`), check the password and any source IP restrictions.

Browsers ask for a login by host and port, so proxies that share an address can use only one login at a time. The selected proxy has priority ([ADR-026](DECISIONS.md#adr-026)). Chrome and Edge remember a login and use it until the proxy rejects it or the browser closes. An extension cannot change or clear it. After a switch between proxies that share an address and differ in their login, the popup says that the previous login stays in use until a browser restart.

The extension checks whether credentials exist and whether it has seen a challenge for this proxy. It records authentication events in `storage.session` until browser restart and includes the warm-up status when available. Each log entry retains the route, rule and proxy used at the time of the request.
