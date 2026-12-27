# Privacy policy

[简体中文](zh-CN/PRIVACY.md)

ProxyHelper is an open-source browser proxy extension. It has no analytics, telemetry, crash reporting or developer-operated server. The developers do not collect browsing data.

The extension stores profiles, subscriptions, rules and latency measurements in browser storage and IndexedDB. Uninstalling the extension removes this data. The request log stays in memory and holds up to 1,000 recent requests. Requests from private windows never appear in it. The popup only counts them for the tab they belong to. A site rule that lasts until the browser closes stays in session memory. Chromium browsers also keep the generated routing script, which names the site, in their own settings until the extension replaces it.

Files you export remain on disk until you remove them. A backup contains your passwords and subscription links in readable form. After you restore one, the extension keeps the replaced data for up to 24 hours so that you can undo it.

## Network activity

The browser connects directly to sites or through the proxies you configure. Your proxy provider and the external services below receive the requests you send to them.

| Activity | Destination | Trigger |
| --- | --- | --- |
| Subscription refresh | The subscription URL you enter | Adding a subscription, refreshing it manually or reaching its update interval |
| Rule set download | A configured `rule-providers` URL or, by default, MetaCubeX/meta-rules-dat on jsDelivr for GEOSITE and GEOIP. Eligible plain HTTP downloads may retry once through the selected proxy. HTTPS keeps its configured route. | Loading rules and scheduled updates |
| Latency measurement | The group's test URL, by default `http://www.gstatic.com/generate_204` | Manual tests and automatic selection, through the proxy under test |
| Authentication warm-up | The test URL above | Applying routes that use authenticated proxies |
| Exit IP lookup | `http://ip-api.com/json/` | Optional and off by default. If the extension cannot identify the exit, it sends the request through that proxy and caches the result for 24 hours. |

## Permissions

- `proxy` controls browser routing. `webRequest` and the browser's authentication or blocking permissions handle proxy challenges and local request logging.
- `declarativeNetRequest` sets subscription request headers and the selected `Accept-Language` value.
- `scripting` registers page scripts for optional time zone and language settings. `privacy` manages WebRTC policy.
- `storage` and `unlimitedStorage` hold profiles and rule sets. `alarms` schedules refreshes and latency tests.
- `contextMenus` provides site controls. Host access across sites supports authentication, request logging and the optional page scripts.

For questions, open an issue in the project repository. Leave passwords, private URLs and raw profiles out of issue reports.
