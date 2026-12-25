# Design research

This document summarizes the project's November 2026 research notes. The observations refer to the snapshots below. The notes for closed-source products draw on public descriptions and do not establish how those products work internally.

## Reference snapshots

| Project | Revision reviewed | Main question |
| --- | --- | --- |
| [ZeroOmega](https://github.com/zero-peak/ZeroOmega) | 3.5.2, `c367db2` | How do profiles and rule lists become PAC scripts? |
| [FoxyProxy](https://github.com/foxyproxy/browser-extension) | 9.9, `fc4b878` | How should a proxy extension handle authentication and browser settings? |
| [Proxyverse](https://github.com/bytevet/proxyverse) | `4eb0292` | Where should platform adapters, storage and route explanations live? |
| [Spoof Timezone](https://github.com/joue-quroi/spoof-timezone) | 0.5.0, `b2e6932` | How can a time zone override stay consistent across seasons? |
| [Locale Switcher](https://github.com/locale-switcher/locale-switcher) | 1.3.1, `e62b5ab` | How should language preferences reach requests and scripts? |
| [WebRTC Control](https://github.com/dlinbernard/webrtc-control) | Source review of 0.3.4, `6e2ed84` | How do browser policies affect WebRTC? |
| [Mihomo](https://github.com/MetaCubeX/mihomo) | [Meta-Docs](https://github.com/MetaCubeX/Meta-Docs) `0ec4dad` and `config/config.go` | Which fields and update conventions should survive a round trip? |
| [Ghelper](https://chrome.google.com/webstore/detail/ghelper/nonmafimegllfoonjgplbabhmgfanaka) and Shadowrocket | Public feature descriptions | Which actions belong in the popup? |

## Routing and authentication

Chromium uses `chrome.proxy.settings`. A fixed server handles simple configurations. A PAC script implements `FindProxyForURL(url, host)` and returns proxy choices in priority order. Firefox can return proxy information for individual requests from `proxy.onRequest`. The browser remains responsible for connecting to the selected proxy.

ZeroOmega demonstrates how a switch profile can compile rule lists into a PAC. ProxyHelper uses the same general idea with a Mihomo-compatible data model. The shared runtime supplies both browser routing and the popup's explanation so the two stay aligned.

FoxyProxy illustrates per-request authentication retry tracking, context-menu commands, private browsing controls and detection of competing extensions. ProxyHelper tracks challenges by request ID and reports which settings another extension controls. Firefox has additional per-tab and per-container options that remain outside the current scope.

Proxyverse separates browser APIs from application services. Its design informed the adapter layer, Web Locks for writes, authentication warm-up and tests with loopback proxies. Its routing observations also matter for the UI. Chromium may expose the first hop only, while Firefox can provide more precise proxy information. The popup should distinguish predicted routes from observed facts.

The [Chromium proxy notes](https://chromium.googlesource.com/chromium/src/+/HEAD/net/docs/proxy.md) and [local experiments](SPIKES.md) explain two limits that affect subscriptions. Chromium can hide HTTPS paths from PAC and does not offer username/password negotiation for SOCKS5.

## Profiles and controls

Ghelper's popup groups the switch, routing mode and exit in a single view. The Shadowrocket feature list suggested manual nodes, share links, subscription usage, latency sorting, bypass lists and creating rules from recent requests. A browser extension cannot provide the same device-wide routing or custom transports.

ProxyHelper keeps the Mihomo names for `proxies`, `proxy-groups`, `rules`, `rule-providers`, `proxy-providers` and `mode`. Subscription response headers can carry update intervals and traffic usage. A separate overlay preserves manual rules and nodes on refresh. See [ADR-002](DECISIONS.md#adr-002) and [ADR-003](DECISIONS.md#adr-003).

## Dates across daylight saving transitions

The reviewed Spoof Timezone version passed preferences between isolated and page scripts and calculated an offset at one point in time. A fixed November offset for New York is an hour off for July. Caching it can also produce inconsistent results when the browser stays open across a clock change. Mixing host and target offsets adds another source of error.

The mismatch can affect local constructors, parsing, `getHours()`, formatted names, `Intl` and `Temporal.Now`. The first page script can also run before an asynchronous configuration handoff completes. The selected design registers value files ahead of time and calculates offsets at the requested instant. Tests compare local clock changes, skipped times and repeated times against an independent native engine. See [time zone handling](ARCHITECTURE.md#104-time-zone-patches) and [ADR-010](DECISIONS.md#adr-010).

## Language and WebRTC

Locale Switcher used request rules alongside JavaScript language overrides. Storing an override in a site's own storage exposes the setting to that site and can leave data behind. Changing navigator values alone can leave the default locale in `Intl` unchanged. ProxyHelper registers the language settings before the page loads and coordinates them with the header. Workers remain a separate context.

The [WebRTC Control source](https://github.com/dlinbernard/webrtc-control) used browser privacy settings and optional API hiding. The reviewed source was older than the [store listing](https://addons.mozilla.org/firefox/addon/webrtc-control), so these notes apply to the source snapshot only. ProxyHelper ties the policy to proxy state and leaves API hiding optional because it can break conferencing. See [WebRTC policy](ARCHITECTURE.md#106-webrtc).

## Scope and attribution

These references informed the design. Project licensing is recorded in [ADR-014](DECISIONS.md#adr-014), and third-party artwork is credited in the [README](../README.md#license). Related material includes the [rule data repository](https://github.com/MetaCubeX/meta-rules-dat), the [Chrome userScripts API](https://developer.chrome.com/docs/extensions/reference/api/userScripts) and the [Chrome 144 release notes](https://developer.chrome.com/release-notes/144).
