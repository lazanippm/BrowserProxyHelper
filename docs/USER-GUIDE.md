# Using ProxyHelper

[简体中文](zh-CN/USER-GUIDE.md) · [Compatibility](COMPAT.md) · [Privacy](PRIVACY.md)

## 1. Install the extension

Follow the [build and installation instructions](../README.md#build-and-install) for Chrome, Edge or Firefox. Pin the extension to the toolbar to open its popup quickly. The settings button opens the full options page.

If the browser reports that another extension controls your proxy, disable the competing proxy extension before testing ProxyHelper.

## 2. Connect to a proxy

1. Open **Profiles**. Use **Add subscription** for a URL or **Import local profile** for Clash YAML and share links. To enter a single HTTP, HTTPS or SOCKS5 server, open **Proxies**. You can paste a complete address such as `host:port:user:password` or a share link into the **Server** field. **Import a list** takes many of them, one per line.
2. Enable the extension in the popup and choose **Smart**.
3. Pick a server from the list. Run a latency test to compare available servers. The button next to **Test** sorts the list by latency. Unavailable entries show a reason.
4. Visit a website. In the popup, check **This site** for the route and matching rule.

Saving a manual proxy does not replace an exit that already works. The page says whether the new proxy is in use and offers **Use now** if it is not. The first proxy in an empty default profile becomes the exit at once. In Smart mode it carries only the sites that the rules send to a proxy. **Test** checks a single proxy, **Edit** keeps its place and selection, and **Undo** restores one you deleted.

**Changing from SwitchyOmega or ZeroOmega.** Save a backup there with **Import/Export → Make backup**, then open the file under **Import local profile**. Each switch profile becomes a profile with the same proxies and rules. The page lists what it could not convert, such as rules for a path or a time of day. See [what changes](COMPAT.md#21-switchyomega-and-zeroomega-backups).

If the profile has no rules, choose a preset in **Preferences**. **Smart (GFW list)** proxies listed destinations and connects directly to the rest. **Bypass mainland China** sends matching domestic destinations directly and proxies the rest. Both need lists that the extension downloads. If a list is missing, the popup shows the reason and offers **Try again**. The default HTTPS lists follow your routing rules. If a download is blocked, choose a working exit and use Global mode to retry, then return to Smart mode. Until the list loads, its sites follow the other rules and may connect directly.

The interface starts in English. Under **Preferences → Language**, select **简体中文** or **Follow browser** to change it. Reload open extension pages after changing the setting.

## 3. Everyday controls

| Mode | Behavior |
| --- | --- |
| Smart | Apply the profile rules or the selected preset |
| Global | Use the exit selected in `GLOBAL` |
| Direct | Connect directly to every destination |
| Off | Return control to the browser or operating system |

**Finding a server.** Lists with 12 or more entries have a search box. From the keyboard, move through the list with the arrow keys and press Enter to select.

**Site overrides.** Choose **Always proxy**, **Always direct** or **Follow rules** in the popup or context menu. They take effect in Smart mode. Overrides apply to the registrable domain, so `www.example.co.uk` maps to `example.co.uk`. They survive subscription refreshes because the extension saves them separately. Turn on **Only until the browser closes** for an exception that should not stay. New overrides in private windows start with it on. Updating or reloading the extension also ends these overrides.

**Groups.** A `select` group remembers your choice for each profile and group. A `url-test` group uses latency measurements, `fallback` uses the first working entry and `load-balance` distributes sites by domain. Automatic checks normally run every five minutes. You can disable periodic checks in Preferences. The browser can try the next proxy in a failover list between checks.

**Request log.** The log shows recent HTTP, HTTPS and WebSocket requests, matching rules and failures. Extension pages are excluded. Hover over a log entry to set a site override. The page then says what changed and offers **Undo**. On Firefox, an entry also names the exit that the browser used if it differs from the route, for example because the first proxy of a group did not answer. Chrome and Edge do not report this.

**Failed requests.** A page often loads parts from other domains. Open the failure count in the popup to see which domains failed, how each one was routed and what might be wrong, and choose another route right there. Requests that a rule blocks, such as adverts, are counted apart. Reload the page afterwards.

**Shortcuts.** `Alt+Shift+P` toggles the proxy. Assign shortcuts for switching modes and setting site overrides at `chrome://extensions/shortcuts` or under **Manage Extension Shortcuts** in Firefox.

**Private windows.** Browsers keep new extensions out of private windows, so these windows do not use your proxies until you allow it. Open **Preferences → Private windows → Extension details** in Chrome or Edge and turn on **Allow in Incognito** or **Allow in InPrivate**. In Firefox, open the extension in the add-ons manager and allow it to run in private windows. After that they follow normal windows. Choose **Always direct** to keep them off your proxies. Requests from private windows never appear in the request log.

## 4. Identity and privacy

**Identity & privacy** controls the values that sites can read. It is independent of the extension interface language.

### Match the selected exit

Choose **Follow the exit node** to change time zones and languages on proxied pages. The extension can adjust `Date`, `Intl`, available `Temporal` APIs, `navigator.language` and the `Accept-Language` header. Time zone offsets depend on the date, including daylight saving transitions.

The extension first looks for an explicit binding, then interprets flags, country names, region codes and city names in the proxy label. Optional IP lookup sends a request through the exit to `ip-api.com` and caches the result for 24 hours. It is off by default. If no location is available, use the configured fallback or keep the system values.

You can also choose a fixed identity. The current implementation applies one identity across eligible pages. Excluded sites such as `challenges.cloudflare.com` keep their original values. So do domains that your rules or bypass list name and connect directly. In Global mode the rules do not apply, so those domains use the proxy and see the exit identity too. List one excluded domain per line. The extension reduces a pasted URL to its domain and marks lines it cannot use. Reload open pages after changing identities. **Current identity** shows how the extension chose the active values.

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

Workers can still read the system time zone and language. Sites can detect modifications to JavaScript interfaces. Use [the local check page](../tools/check/index.html) on the test server to compare web APIs, frames and request headers.

## 5. Export a profile

Under **Import / export**, choose a profile and whether to include manual proxies, site rules and custom rules. **Preview** shows the file, while **Copy** and **Download** always use the current options.

Exported YAML can contain passwords, subscription URLs and other credentials. Turn on **Hide credentials and private links** before sharing it. This masks usernames, passwords, keys, tokens, private headers and links that may identify an account, so the file no longer connects. Server addresses, names and rules stay visible. Inspect the file before sharing and keep personal exports outside this repository.

### Back up everything

**Download backup** saves all profiles, subscriptions, proxies, rules and settings in one file. Make one before you reset the browser, remove the extension or move its unpacked folder, because each of these deletes your data. The file contains your passwords and subscription links in readable form, so keep it private.

**Restore from file** checks the contents before replacing your data and clears temporary site exceptions. You can undo a restore for 24 hours. Undo recovers temporary exceptions only during the original browser session. The extension downloads rule sets and measures latency again.

## 6. Troubleshooting

**Why are there no usable nodes?**

Browsers support HTTP, HTTPS and SOCKS5 proxies. Other nodes stay in the profile for export. If you use a separate Mihomo client, add its local HTTP or mixed listener to ProxyHelper, for example `http://127.0.0.1:7890` if you configured that port.

**Why does the browser keep asking for a password?**

Check your credentials. Chromium does not support authenticated SOCKS5. Firefox has a separate adapter for it.

**Why does curl work when Chrome reports `ERR_TUNNEL_CONNECTION_FAILED`?**

Some proxies immediately return 403 without a 407 challenge. Chromium waits for that challenge before sending credentials. Check the log for the failing request. A provider that supports standard proxy challenges, a local proxy client or the Firefox adapter may resolve the mismatch. See [Compatibility](COMPAT.md).

**Why does a latency test show an HTTP status?**

The proxy or something behind it answered, but not with the test page. `HTTP 407` and `HTTP 403` usually mean a wrong username or password or a proxy that does not accept your address. A redirect or an ordinary page can mean that your plan has expired. `Timeout` means no answer in time, and `Failed` means the connection was refused or broken.

**What does “ProxyHelper is not allowed on all websites” mean?**

You or the browser limited the extension to some sites. In Chrome and Edge, the proxy keeps working, but the other sites see your real time zone and language. In Firefox, the other sites connect directly, without the proxy. Choose **Allow access** in the options page and confirm the browser's prompt.

**Another extension controls the proxy settings. What can I do?**

The browser accepts proxy settings from one extension at a time. Choose **Manage extensions** in the popup and turn off the other proxy or VPN extension. ProxyHelper takes over without a restart.

**Why did a single site fail?**

Check the matched rule before overriding the site. A `REJECT` rule deliberately produces a proxy connection error.

**Why is the displayed time zone unchanged?**

Check the selected mode, the detected exit and the exclusion list. Reload the page after a change. A worker may still report system values.

## 7. Data handling

The extension keeps its own settings and logs locally. See the [privacy policy](PRIVACY.md) for network destinations and permission use.
