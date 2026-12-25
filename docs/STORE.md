# Store submission guide

[简体中文](zh-CN/STORE.md)

## GitHub Releases

Open **Actions → Release → Run workflow** on the default branch to preview a release. Enter a tag-shaped version such as `v1.2.3`. The run stores a single artifact containing three browser ZIPs for seven days. It does not create a tag, publish a release or submit anything to an extension store.

To publish, tag the commit you want to release and push that tag. Replace the example with an unused version.

```sh
git tag v1.2.3
git push origin v1.2.3
```

Use three decimal components, each from 0 to 65535, without leading zeros. The workflow rejects `v0.0.0` and suffixes such as `-beta`. WXT uses the numeric part of the tag as the manifest version for all three browsers. The build leaves the package files in Git unchanged.

CI tests the code, builds all three Manifest V3 targets, checks the ZIP contents and runs the Chromium integration suite. The publish job checks that the tag still points to the tested commit before creating a release. It attaches only the three verified browser packages. GitHub also displays its own source code links. The Firefox ZIP is unsigned and can be loaded temporarily for testing.

## Prepare the packages

Run `pnpm check` followed by `pnpm zip` from the repository root. The version comes from `packages/extension/package.json`. Review the generated archives in `packages/extension/.output/` before submission. Leave release archives and personal profiles out of Git.

| File | Destination |
| --- | --- |
| `proxyhelper-<version>-chrome.zip` | Chrome Web Store |
| `proxyhelper-<version>-edge.zip` | Microsoft Edge Add-ons |
| `proxyhelper-<version>-firefox.zip` | Firefox Add-ons |
| `proxyhelper-<version>-sources.zip` | Local Firefox source review only. Inspect the contents before submission. |

Keep the Firefox extension ID `{376cd751-8161-4e83-ad9a-976059ba6d38}` in `packages/extension/wxt.config.ts` stable so existing installations can receive updates.

### Firefox reviewer notes

Use Node.js 22 or later and pnpm 12. Run `pnpm install --frozen-lockfile` and `pnpm build:firefox`. The output directory is `packages/extension/.output/firefox-mv3`. The WXT build generates time zone and language assets with `tools/inject-assets.ts`. Rolldown bundles `packages/inject/src/entry.ts` into `inject/apply.js`.

## Listing

**ProxyHelper** · Developer Tools · English and Simplified Chinese · GPL-3.0-only

Before publishing, provide accessible support and [privacy policy](PRIVACY.md) URLs. A private repository link is only usable by collaborators.

**Short description**

Switch browser proxies, route by domain and import Clash or Mihomo profiles. Match language and time zone to the active proxy.

**Full description**

Choose a proxy from your toolbar or let rules decide which sites use it. ProxyHelper reads Clash YAML, Base64 subscriptions and share links. You can also add a server manually.

- Save per-site overrides without editing the original subscription.
- Test latency, select a server automatically, configure failover or distribute sites across a group.
- Inspect the route and matching rule in a local request log.
- Optionally match time zone and language settings to the selected exit and restrict WebRTC connections.
- Export profiles for use with Mihomo.

Browsers can connect through HTTP, HTTPS and SOCKS5 proxies. Other protocols remain available for export. ProxyHelper keeps settings on your device and has no analytics.

## Permission rationale

| Permission | Purpose |
| --- | --- |
| `proxy` | Apply routing rules to browser requests |
| `webRequest`, `webRequestAuthProvider` or `webRequestBlocking` | Handle proxy authentication and show requests locally |
| `declarativeNetRequest` | Set subscription User-Agent and optional Accept-Language headers |
| `scripting` | Apply optional time zone and language changes before a page runs its scripts |
| `privacy` | Manage WebRTC policy when a proxy is active |
| `storage`, `unlimitedStorage` | Save profiles and large rule sets |
| `alarms` | Refresh profiles and run periodic latency tests |
| `contextMenus` | Set a route for the current site |
| `<all_urls>` | Handle authentication, request logging and optional page scripts across destinations |

The extension's purpose is browser proxy management, including per-domain routing and consistent settings for the chosen exit. The developers do not collect, sell or transfer user data.

## Artwork checklist

Use a demonstration profile with fictional hosts. Prepare four 1280 × 800 screenshots showing the popup, profiles, rules and request log, and identity settings. Prepare a 440 × 280 promotional tile. Run `pnpm icons` after editing `tools/icons/icon.svg`. The 128 px store icon is `packages/extension/public/icon/128.png`.
