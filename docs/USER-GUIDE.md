# Using ProxyHelper

[简体中文](zh-CN/USER-GUIDE.md) · [Compatibility](COMPAT.md) · [Privacy](PRIVACY.md)

## 1. Install the extension

Follow the [build and installation instructions](../README.md#build-and-install) for Chrome, Edge or Firefox. Pin the extension to the toolbar to open its popup quickly. The settings button opens the full options page.

If the browser reports that another extension controls your proxy, disable the competing proxy extension before testing ProxyHelper.

## 2. Connect to a proxy

1. Open **Profiles**. Use **Add subscription** for a URL or **Import local profile** for Clash YAML and share links. To enter a single HTTP, HTTPS or SOCKS5 server, open **Proxies**.
2. Enable the extension in the popup and choose **Smart**.
3. Pick a server from the list. Run a latency test to compare available servers. Unavailable entries show a reason.
4. Visit a website. In the popup, check **This site** for the route and matching rule.

If the profile has no rules, choose a preset in **Preferences**. **Smart (GFW list)** proxies listed destinations and connects directly to the rest. **Bypass mainland China** sends matching domestic destinations directly and proxies the rest.

The interface starts in English. Under **Preferences → Language**, select **简体中文** or **Follow browser** to change it. Reload open extension pages after changing the setting.

## 3. Everyday controls

| Mode | Behavior |
| --- | --- |
| Smart | Apply the profile rules or the selected preset |
| Global | Use the exit selected in `GLOBAL` |
| Direct | Connect directly to every destination |
| Off | Return control to the browser or operating system |

**Site overrides.** Choose **Always proxy**, **Always direct** or **Follow rules** in the popup or context menu. Overrides apply to the registrable domain, so `www.example.co.uk` maps to `example.co.uk`. They survive subscription refreshes because the extension saves them separately.

**Groups.** A `select` group remembers your choice for each profile and group. A `url-test` group uses latency measurements, `fallback` uses the first working entry and `load-balance` distributes sites by domain. Automatic checks normally run every five minutes. You can disable periodic checks in Preferences. The browser can try the next proxy in a failover list between checks.

**Request log.** The log shows recent HTTP, HTTPS and WebSocket requests, matching rules and failures. Extension pages are excluded. Select the failure count in the popup to inspect a site, or hover over a log entry to set a site override.

**Shortcuts.** `Alt+Shift+P` toggles the proxy. Assign shortcuts for switching modes and setting site overrides at `chrome://extensions/shortcuts` or under **Manage Extension Shortcuts** in Firefox.

**Private windows.** By default they follow normal windows. To use **Always direct** for these windows, enable the browser's private-browsing permission for the extension first.

## 4. Identity and privacy

**Identity & privacy** controls the values that sites can read. It is independent of the extension interface language.

### Match the selected exit

Choose **Follow the exit node** to change time zones and languages on proxied pages. The extension can adjust `Date`, `Intl`, available `Temporal` APIs, `navigator.language` and the `Accept-Language` header. Time zone offsets depend on the date, including daylight saving transitions.

The extension first looks for an explicit binding, then interprets flags, country names, region codes and city names in the proxy label. Optional IP lookup sends a request through the exit to `ip-api.com` and caches the result for 24 hours. It is off by default. If no location is available, use the configured fallback or keep the system values.

You can also choose a fixed identity. The current implementation applies one identity across eligible pages. Direct domains and excluded sites such as `challenges.cloudflare.com` keep their original values. Reload open pages after changing identities. **Current identity** shows how the extension chose the active values.

### Bind a profile

```yaml
x-proxyhelper:
  identity:
    bindings:
      - { name: "Home 01", country: JP }
      - { match: "(?i)^us-", timezone: America/New_York, locale: "en-US,en" }
```

Match an exact proxy or group name, or use a regular expression. A country supplies a default time zone and locale. Explicit values take precedence. Mihomo ignores `x-proxyhelper`.

### WebRTC and limits

By default, the extension requests `disable_non_proxied_udp` while a proxy is active and restores the browser policy when you switch to Direct or Off. Hiding the WebRTC API is optional and can break video calls.

Workers can still read the system time zone and language. Firefox may leave inherited-origin frames such as `about:blank` unchanged. Sites can detect modifications to JavaScript interfaces. Use [the local check page](../tools/check/index.html) on the test server to compare web APIs, frames and request headers.

## 5. Export a profile

Under **Import / export**, choose whether to include manual proxies and custom rules. Exported YAML can contain passwords, subscription URLs and other credentials. **Hide passwords and subscription URLs** is optional. Even with it enabled, inspect the file before sharing and keep personal exports outside this repository.

## 6. Troubleshooting

**Why are there no usable nodes?**

Browsers support HTTP, HTTPS and SOCKS5 proxies. Other nodes stay in the profile for export. If you use a separate Mihomo client, add its local HTTP or mixed listener to ProxyHelper, for example `http://127.0.0.1:7890` if you configured that port.

**Why does the browser keep asking for a password?**

Check your credentials. Chromium does not support authenticated SOCKS5. Firefox has a separate adapter for it.

**Why does curl work when Chrome reports `ERR_TUNNEL_CONNECTION_FAILED`?**

Some proxies immediately return 403 without a 407 challenge. Chromium waits for that challenge before sending credentials. Check the log for the failing request. A provider that supports standard proxy challenges, a local proxy client or the Firefox adapter may resolve the mismatch. See [Compatibility](COMPAT.md).

**Why did a single site fail?**

Check the matched rule before overriding the site. A `REJECT` rule deliberately produces a proxy connection error.

**Why is the displayed time zone unchanged?**

Check the selected mode, the detected exit and the exclusion list. Reload the page after a change. A worker may still report system values.

## 7. Data handling

The extension keeps its own settings and logs locally. See the [privacy policy](PRIVACY.md) for network destinations and permission use.
