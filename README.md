<p align="center">
  <img src="tools/icons/icon.svg" width="88" height="88" alt="">
</p>

<h1 align="center">BrowserProxyHelper</h1>

<p align="center">
  Switch proxies from the toolbar and see which rule routes each site.<br>
  Use your own HTTP, HTTPS or SOCKS5 servers, or import a Clash or Mihomo profile.
</p>

<p align="center">
  <a href="https://github.com/lazanippm/BrowserProxyHelper/actions/workflows/ci.yml"><img src="https://github.com/lazanippm/BrowserProxyHelper/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status on main"></a>
  <a href="docs/COMPAT.md"><img src="https://img.shields.io/badge/Manifest-V3-2563eb" alt="Manifest V3"></a>
  <a href="#build-and-install"><img src="https://img.shields.io/badge/Chrome-120%2B-287b44" alt="Chrome 120 or later"></a>
  <a href="#build-and-install"><img src="https://img.shields.io/badge/Edge-120%2B-087e8b" alt="Edge 120 or later"></a>
  <a href="#build-and-install"><img src="https://img.shields.io/badge/Firefox-128%2B-d45016" alt="Firefox 128 or later"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-6554bd" alt="GPL-3.0-only license"></a>
</p>

<p align="center">
  <strong><a href="#build-and-install">Install</a></strong> ·
  <a href="https://github.com/lazanippm/BrowserProxyHelper/releases">Releases</a> ·
  <a href="docs/USER-GUIDE.md">User guide</a> ·
  <a href="docs/COMPAT.md">Compatibility</a> ·
  <a href="docs/PRIVACY.md">Privacy</a> ·
  <a href="docs/zh-CN/USER-GUIDE.md">简体中文</a>
</p>

<p align="center">
  <a href="docs/screenshots/popup-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/popup-dark.png">
    <img src="docs/screenshots/popup-light.png" width="28.7%" alt="ProxyHelper popup in Smart mode with Tokyo selected in the Work group">
  </picture></a>
  <a href="docs/screenshots/rules-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/rules-dark.png">
    <img src="docs/screenshots/rules-light.png" width="69.3%" alt="Rule tester matching docs.example.com to the Work group and its Tokyo HTTPS proxy">
  </picture></a>
</p>

<p align="center">
  <em>In this demo, <code>docs.example.com</code> uses the Tokyo proxy in the Work group.<br>
  <a href="docs/screenshots">View all screenshots</a> · All servers are fictional.</em>
</p>

## Build and install

**From a release** — Download and extract the ZIP for your browser from [Releases](https://github.com/lazanippm/BrowserProxyHelper/releases) when available. If no packages are listed, build from source.

**From source** — Use Node.js 22 or later (the project targets Node 26) and pnpm 12. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm build          # Chrome and Edge
pnpm build:firefox  # Firefox
```

| Browser | Load the extension |
| --- | --- |
| Chrome or Edge 120+ | Open `chrome://extensions` or `edge://extensions`, enable **Developer mode** and choose **Load unpacked**. Select the extracted folder or `packages/extension/.output/chrome-mv3`. |
| Firefox 128+ | Open `about:debugging#/runtime/this-firefox` and choose **Load Temporary Add-on**. Select `manifest.json` in the extracted folder or in `packages/extension/.output/firefox-mv3`. The Firefox build is unsigned. |

## Start routing

1. **Add a proxy.** Open **Proxies → Manual proxies** to enter a single server. For a subscription or local YAML file, open **Profiles**.
2. **Choose an exit.** Enable ProxyHelper in the toolbar popup. Choose **Smart** to follow rules, **Global** to use one exit or **Direct** to connect without a proxy. Turn the extension off to return control to the browser.
3. **Check a site.** Open **Rules → Rule tester** and enter a URL to preview the matching rule and proxy. In the popup, choose **Always proxy** or **Always direct** to override the rule for the current site.

## Proxies and privacy

<p align="center">
  <a href="docs/screenshots/proxies-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/proxies-dark.png">
    <img src="docs/screenshots/proxies-light.png" width="51.3%" alt="Manual HTTPS and SOCKS5 proxies in Paris and Sydney, with example share links ready to import">
  </picture></a>
  <a href="docs/screenshots/identity-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/identity-dark.png">
    <img src="docs/screenshots/identity-light.png" width="46.7%" alt="Identity and privacy settings following the Tokyo exit with Asia/Tokyo time and Japanese language preferences">
  </picture></a>
</p>

- **Manage servers.** Import Clash YAML, Base64 subscriptions, proxy share links or a SwitchyOmega backup. Manual entries and custom rules survive subscription updates.
- **Choose how traffic flows.** Match domains, IP ranges, ports, rule sets or logical expressions. Groups support latency tests, ordered failover and load balancing. Inspect failed requests in the local request log.
- **Match the exit.** In **Identity & privacy**, choose **Follow the exit node** to adjust the time zone, language and `Accept-Language` header websites see. WebRTC controls are independent. The extension interface defaults to English. Choose Simplified Chinese or follow your browser under **Preferences → Language**.
- **Export with care.** Mihomo YAML exports can include passwords and subscription URLs. Review the file before sharing it. A separate backup file restores everything after a move or reset.

ProxyHelper uses the browser's proxy APIs. It preserves unsupported nodes such as Shadowsocks, VMess, VLESS and Trojan for export. To use them, connect to an HTTP or SOCKS listener provided by a separate client. See the [compatibility matrix](docs/COMPAT.md) for browser-specific limits.

## Development

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Run WXT in development mode |
| `pnpm check` | Run lint, formatting checks, type checks, unit tests and both browser builds |
| `pnpm test` | Run Vitest |
| `pnpm e2e:install` and `pnpm e2e` | Install the Playwright Chromium browser and run end-to-end tests |
| `pnpm e2e:edge` | Run end-to-end tests using the installed Edge browser |
| `pnpm build:firefox` and `pnpm e2e:firefox` | Run the smoke tests using the installed Firefox browser (`FIREFOX_BIN` sets another location) |
| `pnpm compat` | Update the compatibility tables from the capability registry |
| `pnpm icons` | Render the extension icons from the SVG source |
| `pnpm spike` | Reproduce the [browser experiments](docs/SPIKES.md) |
| `pnpm zip` | Build Chrome, Edge and Firefox ZIPs and the local Firefox review archive |

The [architecture](docs/ARCHITECTURE.md) describes the routing engine, browser adapters and injected scripts. The [decision records](docs/DECISIONS.md), [research notes](docs/RESEARCH.md) and [roadmap](docs/PLAN.md) cover design trade-offs and remaining work.

## Release automation

Use **Actions → Release → Run workflow** for a preview. Enter a version such as `v1.2.3` and download the artifact from that run. A manual run never creates a tag or release.

Pushing a new `vX.Y.Z` tag runs the same checks and publishes the Chrome, Edge and Firefox ZIPs to GitHub Releases. Normal pushes and pull requests run the checks without publishing. See the [release guide](docs/STORE.md#github-releases).

## License

[GPL-3.0-only](LICENSE). The country flags use the Twemoji Country Flags font from [country-flag-emoji-polyfill](https://github.com/talkjs/country-flag-emoji-polyfill). [Twemoji](https://github.com/twitter/twemoji) graphics © Twitter, Inc. and other contributors, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
