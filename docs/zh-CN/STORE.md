# 商店材料与发布流程

[English](../STORE.md)

适用于 Chrome Web Store、Microsoft Edge Add-ons、Firefox Add-ons（AMO）。文案中英两份，按商店要求填写。

## GitHub 自动发布

在 **Actions → Release → Run workflow** 中填写 `v1.2.3` 这样的版本号即可试跑。通过检查后，可在这次运行的 Artifacts 中下载包含三个浏览器 ZIP 的文件，保留 7 天。手动试跑不会创建标签、发布 Release 或提交到扩展商店。

正式发布时，在需要发布的提交上创建版本标签并推送。请把示例换成尚未用过的版本号。

```sh
git tag v1.2.3
git push origin v1.2.3
```

版本号由三个 0 至 65535 的整数构成，不能有多余的前导零，不接受 `v0.0.0` 或预发布后缀。构建时会把版本号写入三个扩展的清单。通过检查后，工作流会核对标签仍指向已测试的提交，再创建 Release 并附加三个 ZIP。GitHub 另有自动生成的源码下载链接。Firefox 包未签名，可用于临时加载测试。

## 1. 打包

```powershell
pnpm check
pnpm zip
```

`pnpm zip` 生成发布包（在 `packages/extension/.output/`）：

| 文件 | 用于 |
|---|---|
| `proxyhelper-<版本>-chrome.zip` | Chrome Web Store |
| `proxyhelper-<版本>-edge.zip` | Edge Add-ons |
| `proxyhelper-<版本>-firefox.zip` | AMO |
| `proxyhelper-<版本>-sources.zip` | 本地生成的 AMO 审核源码包，请在提交前检查内容。GitHub 工作流不生成此包。 |

版本号在 `packages/extension/package.json` 的 `version`。

**Firefox 扩展 ID**：`{376cd751-8161-4e83-ad9a-976059ba6d38}`（`packages/extension/wxt.config.ts` 的 `GECKO_ID`）。第一次上架后不能更改，否则用户无法收到更新。

**AMO 源码审核说明**（填写在“给审核者的备注”里）：

> Build: Node 22+ and pnpm 12. Run `pnpm install`, then `pnpm build:firefox`. Output: `packages/extension/.output/firefox-mv3`. The files under `inject/` (time zone and language value files, `apply.js`) are generated at build time by `tools/inject-assets.ts`; `apply.js` is bundled from `packages/inject/src/entry.ts` with rolldown.

## 2. 基本信息

| 项目 | 内容 |
|---|---|
| 名称 | ProxyHelper |
| 类别 | 开发者工具 / Developer Tools（或“隐私与安全”） |
| 语言 | 中文（简体）、English |
| 主页 / 支持 | 项目仓库 |
| 隐私政策 | [PRIVACY.md](PRIVACY.md) 的公开地址 |
| 许可证 | GPL-3.0-only |

## 3. 简短描述（≤ 132 字符）

- 中文：一键代理 + 按域名分流，导入 Clash / Mihomo 订阅；时区、语言与 WebRTC 跟随出口节点。
- English: One-click proxy with per-domain routing. Imports Clash / Mihomo subscriptions; time zone, language and WebRTC follow the exit node.

## 4. 详细描述

### 中文

ProxyHelper 是开源的浏览器代理扩展，让你像使用 Ghelper 一样一键切换代理，又能直接用 Clash / Mihomo 的订阅、策略组和规则。

- 订阅与节点：导入 Clash YAML、Base64 订阅、分享链接；手动添加 HTTP / HTTPS / SOCKS5 节点；显示流量与到期时间。
- 分流：智能（按规则）、全局、直连三种模式；支持 DOMAIN、GEOSITE、IP-CIDR、GEOIP、RULE-SET、AND / OR / NOT 等规则；内置“智能（GFW 列表）”“绕过大陆”预设。
- 策略组：select、url-test、fallback、load-balance；自动测速与故障切换。
- 快捷操作：当前网站一键“始终代理 / 始终直连”，右键菜单与快捷键，请求日志与命中解释。
- 身份一致性：时区、语言与 Accept-Language 跟随出口节点所在地（夏令时按每个时刻正确计算），WebRTC 防泄漏。
- 配置互通：导出的配置 mihomo 可以直接加载；扩展专属设置放在 `x-proxyhelper`，mihomo 会忽略。

说明：浏览器扩展只能使用 HTTP、HTTPS、SOCKS5 代理。订阅中的 ss、vmess、trojan 等节点会保留但无法在浏览器中使用；推荐让节点提供 HTTPS 代理。

ProxyHelper 不收集任何数据，所有设置只保存在本地。

### English

ProxyHelper is an open-source browser proxy extension: switch proxies with one click, like Ghelper, while reusing the subscriptions, proxy groups and rules of Clash / Mihomo.

- Subscriptions and nodes: import Clash YAML, Base64 subscriptions and share links; add HTTP / HTTPS / SOCKS5 nodes by hand; see traffic and expiry.
- Routing: smart (rule-based), global and direct modes; DOMAIN, GEOSITE, IP-CIDR, GEOIP, RULE-SET, AND / OR / NOT and more; built-in “Smart (GFW list)” and “Bypass mainland China” presets.
- Proxy groups: select, url-test, fallback, load-balance, with automatic latency tests and failover.
- Quick actions: “always proxy / always direct” for the current site, context menu and keyboard shortcuts, request log with rule explanations.
- Identity consistency: time zone, language and Accept-Language follow the exit node's location (with correct daylight saving time for every date); WebRTC leak protection.
- Interoperability: exported configs load directly in mihomo; extension-only settings live under `x-proxyhelper`, which mihomo ignores.

Note: browser extensions can only use HTTP, HTTPS and SOCKS5 proxies. ss, vmess, trojan and similar nodes are kept but cannot be used in the browser; an HTTPS proxy on the node is recommended.

ProxyHelper collects no data; all settings stay on your device.

## 5. 权限说明（Chrome Web Store “权限理由”）

| 权限 | 理由（中文） | Justification (English) |
|---|---|---|
| `proxy` | 核心功能：设置浏览器代理与按域名分流 | Core feature: set the browser proxy and per-domain routing |
| `webRequest`、`webRequestAuthProvider` | 为需要认证的代理自动提供用户名密码；本地请求日志 | Supply credentials to authenticated proxies; local request log |
| `declarativeNetRequest` | 订阅下载时设置 User-Agent；身份一致性功能设置 Accept-Language | Set the User-Agent for subscription downloads and the Accept-Language header |
| `scripting` | 在网页加载前注册时区 / 语言补丁（用户开启身份功能时） | Register the time zone / language patches before pages load (when enabled) |
| `privacy` | WebRTC 防泄漏：经代理时限制 WebRTC 只走代理 | WebRTC leak protection while proxied |
| `storage`、`unlimitedStorage` | 保存配置、订阅与规则集（规则集可达数 MB） | Store profiles, subscriptions and rule sets (several MB) |
| `alarms` | 定时更新订阅、规则集与测速 | Scheduled updates and latency tests |
| `contextMenus` | 右键菜单：当前网站始终代理 / 直连 | Context menu: always proxy / direct for the current site |
| 主机权限 `<all_urls>` | 代理认证、请求日志、在网页中注入补丁都需要作用于所有网站 | Proxy authentication, the request log and the page patches apply to all sites |

单一用途（Single purpose）：管理浏览器代理与按域名分流，并让网页看到的身份与代理出口一致。

数据使用声明：不收集、不出售、不转让任何用户数据。

## 6. 截图与宣传图（待制作）

| 尺寸 | 内容 |
|---|---|
| 1280×800 | 弹窗：模式切换、节点列表与延迟、当前网站的路线 |
| 1280×800 | 设置页：配置与订阅（流量 / 到期） |
| 1280×800 | 设置页：规则与请求日志（命中解释） |
| 1280×800 | 设置页：身份与隐私（当前身份、WebRTC 策略） |
| 440×280 | 小宣传图：图标 + “一键代理 · 按域名分流 · Clash 互通” |

图标：源文件 `tools/icons/icon.svg`，`pnpm icons` 渲染成 16 / 32 / 48 / 96 / 128 px 的 PNG（`packages/extension/public/icon/`，WXT 自动写入 manifest）。商店需要的 128 px 图标直接用 `128.png`。
