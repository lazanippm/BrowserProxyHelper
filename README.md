# BrowserProxyHelper

**ProxyHelper** is a browser extension for routing requests through HTTP, HTTPS and SOCKS5 proxies. Import a Clash or Mihomo profile, choose a proxy in the popup and check which rule handled the current site.

[User guide](docs/USER-GUIDE.md) · [Compatibility](docs/COMPAT.md) · [Privacy](docs/PRIVACY.md) · [简体中文](docs/zh-CN/USER-GUIDE.md)

## Build and install

Use Node.js 22 or later (the project targets Node 26) and pnpm 12. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm build
```

| Browser | Load the extension |
| --- | --- |
| Chrome or Edge 120+ | Open `chrome://extensions` or `edge://extensions`, turn on Developer mode, choose **Load unpacked** and select `packages/extension/.output/chrome-mv3`. |
| Firefox 128+ | Run `pnpm build:firefox`. In `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and select `packages/extension/.output/firefox-mv3/manifest.json`. |

Prefer a prebuilt package? Download the ZIP for your browser from [Releases](https://github.com/lazanippm/BrowserProxyHelper/releases) and extract it. Load the extracted directory in Chrome or Edge, or select its `manifest.json` as a temporary Firefox add-on. The release builds are unsigned.

## Release automation

Use **Actions → Release → Run workflow** for a preview. Enter a version such as `v1.2.3` and download the artifact from that run. A manual run never creates a tag or release.

Pushing a new `vX.Y.Z` tag runs the same checks and publishes the Chrome, Edge and Firefox ZIPs to GitHub Releases. Normal pushes and pull requests run the checks without publishing. See the [release guide](docs/STORE.md#github-releases).

## Start routing

1. Open **Profiles** and add a subscription URL or paste a local configuration. You can also add a server under **Proxies**.
2. Enable the extension in the popup and choose **Smart** for rule-based routing.
3. Visit a site and open **This site** to inspect the route. Choose **Always proxy** or **Always direct** to save an override for that domain.

English is the default interface language. In **Preferences → Language**, choose Simplified Chinese or follow the browser language. This setting is separate from the language that websites see.

## What works

- Import Clash YAML, Base64 subscriptions and proxy share links. Keep manual changes when a subscription refreshes.
- Route by domain, IP range, port, rule set or logical expression. Use Smart, Global or Direct mode, or turn off proxy control.
- Choose a proxy manually or use latency tests, ordered failover and load balancing. Review failures in the local request log.
- Optionally align the time zone, language and `Accept-Language` header with the selected exit. Configure WebRTC restrictions independently.
- Export profiles to Mihomo YAML. Review exports before sharing them. They can include credentials and subscription URLs.

ProxyHelper uses the browser's proxy APIs. It preserves unsupported nodes such as Shadowsocks, VMess, VLESS and Trojan for export. To use them, connect to an HTTP or SOCKS listener provided by a separate client. See the [compatibility matrix](docs/COMPAT.md) for browser-specific limits.

## Development

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Run WXT in development mode |
| `pnpm check` | Run lint, formatting checks, type checks, unit tests and both browser builds |
| `pnpm test` | Run Vitest |
| `pnpm e2e:install` and `pnpm e2e` | Install the Playwright Chromium browser and run end-to-end tests |
| `pnpm e2e:edge` | Run end-to-end tests using the installed Edge browser |
| `pnpm compat` | Update the compatibility tables from the capability registry |
| `pnpm icons` | Render the extension icons from the SVG source |
| `pnpm spike` | Reproduce the [browser experiments](docs/SPIKES.md) |
| `pnpm zip` | Build Chrome, Edge and Firefox ZIPs and the local Firefox review archive |

The [architecture](docs/ARCHITECTURE.md) describes the routing engine, browser adapters and injected scripts. The [decision records](docs/DECISIONS.md), [research notes](docs/RESEARCH.md) and [roadmap](docs/PLAN.md) cover design trade-offs and remaining work, including Firefox end-to-end testing.

## License

[GPL-3.0-only](LICENSE). The country flags use the Twemoji Country Flags font from [country-flag-emoji-polyfill](https://github.com/talkjs/country-flag-emoji-polyfill). [Twemoji](https://github.com/twitter/twemoji) graphics © Twitter, Inc. and other contributors, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
